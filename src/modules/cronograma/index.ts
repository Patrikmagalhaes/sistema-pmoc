/**
 * Módulo `cronograma` (RF-11): ocorrências e estados. Na Etapa 4 expõe o cálculo puro (RN-021 a
 * RN-028), usado pela pré-visualização do plano e pela emissão do PMOC, e o recálculo depois da
 * emissão (RN-032, RN-067, RN-068, RN-183, RN-184). Na Etapa 5, o processamento diário: `PREVISTA` →
 * `PENDENTE` e a notificação agrupada (RN-029, RN-106).
 */
export {
  type AtividadeDoPlano,
  buildSchedule,
  type ContratoDoCronograma,
  type EquipamentoDoCronograma,
  type EstadoOcorrencia,
  INTERVALO_MESES,
  indiceDoMes,
  type MesDoContrato,
  type MotivoRecalculo,
  maisFrequenteQueAsVisitas,
  mesesDoCronograma,
  mesesPrevistos,
  type OcorrenciaExistente,
  type OcorrenciaPrevista,
  primeiroMesRecalculavel,
  type Recalculo,
  recalcularCronograma,
} from "./domain/cronograma";
export {
  chaveDePendencias,
  type GrupoDePendencias,
  mesAno,
  TITULO_PENDENCIAS,
  textoDePendencias,
} from "./domain/pendencias";
export {
  type CronogramaDeps,
  gravarRecalculoNaTransacao,
  listarPendenciasDoPainel,
  marcarPendentesNaTransacao,
  type OcorrenciaGravada,
  ocorrenciasDoPmocNaTransacao,
  type PendenciaNoPainel,
} from "./service";
