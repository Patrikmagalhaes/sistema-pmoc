/**
 * Visita registrada pelo app do técnico e relatório enviado para assinatura (FL-11, FL-12), sobre o
 * ambiente de emissão. Usada pelos testes da assinatura e do portal do cliente (Etapa 9).
 */
import { randomUUID } from "node:crypto";
import { type Cabecalhos, enviarOperacoes, finalizarVisita } from "../../src/modules/execucao";
import { enviarRelatorio, type RelatorioDeps } from "../../src/modules/relatorios";
import { agendarVisita } from "../../src/modules/visitas";
import { buildContext } from "../../src/server/context";
import { gerarPdfRelatorio } from "../../src/server/pdf/relatorio";
import type { AmbienteDeEmissao } from "./fixture-emissao";
import { admCtx } from "./helpers";

const REQ = "00000000-0000-4000-8000-0000000000b0";

export const ctxTecnico = (userId: string) =>
  buildContext({ userId, role: "TECNICO", requestId: REQ, source: "PWA_TECNICO" });

const cab = (): Cabecalhos => ({ aparelhoId: randomUUID(), versao: "0.1.0", userAgent: null });

export const depsRelatorio = (amb: AmbienteDeEmissao): RelatorioDeps => ({
  db: amb.db,
  armazenamento: amb.arquivos.armazenamento,
  gerarPdf: gerarPdfRelatorio,
  urlVerificacao: (c) => `https://pmoc.exemplo/verificar/${c}`,
  versaoApp: "0.1.0",
});

export interface RelatorioEnviado {
  clienteId: string;
  localId: string;
  pmocId: string;
  visitaId: string;
  relatorioId: string;
  versaoId: string;
  sha: string;
  pdfArquivoId: string;
  /** Versão atual, lida de novo pelo dono do banco. */
  versao: () => Promise<Record<string, unknown>>;
}

export async function relatorioEnviado(
  amb: AmbienteDeEmissao,
  tipo: { id: string; grupoId: string },
  tecnico: string,
  agora: Date,
): Promise<RelatorioEnviado> {
  const c = await amb.cenario([tipo]);
  await amb.emitir(c.pmocId);
  const [v] = await amb.owner`SELECT id, row_version FROM visit
    WHERE pmoc_id = ${c.pmocId} AND reference_month_index = 1`;
  await agendarVisita(
    admCtx(),
    {
      id: v?.id,
      rowVersion: v?.row_version,
      data: "2026-11-17",
      horario: null,
      tecnicoId: tecnico,
    },
    { db: amb.db },
    agora,
  );
  const ocs = await amb.owner`SELECT o.id FROM occurrence o
    JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.pmoc_id = ${c.pmocId} AND o.month_index = 1 ORDER BY pa.display_order`;
  const agenda = { tecnicoId: tecnico, data: "2026-11-17", horario: null };
  const op = (operacao: string, dados: Record<string, unknown>) => ({
    chave: randomUUID(),
    visitaId: v?.id,
    baseRowVersion: null,
    agendaVista: agenda,
    horaAparelho: "2026-11-17T09:00:00-03:00",
    operacao,
    dados,
  });
  await enviarOperacoes(
    ctxTecnico(tecnico),
    cab(),
    {
      pendentes: 0,
      maisAntigaEm: null,
      operacoes: [
        op("visit.start", {}),
        ...ocs.map((o) =>
          op("occurrence_record.upsert", {
            id: randomUUID(),
            ocorrenciaId: o.id,
            resultado: "OK",
            valorMedido: null,
            requerCorretiva: false,
            observacao: null,
          }),
        ),
      ],
    },
    { db: amb.db, arquivos: amb.arquivos },
  );
  await finalizarVisita(ctxTecnico(tecnico), cab(), { visitaId: v?.id }, { db: amb.db });
  const versao = async () => {
    const [x] = await amb.owner`SELECT vv.* FROM visit_report_version vv
      JOIN visit_report r ON r.id = vv.visit_report_id WHERE r.visit_id = ${v?.id} AND vv.is_current`;
    return x as Record<string, unknown>;
  };
  await enviarRelatorio(
    ctxTecnico(tecnico),
    {
      canal: "APP",
      visitaId: v?.id,
      rowVersion: (await versao()).row_version as number,
      texto: "Visita preventiva realizada.",
    },
    depsRelatorio(amb),
  );
  const enviada = await versao();
  return {
    clienteId: c.clienteId,
    localId: c.localId,
    pmocId: c.pmocId,
    visitaId: v?.id as string,
    relatorioId: enviada.visit_report_id as string,
    versaoId: enviada.id as string,
    sha: enviada.pdf_sha256 as string,
    pdfArquivoId: enviada.pdf_file_id as string,
    versao,
  };
}
