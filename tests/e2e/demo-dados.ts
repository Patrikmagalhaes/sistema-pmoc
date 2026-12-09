/**
 * Dados fictícios do ambiente de demonstração (`demo.ts`): empresa com logo, RT e certificado A1 de
 * teste, 2 tipos de equipamento com atividades, um cliente com local, 4 equipamentos, um contrato de
 * 12 meses a partir do mês atual e o PMOC em `RASCUNHO`, pronto para "Emitir PMOC". Tudo pelos
 * serviços dos módulos, como a tela faria. Só para ver o sistema; nunca use dados reais aqui.
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { SEED } from "../../db/seed/data";
import { hojeEmSaoPaulo } from "../../src/lib/hoje";
import { type ArquivosDeps, prepararEnvio } from "../../src/modules/arquivos";
import { criarTipo, incluirAtividade, obterTipo } from "../../src/modules/biblioteca";
import { criarCliente, criarContrato, criarLocal } from "../../src/modules/clientes";
import {
  type EmpresaDeps,
  enviarCertificado,
  salvarEmpresa,
  salvarRt,
} from "../../src/modules/empresa";
import { criarEquipamento } from "../../src/modules/equipamentos";
import { finalizarLancamento } from "../../src/modules/execucao";
import { criarPmoc, emitirPmoc, obterPmoc } from "../../src/modules/pmoc";
import { enviarRelatorio, obterRelatorio } from "../../src/modules/relatorios";
import { agendarVisita } from "../../src/modules/visitas";
import { buildContext, systemContext } from "../../src/server/context";
import { chaveDeBase64 } from "../../src/server/crypto";
import type { Database } from "../../src/server/db";
import { assinarPdfComA1 } from "../../src/server/pdf/assinar";
import { gerarPdfPmoc } from "../../src/server/pdf/pmoc";
import { gerarPdfRelatorio } from "../../src/server/pdf/relatorio";
import { armazenamentoLocal } from "../../src/server/storage";
import { gerarPkcs12 } from "../fixtures/certificado";

const ENDERECO = {
  logradouro: "Rua das Palmeiras",
  numero: "100",
  semNumero: false,
  bairro: "Centro",
  cidade: "Joinville",
  uf: "SC" as const,
  cep: "89201000",
};

/** CNPJ válido (dígitos verificadores calculados) a partir de uma base fixa de 12 dígitos. */
function cnpjDeDemonstracao(base = "123456780001"): string {
  const dv = (s: string, pesos: number[]) => {
    const r = pesos.reduce((a, p, i) => a + Number(s[i]) * p, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base}${d1}${dv(`${base}${d1}`, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])}`;
}

export interface DadosDeDemo {
  clienteId: string;
  localId: string;
  contratoId: string;
  pmocId: string;
}

/**
 * Usa o ADM do seed (`SEED.admUserId`) como autor dos registros. `storageDir` e `segredo` são os mesmos
 * do `next dev` da demonstração, para ele achar o logo gravado aqui.
 */
export async function popularDemo(
  db: Database,
  o: { storageDir: string; segredo: string; certKey: string },
): Promise<DadosDeDemo> {
  const adm = () =>
    buildContext({
      userId: SEED.admUserId,
      role: "ADM",
      requestId: randomUUID(),
      source: "WEB_ADM",
    });
  const armazenamento = armazenamentoLocal(o.storageDir, o.segredo);
  const arquivos: ArquivosDeps = { db, armazenamento, segredo: o.segredo };
  const empresa: EmpresaDeps = {
    db,
    arquivos,
    chaveCertificado: chaveDeBase64(o.certKey),
  };
  const deps = { db };

  // Empresa e RT do seed apontam para um logo que não existe no armazenamento: refaz com logo de verdade.
  const [versoes] = (await db.withTransaction(adm(), (tx) =>
    tx.execute(sql`SELECT (SELECT row_version FROM executor_company LIMIT 1) AS empresa,
      (SELECT row_version FROM technical_responsible LIMIT 1) AS rt`),
  )) as unknown as { empresa: number; rt: number }[];

  // PNG 1×1 válido: só a assinatura com bytes aleatórios passa no SEG-53, mas o PDF não desenha o logo.
  const logo = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  const envio = await prepararEnvio(
    adm(),
    {
      finalidade: "LOGO_EMPRESA",
      nome: "logo.png",
      mime: "image/png",
      tamanho: logo.length,
      sha256: createHash("sha256").update(logo).digest("hex"),
    },
    arquivos,
  );
  const token = new URL(envio.url, "http://x").searchParams.get("t") ?? "";
  if ((await armazenamento.receber(token, logo, "image/png")) !== "OK") {
    throw new Error("não gravou o logo da demonstração");
  }
  await salvarEmpresa(
    adm(),
    {
      rowVersion: versoes?.empresa ?? null,
      logo: envio.comprovante,
      razaoSocial: "Climatização Demonstração Ltda",
      cnpj: "11.222.333/0001-81",
      telefone: "(47) 3333-0000",
      crea: "1388695",
      endereco: ENDERECO,
    },
    empresa,
  );
  await salvarRt(
    adm(),
    {
      rowVersion: versoes?.rt ?? null,
      nome: "Jose da Conceicao",
      titulo: "Engenheiro Responsável",
      registro: "REG-123",
      telefone: "47999990000",
      email: "rt@exemplo.test",
      endereco: ENDERECO,
    },
    empresa,
  );
  const dia = 24 * 60 * 60 * 1000;
  const agora = Date.now();
  const p12 = gerarPkcs12({
    nome: "Jose da Conceicao",
    senha: "s3nha",
    validoDe: new Date(agora - 10 * dia),
    validoAte: new Date(agora + 300 * dia),
  });
  await enviarCertificado(
    adm(),
    { nomeArquivo: "rt-demonstracao.pfx", arquivo: p12.toString("base64"), senha: "s3nha" },
    empresa,
  );

  // Biblioteca: 2 tipos com 3 atividades cada (mensal, trimestral, anual).
  async function novoTipo(nome: string, sigla: string) {
    const { id } = await criarTipo(adm(), { nome, sigla, grupos: ["Padrão"] }, deps);
    const base = { tipoId: id, exigeFoto: false, natureza: "VERIFICACAO" as const };
    const atividades = [
      ["Verificar filtros de ar", "MM"],
      ["Limpar bandeja de condensado", "MT"],
      ["Inspeção geral e relatório anual", "MA"],
    ] as const;
    for (const [i, [titulo, periodicidade]] of atividades.entries()) {
      await incluirAtividade(adm(), { ...base, titulo, periodicidade, ordem: i + 1 }, deps);
    }
    const t = await obterTipo(adm(), id, deps);
    return { id, grupoId: t?.grupos[0]?.id as string };
  }
  const fancoil = await novoTipo("Fan coil (demonstração)", "FCD");
  const chiller = await novoTipo("Chiller (demonstração)", "CHD");

  // Cliente, local, equipamentos, contrato (12 meses a partir do mês atual) e o PMOC em rascunho.
  const { id: clienteId } = await criarCliente(
    adm(),
    {
      razaoSocial: "Hospital Demonstração S.A.",
      cnpj: cnpjDeDemonstracao(),
      endereco: ENDERECO,
    },
    deps,
  );
  const { id: localId } = await criarLocal(
    adm(),
    { clienteId, nome: "Unidade Centro", endereco: ENDERECO },
    deps,
  );
  const equipamentos = [
    [fancoil, "Sala de espera"],
    [fancoil, "Recepção"],
    [fancoil, "Consultório 1"],
    [chiller, "Casa de máquinas"],
  ] as const;
  for (const [t, ambiente] of equipamentos) {
    await criarEquipamento(adm(), { localId, tipoId: t.id, grupoId: t.grupoId, ambiente }, deps);
  }
  const hoje = new Date();
  const inicio = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth(), 1));
  const fim = new Date(Date.UTC(hoje.getFullYear() + 1, hoje.getMonth(), 0));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const { id: contratoId } = await criarContrato(
    adm(),
    {
      localId,
      inicio: iso(inicio),
      fim: iso(fim),
      art: "ART-DEMO-1",
      valor: "12000.00",
      indice: "IPCA",
      frequencia: "MENSAL",
    },
    deps,
  );
  const { id: pmocId } = await criarPmoc(adm(), { contratoId, copiarDoAnterior: false }, deps);
  return { clienteId, localId, contratoId, pmocId };
}

export interface VisitasDoTecnicoDemo {
  /** Visita do mês atual, agendada para hoje às 08:00. */
  visitaId: string;
  localNome: string;
  /** Visita do mês seguinte, `A_AGENDAR`: o ADM a lança pelo painel (lancamento.spec, FL-13). */
  visitaAAgendarId: string;
}

/**
 * App do técnico (Etapa 6): PMOC emitido (cliente, local "Torre A", 2 splits com 3 atividades mensais:
 * verificação, medição em V e uma que exige foto) e a visita do mês atual agendada para hoje ao
 * técnico. Chamar depois de `popularDemo` (empresa, RT e certificado já cadastrados).
 */
export async function popularVisitasDoTecnico(
  db: Database,
  o: { storageDir: string; segredo: string; certKey: string; tecnicoId: string; baseURL: string },
): Promise<VisitasDoTecnicoDemo> {
  const adm = () =>
    buildContext({
      userId: SEED.admUserId,
      role: "ADM",
      requestId: randomUUID(),
      source: "WEB_ADM",
    });
  const deps = { db };
  const { id: tipoId } = await criarTipo(
    adm(),
    { nome: "Split (app do técnico)", sigla: "SPT", grupos: ["Padrão"] },
    deps,
  );
  const atividades = [
    { titulo: "Limpar filtros de ar", natureza: "VERIFICACAO", unidade: null, exigeFoto: false },
    { titulo: "Medir tensão de alimentação", natureza: "MEDICAO", unidade: "V", exigeFoto: false },
    {
      titulo: "Verificar dreno e bandeja",
      natureza: "VERIFICACAO",
      unidade: null,
      exigeFoto: true,
    },
  ] as const;
  for (const [i, a] of atividades.entries()) {
    await incluirAtividade(adm(), { tipoId, ...a, periodicidade: "MM", ordem: i + 1 }, deps);
  }
  const grupoId = (await obterTipo(adm(), tipoId, deps))?.grupos[0]?.id as string;

  const { id: clienteId } = await criarCliente(
    adm(),
    {
      razaoSocial: "Condomínio Demonstração do App",
      cnpj: cnpjDeDemonstracao("223456780001"),
      endereco: ENDERECO,
    },
    deps,
  );
  const localNome = "Torre A";
  const { id: localId } = await criarLocal(
    adm(),
    { clienteId, nome: localNome, endereco: ENDERECO },
    deps,
  );
  for (const ambiente of ["Sala 101", "Sala 102"]) {
    await criarEquipamento(adm(), { localId, tipoId, grupoId, ambiente }, deps);
  }
  const hoje = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const { id: contratoId } = await criarContrato(
    adm(),
    {
      localId,
      inicio: iso(new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth(), 1))),
      fim: iso(new Date(Date.UTC(hoje.getFullYear() + 1, hoje.getMonth(), 0))),
      art: "ART-APP-1",
      valor: "8500.00",
      indice: "IGP_M",
      frequencia: "MENSAL",
    },
    deps,
  );
  const { id: pmocId } = await criarPmoc(adm(), { contratoId, copiarDoAnterior: false }, deps);
  const emissao = {
    db,
    armazenamento: armazenamentoLocal(o.storageDir, o.segredo),
    chaveCertificado: chaveDeBase64(o.certKey),
    gerarPdf: gerarPdfPmoc,
    assinarPdf: assinarPdfComA1,
    urlVerificacao: (c: string) => `${o.baseURL}/verificar/${c}`,
    versaoApp: "demo",
  };
  const rowVersion = (await obterPmoc(adm(), pmocId, deps))?.rowVersion ?? 0;
  await emitirPmoc(adm(), { pmocId, rowVersion }, emissao, hoje);

  const [v, seguinte] = (await db.withTransaction(adm(), (tx) =>
    tx.execute(sql`SELECT id, row_version FROM visit
      WHERE pmoc_id = ${pmocId} AND reference_month_index IN (1, 2)
      ORDER BY reference_month_index`),
  )) as unknown as { id: string; row_version: number }[];
  if (!v || !seguinte) throw new Error("Visitas dos meses 1 e 2 não criadas na emissão.");
  await agendarVisita(
    adm(),
    {
      id: v.id,
      rowVersion: v.row_version,
      data: hojeEmSaoPaulo(hoje),
      horario: "08:00",
      tecnicoId: o.tecnicoId,
    },
    deps,
    hoje,
  );
  // Pendências (pendencias.spec, TL-134): todas as ocorrências do mês 3 e a de "Limpar filtros de ar"
  // de um equipamento no mês 4, como o processamento diário faria (RN-029).
  await db.withTransaction(systemContext(randomUUID()), (tx) =>
    tx.execute(sql`UPDATE occurrence o SET status = 'PENDENTE', pending_since = ${hojeEmSaoPaulo(hoje)}::date
      WHERE o.pmoc_id = ${pmocId} AND (o.month_index = 3 OR (o.month_index = 4
        AND o.id = (SELECT x.id FROM occurrence x JOIN pmoc_activity pa ON pa.id = x.pmoc_activity_id
                     WHERE x.pmoc_id = ${pmocId} AND x.month_index = 4
                       AND pa.title = 'Limpar filtros de ar' ORDER BY x.id LIMIT 1)))`),
  );
  return { visitaId: v.id, localNome, visitaAAgendarId: seguinte.id };
}

export interface PortalDemo {
  clienteId: string;
  pmocId: string;
  relatorioId: string;
  localNome: string;
}

/**
 * Portal do cliente (Etapa 9, portal.spec): cliente próprio com local "Loja Portal", 1 split com uma
 * atividade mensal, PMOC emitido, a visita do mês 1 lançada pelo ADM (executor: o técnico do app) com
 * o relatório enviado para assinatura, e a visita do mês 2 agendada. Chamar depois de `popularDemo`.
 */
export async function popularPortal(
  db: Database,
  o: { storageDir: string; segredo: string; certKey: string; tecnicoId: string; baseURL: string },
): Promise<PortalDemo> {
  const adm = () =>
    buildContext({
      userId: SEED.admUserId,
      role: "ADM",
      requestId: randomUUID(),
      source: "WEB_ADM",
    });
  const deps = { db };
  const armazenamento = armazenamentoLocal(o.storageDir, o.segredo);
  const { id: tipoId } = await criarTipo(
    adm(),
    { nome: "Split (portal)", sigla: "SPP", grupos: ["Padrão"] },
    deps,
  );
  await incluirAtividade(
    adm(),
    {
      tipoId,
      titulo: "Limpar filtros do split",
      natureza: "VERIFICACAO",
      unidade: null,
      exigeFoto: false,
      periodicidade: "MM",
      ordem: 1,
    },
    deps,
  );
  const grupoId = (await obterTipo(adm(), tipoId, deps))?.grupos[0]?.id as string;
  const { id: clienteId } = await criarCliente(
    adm(),
    {
      razaoSocial: "Loja Demonstração do Portal",
      cnpj: cnpjDeDemonstracao("323456780001"),
      endereco: ENDERECO,
    },
    deps,
  );
  const localNome = "Loja Portal";
  const { id: localId } = await criarLocal(
    adm(),
    { clienteId, nome: localNome, endereco: ENDERECO },
    deps,
  );
  await criarEquipamento(adm(), { localId, tipoId, grupoId, ambiente: "Salão de vendas" }, deps);
  const hoje = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const { id: contratoId } = await criarContrato(
    adm(),
    {
      localId,
      inicio: iso(new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth(), 1))),
      fim: iso(new Date(Date.UTC(hoje.getFullYear() + 1, hoje.getMonth(), 0))),
      art: "ART-PORTAL-1",
      valor: "12000.00",
      indice: "PERCENTUAL_FIXO",
      frequencia: "MENSAL",
      percentual: "5.00",
    },
    deps,
  );
  const { id: pmocId } = await criarPmoc(adm(), { contratoId, copiarDoAnterior: false }, deps);
  const rowVersion = (await obterPmoc(adm(), pmocId, deps))?.rowVersion ?? 0;
  await emitirPmoc(
    adm(),
    { pmocId, rowVersion },
    {
      db,
      armazenamento,
      chaveCertificado: chaveDeBase64(o.certKey),
      gerarPdf: gerarPdfPmoc,
      assinarPdf: assinarPdfComA1,
      urlVerificacao: (c: string) => `${o.baseURL}/verificar/${c}`,
      versaoApp: "demo",
    },
    hoje,
  );

  const [v1, v2] = (await db.withTransaction(adm(), (tx) =>
    tx.execute(sql`SELECT id, row_version FROM visit
      WHERE pmoc_id = ${pmocId} AND reference_month_index IN (1, 2)
      ORDER BY reference_month_index`),
  )) as unknown as { id: string; row_version: number }[];
  if (!v1 || !v2) throw new Error("Visitas dos meses 1 e 2 não criadas na emissão.");
  const ocorrencias = (await db.withTransaction(adm(), (tx) =>
    tx.execute(sql`SELECT id FROM occurrence WHERE pmoc_id = ${pmocId} AND month_index = 1`),
  )) as unknown as { id: string }[];
  await finalizarLancamento(
    adm(),
    {
      visitaId: v1.id,
      registros: ocorrencias.map((x) => ({
        ocorrenciaId: x.id,
        resultado: "OK",
        valorMedido: null,
        requerCorretiva: false,
        observacao: null,
        rowVersion: null,
      })),
      observacoes: [],
      dataDeExecucao: hojeEmSaoPaulo(hoje),
      executorId: o.tecnicoId,
    },
    deps,
    hoje,
  );
  const relatorio = {
    db,
    armazenamento,
    gerarPdf: gerarPdfRelatorio,
    urlVerificacao: (c: string) => `${o.baseURL}/verificar/${c}`,
    versaoApp: "demo",
  };
  const lido = await obterRelatorio(adm(), { canal: "PAINEL", visitaId: v1.id }, relatorio);
  await enviarRelatorio(
    adm(),
    {
      canal: "PAINEL",
      visitaId: v1.id,
      rowVersion: lido.versao?.rowVersion as number,
      texto: "Visita preventiva realizada. Filtros limpos e equipamento em operação.",
    },
    relatorio,
  );
  const proximoMes = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth() + 1, 15));
  await agendarVisita(
    adm(),
    {
      id: v2.id,
      rowVersion: v2.row_version,
      data: iso(proximoMes),
      horario: "09:30",
      tecnicoId: o.tecnicoId,
    },
    deps,
    hoje,
  );
  const [r] = (await db.withTransaction(adm(), (tx) =>
    tx.execute(sql`SELECT id FROM visit_report WHERE visit_id = ${v1.id}`),
  )) as unknown as { id: string }[];
  return { clienteId, pmocId, relatorioId: r?.id as string, localNome };
}
