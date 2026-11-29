/**
 * Módulo `jobs` (05 §3.9; Etapa 5): processamento diário (FL-18; J-01 e J-02) e o registro de cada
 * execução em `job_run` (06 OBS-10). A fila (pg-boss) e as rotas de cron ficam em `src/server/jobs`.
 */
export { codigoDoErro } from "./domain/execucao";
export type { Execucao, SituacaoJob } from "./repo";
export {
  type CodigoErroJobs,
  ErroJobs,
  type JobsDeps,
  processamentoDiario,
  type ResultadoDiario,
  registrarChamadaDaFila,
  ultimasExecucoes,
} from "./service";
