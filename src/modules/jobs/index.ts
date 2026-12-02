/**
 * Módulo `jobs` (05 §3.9; Etapa 5): processamento diário (FL-18; J-01 e J-02), o registro de cada
 * execução em `job_run` (06 OBS-10) e a notificação de falha final (06 OBS-36). A fila (pg-boss) e as
 * rotas de cron ficam em `src/server/jobs`.
 */
export { codigoDoErro, type FalhaFinal, textoDeFalhaFinal } from "./domain/execucao";
export type { Execucao, SituacaoJob } from "./repo";
export {
  type CodigoErroJobs,
  ErroJobs,
  type JobsDeps,
  notificarFalhaFinal,
  processamentoDiario,
  type ResultadoDiario,
  registrarChamadaDaFila,
  ultimasExecucoes,
  verificarProntidao,
} from "./service";
