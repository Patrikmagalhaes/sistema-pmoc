"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { UFS } from "@/lib/endereco";
import {
  atualizarCliente,
  atualizarContrato,
  atualizarLocal,
  cancelarContrato,
  confirmarRenovacao,
  criarCliente,
  criarContrato,
  criarLocal,
  ErroClientes,
  excluirCliente,
  excluirContrato,
  excluirLocal,
  previaDaMudancaDeVisitas,
} from "@/modules/clientes";
import { sessionAction } from "@/server/action";
import { getDatabase } from "@/server/db";

/** Resultado das actions de TL-109/TL-110: erro de regra com código estável e mensagem da tela. */
export type Resultado<T = object> =
  | ({ ok: true } & T)
  | {
      ok: false;
      codigo: string;
      mensagem: string;
      campos?: Record<string, string>;
      /** E-04.2: cliente que já tem o CNPJ. */
      existenteId?: string;
    };

async function executar<T extends object>(fn: () => Promise<T>): Promise<Resultado<T>> {
  try {
    const r = await fn();
    revalidatePath("/adm/clientes");
    revalidatePath("/adm/locais");
    revalidatePath("/adm/contratos");
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ErroClientes) {
      const campos = e.campo ? { [e.campo]: e.message } : undefined;
      return {
        ok: false,
        codigo: e.codigo,
        mensagem: e.message,
        campos,
        existenteId: e.existenteId,
      };
    }
    if (e instanceof z.ZodError) {
      // UF-02: erro de validação do servidor vai para o campo (caminho com ponto, ex.: endereco.cep).
      const campos = Object.fromEntries(e.issues.map((i) => [i.path.join("."), i.message]));
      return { ok: false, codigo: "VALIDACAO", mensagem: "Confira os campos.", campos };
    }
    throw e;
  }
}

const deps = () => ({ db: getDatabase() });
const comVersao = { id: z.uuid(), rowVersion: z.number().int() };
const endereco = z.object({
  logradouro: z.string(),
  numero: z.string().nullish(),
  semNumero: z.boolean(),
  complemento: z.string().nullish(),
  bairro: z.string().nullish(),
  cidade: z.string(),
  uf: z.enum(UFS),
  cep: z.string(),
});
const dadosCliente = {
  razaoSocial: z.string(),
  nomeFantasia: z.string().nullish(),
  cnpj: z.string(),
  telefone1: z.string().nullish(),
  telefone2: z.string().nullish(),
  endereco,
};
const dadosLocal = { nome: z.string(), telefone: z.string().nullish(), endereco };
const excluir = z.object({ ...comVersao, motivo: z.string().nullish() });

/** TL-109 "Salvar" (criação), FL-04 passo 2. */
export const criarClienteAction = sessionAction
  .inputSchema(z.object(dadosCliente))
  .action(async ({ parsedInput, ctx }) =>
    executar(() => criarCliente(ctx.req, parsedInput, deps())),
  );

export const atualizarClienteAction = sessionAction
  .inputSchema(z.object({ ...comVersao, ...dadosCliente }))
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      await atualizarCliente(ctx.req, parsedInput, deps());
      return {};
    }),
  );

/** TL-109 "Excluir cliente" (E-04.7). */
export const excluirClienteAction = sessionAction
  .inputSchema(excluir)
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      await excluirCliente(ctx.req, parsedInput, deps());
      return {};
    }),
  );

/** TL-110 "Salvar" (criação), FL-04 passo 3: devolve o código gerado. */
export const criarLocalAction = sessionAction
  .inputSchema(z.object({ clienteId: z.uuid(), ...dadosLocal }))
  .action(async ({ parsedInput, ctx }) => executar(() => criarLocal(ctx.req, parsedInput, deps())));

export const atualizarLocalAction = sessionAction
  .inputSchema(z.object({ ...comVersao, ...dadosLocal }))
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      await atualizarLocal(ctx.req, parsedInput, deps());
      return {};
    }),
  );

/** TL-110 "Excluir local" (E-04.7). */
export const excluirLocalAction = sessionAction
  .inputSchema(excluir)
  .action(async ({ parsedInput, ctx }) =>
    executar(() => excluirLocal(ctx.req, parsedInput, deps())),
  );

// ---- contrato (TL-112; FL-06) -------------------------------------------------------------------

const dadosContrato = {
  inicio: z.string(),
  fim: z.string(),
  art: z.string(),
  th: z.string().nullish(),
  revisao: z.string().nullish(),
  // DEC-43: validados no serviço (RN-195; E-06.8 a E-06.10).
  valor: z.string(),
  indice: z.string(),
  percentual: z.string().nullish(),
  // DEC-45: validados no serviço (RN-198; E-06.11 a E-06.13).
  frequencia: z.string(),
  mesesVisita: z.array(z.number().int()).nullish(),
};

/** TL-112 "Salvar" (criação e renovação, com `anteriorId`). */
export const criarContratoAction = sessionAction
  .inputSchema(z.object({ localId: z.uuid(), anteriorId: z.uuid().nullish(), ...dadosContrato }))
  .action(async ({ parsedInput, ctx }) =>
    executar(() => criarContrato(ctx.req, parsedInput, deps())),
  );

/** TL-112 "Salvar" do contrato existente; com recálculo (RN-201), devolve o resultado. */
export const atualizarContratoAction = sessionAction
  .inputSchema(z.object({ ...comVersao, ...dadosContrato, motivo: z.string().nullish() }))
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      const { recalculo } = await atualizarContrato(ctx.req, parsedInput, deps());
      revalidatePath("/adm/pmocs");
      return { recalculo };
    }),
  );

/** FL-06 "mudar a frequência com PMOC emitido" passo 2 (RN-201): prévia, nada é gravado. */
export const previaDaMudancaDeVisitasAction = sessionAction
  .inputSchema(
    z.object({
      id: z.uuid(),
      frequencia: z.string(),
      mesesVisita: z.array(z.number().int()).nullish(),
    }),
  )
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => ({
      impacto: await previaDaMudancaDeVisitas(ctx.req, parsedInput, deps()),
    })),
  );

/** TL-112 "Cancelar contrato" (RN-144): data e motivo obrigatório. */
export const cancelarContratoAction = sessionAction
  .inputSchema(z.object({ ...comVersao, data: z.string(), motivo: z.string() }))
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      await cancelarContrato(ctx.req, parsedInput, deps());
      return {};
    }),
  );

/** TL-112 "Confirmar renovação" (RN-192). */
export const confirmarRenovacaoAction = sessionAction
  .inputSchema(z.object(comVersao))
  .action(async ({ parsedInput, ctx }) =>
    executar(async () => {
      await confirmarRenovacao(ctx.req, parsedInput, deps());
      return {};
    }),
  );

/** TL-112 "Excluir". */
export const excluirContratoAction = sessionAction
  .inputSchema(excluir)
  .action(async ({ parsedInput, ctx }) =>
    executar(() => excluirContrato(ctx.req, parsedInput, deps())),
  );
