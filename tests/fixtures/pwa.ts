/**
 * Apoio dos testes do PWA (`src/pwa`): banco local sobre `fake-indexeddb`, visita como o servidor
 * manda (`VisitaDoAparelho`) e uma API falsa no lugar de `/api/sync/v1`. Dados fictícios.
 */
import "fake-indexeddb/auto";
import { vi } from "vitest";
import type {
  AgendaDoAparelho,
  ResultadoDaOperacao,
  ResultadoDoEnvio,
  VisitaDoAparelho,
} from "@/modules/execucao";
import { BancoLocal } from "@/pwa/db";
import type { ApiDoAparelho } from "@/pwa/sync/api";

export const TECNICO = "00000000-0000-4000-8000-0000000000a1";
export const OUTRO_TECNICO = "00000000-0000-4000-8000-0000000000a2";

/** Item que o teste sabe que existe (`noUncheckedIndexedAccess`); falha o teste se não existir. */
export function existe<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error("Esperado no teste, mas ausente.");
  return x;
}

let n = 0;
/** Banco novo e vazio por teste. */
export async function bancoDeTeste(): Promise<BancoLocal> {
  n += 1;
  const db = new BancoLocal(`pmoc-teste-${n}-${Math.random()}`);
  await db.open();
  return db;
}

const uuid = (prefixo: string, i: number) =>
  `${prefixo}-0000-4000-8000-${String(i).padStart(12, "0")}`;

/** Visita com `equipamentos` equipamentos e `atividades` atividades em cada um. */
export function visitaDoServidor(
  i: number,
  o: Partial<VisitaDoAparelho> & { equipamentos?: number; atividadesPorEquipamento?: number } = {},
): VisitaDoAparelho {
  const { equipamentos: qtdEq = 2, atividadesPorEquipamento = 2, ...resto } = o;
  const id = uuid("10000000", i);
  const equipamentos = Array.from({ length: qtdEq }, (_, e) => ({
    id: uuid("20000000", i * 100 + e),
    tag: `TAG-${i}-${e}`,
    tipo: "Split",
    grupo: "Ar-condicionado",
    ambiente: `Sala ${e}`,
    marca: null,
    modelo: null,
    ativo: true,
  }));
  const atividades = equipamentos.flatMap((eq, e) =>
    Array.from({ length: atividadesPorEquipamento }, (_, a) => ({
      ocorrenciaId: uuid("30000000", i * 10_000 + e * 100 + a),
      equipamentoId: eq.id,
      titulo: a === 1 ? "Medir tensão" : "Limpar filtro",
      natureza: (a === 1 ? "MEDICAO" : "VERIFICACAO") as "MEDICAO" | "VERIFICACAO",
      unidade: a === 1 ? "V" : null,
      exigeFoto: false,
      estado: "PREVISTA",
      mesReferencia: "2026-12-01",
    })),
  );
  return {
    id,
    rowVersion: 1,
    estado: "AGENDADA",
    agenda: { tecnicoId: TECNICO, data: "2026-12-01", horario: "08:00" },
    mesReferencia: "2026-12-01",
    iniciadaEm: null,
    local: {
      id: uuid("40000000", i),
      codigo: `L${i}`,
      nome: `Local ${i}`,
      telefone: null,
      logradouro: "Rua Fictícia",
      numero: "1",
      complemento: null,
      bairro: null,
      cidade: "São Paulo",
      uf: "SP",
      cep: "01000000",
    },
    equipamentos,
    atividades,
    registros: [],
    observacoes: [],
    fotos: [],
    comprovanteEnviadoEm: null,
    ...resto,
  };
}

export function agenda(visitas: VisitaDoAparelho[], o: Partial<AgendaDoAparelho> = {}) {
  return {
    cursor: "2026-12-01T10:00:00.000Z",
    ids: visitas.map((v) => v.id),
    visitas,
    termo: { versao: 1, texto: "Termo de teste." },
    ...o,
  } satisfies AgendaDoAparelho;
}

/** Resposta do `push` que aceita tudo (`ok`), com `rowVersion` 2. */
export const aceitarTudo = (corpo: { operacoes: unknown[] }): ResultadoDoEnvio => ({
  resultados: corpo.operacoes.map(
    (o) =>
      ({
        chave: (o as { chave: string }).chave,
        status: "ok",
        rowVersion: 2,
        revisao: null,
        duplicada: false,
      }) satisfies ResultadoDaOperacao,
  ),
});

/** API falsa: cada método é um `vi.fn` com resposta padrão de sucesso. */
export function apiFalsa(padrao: { agenda?: AgendaDoAparelho } = {}) {
  return {
    baixar: vi.fn(async (_: { cursor: string | null; maisDias: number }) =>
      structuredClone(padrao.agenda ?? agenda([])),
    ),
    enviar: vi.fn(async (corpo: { operacoes: unknown[] }) => aceitarTudo(corpo)),
    prepararFoto: vi.fn(
      async () => ({ url: "/api/arquivos/envio?t=x", comprovante: "c" }) as const,
    ),
    enviarArquivo: vi.fn(async () => "OK" as const),
    confirmarFoto: vi.fn(
      async (op: unknown): Promise<ResultadoDaOperacao> => ({
        chave: (op as { chave: string }).chave,
        status: "ok",
        rowVersion: null,
        revisao: null,
        duplicada: false,
      }),
    ),
    finalizadas: vi.fn(),
    finalizar: vi.fn(),
    relatorio: vi.fn(),
    gerarTexto: vi.fn(),
    previaDoRelatorio: vi.fn(),
    enviarRelatorio: vi.fn(),
    pdfDoRelatorio: vi.fn(),
  } satisfies Record<keyof ApiDoAparelho, unknown>;
}

export type ApiFalsa = ReturnType<typeof apiFalsa>;
