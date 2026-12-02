import "server-only";
import type { EntradaDaIa, GeradorDeTexto, ResultadoDaIa } from "@/modules/relatorios";

/** `ai_model` gravado pelo gerador de demonstração: fica claro no TL-133 que não foi IA. */
export const MODELO_DEMONSTRACAO = "demonstracao-local";

/** Tempo simulado da geração, para a tela mostrar "Gerando texto…" como com a IA. */
const ESPERA_MS = 1200;

/**
 * Gerador **de demonstração** do texto do relatório (`IA_RELATORIO=demonstracao`): monta o texto a
 * partir dos registros da visita, sem chamar API externa e sem custo. Serve para ver o fluxo do
 * FL-12 na demonstração local enquanto o fornecedor da IA não é escolhido (05 §3.12 [A VALIDAR]).
 * Nunca é usado em produção (`relatorioDeps`).
 */
export function geradorDeDemonstracao(esperaMs = ESPERA_MS): GeradorDeTexto {
  return {
    async gerar(e: EntradaDaIa): Promise<ResultadoDaIa> {
      if (esperaMs > 0) await new Promise((r) => setTimeout(r, esperaMs));
      const atividades = e.equipamentos.flatMap((q) => q.atividades);
      const nok = atividades.filter((a) => a.resultado === "NOK").length;
      const [ano, mes, dia] = e.visita.dataDeExecucao.split("-");
      return {
        ok: true,
        modelo: MODELO_DEMONSTRACAO,
        saida: {
          resumo:
            `[Texto de demonstração, gerado sem IA] Visita de manutenção preventiva em ` +
            `${e.local.nome} (${e.local.cidade}/${e.local.uf}) em ${dia}/${mes}/${ano}, com ` +
            `${e.equipamentos.length} equipamento(s) e ${atividades.length} atividade(s) registradas` +
            (nok > 0 ? `, das quais ${nok} não foram efetuadas.` : ", todas executadas."),
          equipamentos: e.equipamentos.map((q) => {
            const naoFeitas = q.atividades.filter((a) => a.resultado === "NOK").length;
            const medicoes = q.atividades
              .filter((a) => a.valor !== null)
              .map(
                (a) =>
                  `${a.titulo}: ${String(a.valor).replace(".", ",")}${a.unidade ? ` ${a.unidade}` : ""}`,
              );
            return {
              ref: q.ref,
              situacao:
                (naoFeitas > 0
                  ? `${naoFeitas} atividade(s) não efetuada(s).`
                  : "Atividades preventivas executadas.") +
                (medicoes.length > 0 ? ` Medições: ${medicoes.join("; ")}.` : "") +
                (q.observacao ? ` Observação: ${q.observacao}` : ""),
            };
          }),
          necessidadesDeCorretiva: atividades
            .filter((a) => a.resultado === "NOK" || a.requerCorretiva)
            .map((a) => ({
              ref: a.ref,
              descricao:
                (a.resultado === "NOK"
                  ? "Atividade não efetuada nesta visita."
                  : "Indicada a necessidade de manutenção corretiva.") +
                (a.observacao ? ` ${a.observacao}` : ""),
            })),
        },
      };
    },
  };
}
