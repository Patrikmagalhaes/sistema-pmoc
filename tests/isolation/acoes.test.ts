/**
 * Isolamento das Server Actions e rotas de API (decisão B13; 05 §3.11; 06 SEG-20 a SEG-25; RN-162).
 *
 * 1. Inventário: toda action (`src/app/**\/actions.ts`) e toda rota (`src/app/api/**\/route.ts`) precisa
 *    estar no registro abaixo; action ou rota nova sem caso de isolamento quebra o CI (05 §3.11).
 * 2. Ações só do ADM: o layout da área `/adm` não protege Server Action (ela é um POST direto), então a
 *    barreira é o `can` do serviço (MOD-04). `TECNICO` e `CLIENTE` recebem `SEM_PERMISSAO` e nada é
 *    gravado. O `CLIENTE` A tenta com IDs do B.
 * 3. Leitura: `CLIENTE` A pedindo cadastro ou PMOC do B recebe `null` (a tela devolve 404, RN-162).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  atualizarUsuario,
  criarUsuario,
  exportarDadosDoTitular,
  inativarUsuario,
  reativarUsuario,
  redefinirSegundoFator,
  reenviarLinkSenha,
  registrarPedidoDeTitular,
  responderPedidoDeTitular,
} from "../../src/modules/acesso";
import { prepararEnvio } from "../../src/modules/arquivos";
import {
  alterarSituacaoAtividade,
  alterarSituacaoGrupo,
  alterarSituacaoTipo,
  atualizarAtividade,
  atualizarTipo,
  criarTipo,
  excluirAtividade,
  excluirGrupo,
  excluirTipo,
  incluirAtividade,
  incluirGrupo,
  renomearGrupo,
} from "../../src/modules/biblioteca";
import {
  atualizarCliente,
  atualizarContrato,
  atualizarLocal,
  cabecalhoDoPortal,
  cancelarContrato,
  confirmarRenovacao,
  criarCliente,
  criarContrato,
  criarLocal,
  excluirCliente,
  excluirContrato,
  excluirLocal,
  listarClientes,
  listarContratosDoLocal,
  obterCliente,
  obterContrato,
  obterLocal,
  previaDaMudancaDeVisitas,
} from "../../src/modules/clientes";
import { enviarCertificado, salvarEmpresa, salvarRt } from "../../src/modules/empresa";
import {
  alterarSituacaoEquipamento,
  atualizarEquipamento,
  criarEquipamento,
  equipamentosDoPortal,
  excluirEquipamento,
  listarEquipamentosDoLocal,
  obterEquipamento,
} from "../../src/modules/equipamentos";
import {
  confirmarFotoDoAdm,
  excluirFotoDoAdm,
  finalizarLancamento,
  obterLancamento,
  prepararFotoDoAdm,
  resolverPendencias,
  resolverRevisaoDaSincronizacao,
  salvarLancamento,
} from "../../src/modules/execucao";
import {
  alterarPeriodicidade,
  criarPmoc,
  emitirPmoc,
  incluirAtividadeDaBiblioteca,
  incluirAtividadeNova,
  obterPmoc,
  pmocDoPortal,
  pmocsDoPortal,
  previaDaMudancaNoPlano,
  registrarObservacaoDoPmoc,
  removerAtividadeDoPlano,
  restaurarAtividadeDoPlano,
  verificarEmissao,
} from "../../src/modules/pmoc";
import {
  criarNovaVersaoDoRelatorio,
  enviarRelatorio,
  gerarTextoComIa,
  previsualizarPdf,
  registrarObservacaoDoRelatorio,
  relatorioDoPortal,
  relatoriosDoPortal,
  retirarDeAssinatura,
  salvarTexto,
} from "../../src/modules/relatorios";
import {
  agendarVisita,
  cancelarVisita,
  criarVisitaAvulsa,
  dividirVisita,
  incluirPendencias,
  listarAgenda,
  obterVisita,
  visitasDoPortal,
} from "../../src/modules/visitas";
import type { RequestContext } from "../../src/server/context";
import {
  admCtx,
  appDatabase,
  clientCtx,
  ensureSeed,
  SEED,
  technicianCtx,
} from "../integration/helpers";

const db = appDatabase();
let owner: postgres.Sql;

beforeAll(async () => {
  await ensureSeed(db);
  owner = postgres(inject("dbOwnerUrl"), { max: 1, onnotice: () => {} });
});
afterAll(async () => {
  await owner.end();
  await db.close();
});

// Deps mínimas: a recusa acontece antes de qualquer uso de Storage, Better Auth ou cifra. Se um serviço
// deixar de checar a permissão primeiro, ele quebra aqui com outro erro, e o teste falha.
const d = { db } as never;
const nada = {} as never;
const S = SEED;
const v = { rowVersion: 1, motivo: null };

type Chamada = (ctx: RequestContext) => Promise<unknown>;

type Caso =
  /** Só o ADM: `TECNICO` e `CLIENTE` recebem `SEM_PERMISSAO` e nada é gravado. */
  | { tipo: "SO_ADM"; chamadas: Chamada[] }
  /** Acessível a todo perfil logado, sobre o próprio usuário: coberto pelo teste citado. */
  | { tipo: "PROPRIO_USUARIO"; arquivo: string; teste: string }
  /** Sem sessão: a autorização é outra (token, código público) e o teste citado a cobre. */
  | { tipo: "SEM_SESSAO"; arquivo: string; teste: string }
  /** Só o técnico, nas próprias visitas (RN-164, RN-165): coberto pelo teste citado. */
  | { tipo: "VISITA_DO_TECNICO"; arquivo: string; teste: string }
  /** Só o usuário do cliente dono do documento (RN-122, RN-162): coberto pelo teste citado. */
  | { tipo: "DOCUMENTO_DO_CLIENTE"; arquivo: string; teste: string };

/** Chave: caminho em `src/app` sem os grupos de rota `(x)`, mais o nome exportado. */
const ACTIONS: Record<string, Caso> = {
  // Clientes, locais e contratos (TL-108 a TL-112)
  "adm/clientes#criarClienteAction": soAdm((c) => criarCliente(c, nada, d)),
  "adm/clientes#atualizarClienteAction": soAdm((c) =>
    atualizarCliente(c, { id: S.clientBId, ...v } as never, d),
  ),
  "adm/clientes#excluirClienteAction": soAdm((c) =>
    excluirCliente(c, { id: S.clientBId, ...v }, d),
  ),
  "adm/clientes#criarLocalAction": soAdm((c) =>
    criarLocal(c, { clientId: S.clientBId } as never, d),
  ),
  "adm/clientes#atualizarLocalAction": soAdm((c) =>
    atualizarLocal(c, { id: S.siteBId, ...v } as never, d),
  ),
  "adm/clientes#excluirLocalAction": soAdm((c) => excluirLocal(c, { id: S.siteBId, ...v }, d)),
  "adm/clientes#criarContratoAction": soAdm((c) =>
    criarContrato(c, { localId: S.siteBId } as never, d),
  ),
  "adm/clientes#atualizarContratoAction": soAdm((c) =>
    atualizarContrato(c, { id: S.contractBId, ...v } as never, d),
  ),
  "adm/clientes#cancelarContratoAction": soAdm((c) =>
    cancelarContrato(c, { id: S.contractBId, ...v } as never, d),
  ),
  "adm/clientes#confirmarRenovacaoAction": soAdm((c) =>
    confirmarRenovacao(c, { id: S.contractBId, rowVersion: 1 }, d),
  ),
  "adm/clientes#previaDaMudancaDeVisitasAction": soAdm((c) =>
    previaDaMudancaDeVisitas(c, { id: S.contractBId, frequencia: "BIMESTRAL" }, d),
  ),
  "adm/clientes#excluirContratoAction": soAdm((c) =>
    excluirContrato(c, { id: S.contractBId, ...v }, d),
  ),
  // Empresa, RT e certificado (TL-102, TL-103)
  "adm/empresa#salvarEmpresaAction": soAdm((c) => salvarEmpresa(c, nada, d)),
  "adm/empresa#salvarRtAction": soAdm((c) => salvarRt(c, nada, d)),
  "adm/empresa#enviarCertificadoAction": soAdm((c) => enviarCertificado(c, nada, d)),
  // Equipamentos (TL-111)
  "adm/equipamentos#criarEquipamentoAction": soAdm((c) =>
    criarEquipamento(c, { localId: S.siteBId } as never, d),
  ),
  "adm/equipamentos#atualizarEquipamentoAction": soAdm((c) =>
    atualizarEquipamento(c, { id: S.equipmentBId, ...v } as never, d),
  ),
  "adm/equipamentos#alterarSituacaoEquipamentoAction": soAdm((c) =>
    alterarSituacaoEquipamento(c, { id: S.equipmentBId, ...v } as never, d),
  ),
  "adm/equipamentos#excluirEquipamentoAction": soAdm((c) =>
    excluirEquipamento(c, { id: S.equipmentBId, ...v } as never, d),
  ),
  // PMOC (TL-120, TL-121; FL-09)
  "adm/pmocs#previaDaMudancaAction": soAdm((c) =>
    previaDaMudancaNoPlano(c, { acao: "PERIODICIDADE", id: S.pmocBId, periodicidade: "MM" }, d),
  ),
  "adm/pmocs#criarPmocAction": soAdm((c) =>
    criarPmoc(c, { contratoId: S.contractBId } as never, d),
  ),
  "adm/pmocs#verificarEmissaoAction": soAdm((c) => verificarEmissao(c, S.pmocBId, d)),
  "adm/pmocs#emitirPmocAction": soAdm((c) =>
    emitirPmoc(c, { pmocId: S.pmocBId, rowVersion: 1 }, d),
  ),
  "adm/pmocs#alterarPeriodicidadeAction": soAdm((c) =>
    alterarPeriodicidade(c, { id: S.pmocBId, ...v } as never, d),
  ),
  "adm/pmocs#removerAtividadeAction": soAdm((c) =>
    removerAtividadeDoPlano(c, { id: S.pmocBId, ...v } as never, d),
  ),
  "adm/pmocs#restaurarAtividadeAction": soAdm((c) =>
    restaurarAtividadeDoPlano(c, { id: S.pmocBId, ...v } as never, d),
  ),
  "adm/pmocs#incluirDaBibliotecaAction": soAdm((c) =>
    incluirAtividadeDaBiblioteca(c, { pmocId: S.pmocBId } as never, d),
  ),
  "adm/pmocs#incluirNovaAction": soAdm((c) =>
    incluirAtividadeNova(c, { pmocId: S.pmocBId } as never, d),
  ),
  "adm/pmocs#registrarObservacaoAction": soAdm((c) =>
    registrarObservacaoDoPmoc(c, { pmocId: S.pmocBId, nota: "x" }, d),
  ),
  // Agenda (TL-130, TL-131; FL-10)
  "adm/visitas#agendarVisitaAction": soAdm((c) =>
    agendarVisita(
      c,
      { id: S.visitBId, ...v, data: "2026-12-01", tecnicoId: S.technicianUserId },
      d,
    ),
  ),
  "adm/visitas#cancelarVisitaAction": soAdm((c) => cancelarVisita(c, { id: S.visitBId, ...v }, d)),
  "adm/visitas#dividirVisitaAction": soAdm((c) =>
    dividirVisita(c, { id: S.visitBId, ...v, ocorrencias: [] }, d),
  ),
  "adm/visitas#incluirPendenciasAction": soAdm((c) =>
    incluirPendencias(c, { id: S.visitBId, ...v, ocorrencias: [S.visitBId] }, d),
  ),
  "adm/visitas#criarVisitaAvulsaAction": soAdm((c) =>
    criarVisitaAvulsa(c, { localId: S.siteBId, indice: 1, ocorrencias: [S.visitBId] }, d),
  ),
  // Painel de pendências (TL-100, blocos de sincronização; AF-03)
  "adm#resolverRevisaoAction": soAdm((c) =>
    resolverRevisaoDaSincronizacao(c, { id: S.visitBId, rowVersion: 1, nota: null }, d),
  ),
  "adm#resolverPendenciasAction": soAdm((c) =>
    resolverPendencias(
      c,
      { itens: [{ ocorrenciaId: S.visitBId, rowVersion: 1, acao: "CANCELAR" }] },
      d,
    ),
  ),
  // Lançamento manual e correção (TL-132; Etapa 7)
  "adm/visitas/[id]/lancamento#salvarLancamentoAction": soAdm((c) =>
    salvarLancamento(c, { visitaId: S.visitBId, registros: [], observacoes: [] }, d),
  ),
  "adm/visitas/[id]/lancamento#finalizarLancamentoAction": soAdm((c) =>
    finalizarLancamento(
      c,
      {
        visitaId: S.visitBId,
        registros: [],
        observacoes: [],
        dataDeExecucao: "2026-11-01",
        executorId: S.technicianUserId,
      },
      d,
    ),
  ),
  "adm/visitas/[id]/lancamento#prepararFotoAction": soAdm((c) =>
    prepararFotoDoAdm(
      c,
      {
        visitaId: S.visitBId,
        equipamentoId: S.equipmentBId,
        tipo: "image/jpeg",
        tamanho: 10,
        sha256: "0".repeat(64),
      },
      d,
    ),
  ),
  "adm/visitas/[id]/lancamento#confirmarFotoAction": soAdm((c) =>
    confirmarFotoDoAdm(
      c,
      { visitaId: S.visitBId, equipamentoId: S.equipmentBId, comprovante: "x" },
      d,
    ),
  ),
  "adm/visitas/[id]/lancamento#excluirFotoAction": soAdm((c) =>
    excluirFotoDoAdm(c, { fotoId: S.visitBId }, d),
  ),
  // Relatório da visita pelo painel (TL-133; Etapa 8): o canal PAINEL é só do ADM
  "adm/visitas/[id]/relatorio#gerarTextoAction": soAdm((c) =>
    gerarTextoComIa(c, { canal: "PAINEL", visitaId: S.visitBId, rowVersion: 1 }, d),
  ),
  "adm/visitas/[id]/relatorio#salvarTextoAction": soAdm((c) =>
    salvarTexto(c, { canal: "PAINEL", visitaId: S.visitBId, rowVersion: 1, texto: "x" }, d),
  ),
  "adm/visitas/[id]/relatorio#previaAction": soAdm((c) =>
    previsualizarPdf(c, { canal: "PAINEL", visitaId: S.visitBId, texto: "x" }, d),
  ),
  "adm/visitas/[id]/relatorio#enviarRelatorioAction": soAdm((c) =>
    enviarRelatorio(c, { canal: "PAINEL", visitaId: S.visitBId, rowVersion: 1, texto: "x" }, d),
  ),
  "adm/visitas/[id]/relatorio#retirarAction": soAdm((c) =>
    retirarDeAssinatura(c, { visitaId: S.visitBId, rowVersion: 1, motivo: null }, d),
  ),
  "adm/visitas/[id]/relatorio#registrarObservacaoAction": soAdm((c) =>
    registrarObservacaoDoRelatorio(c, { visitaId: S.visitBId, nota: "x" }, d),
  ),
  "adm/visitas/[id]/relatorio#criarNovaVersaoAction": soAdm((c) =>
    criarNovaVersaoDoRelatorio(c, { visitaId: S.visitBId, rowVersion: 1 }, d),
  ),
  // Biblioteca (TL-104, TL-105)
  "adm/tipos#criarTipoAction": soAdm((c) => criarTipo(c, nada, d)),
  "adm/tipos#atualizarTipoAction": soAdm((c) =>
    atualizarTipo(c, { id: S.equipmentTypeId, ...v } as never, d),
  ),
  "adm/tipos#alterarSituacaoAction": soAdm(
    (c) => alterarSituacaoTipo(c, { id: S.equipmentTypeId, ...v } as never, d),
    (c) => alterarSituacaoGrupo(c, { id: S.equipmentGroupId, ...v } as never, d),
    (c) => alterarSituacaoAtividade(c, { id: S.equipmentTypeId, ...v } as never, d),
  ),
  "adm/tipos#excluirAction": soAdm(
    (c) => excluirTipo(c, { id: S.equipmentTypeId, ...v } as never, d),
    (c) => excluirGrupo(c, { id: S.equipmentGroupId, ...v } as never, d),
    (c) => excluirAtividade(c, { id: S.equipmentTypeId, ...v } as never, d),
  ),
  "adm/tipos#incluirGrupoAction": soAdm((c) =>
    incluirGrupo(c, { tipoId: S.equipmentTypeId, nome: "X" } as never, d),
  ),
  "adm/tipos#renomearGrupoAction": soAdm((c) =>
    renomearGrupo(c, { id: S.equipmentGroupId, ...v } as never, d),
  ),
  "adm/tipos#incluirAtividadeAction": soAdm((c) =>
    incluirAtividade(c, { tipoId: S.equipmentTypeId } as never, d),
  ),
  "adm/tipos#atualizarAtividadeAction": soAdm((c) =>
    atualizarAtividade(c, { id: S.equipmentTypeId, ...v } as never, d),
  ),
  // Usuários (TL-106, TL-107)
  "adm/usuarios#criarUsuarioAction": soAdm((c) => criarUsuario(c, nada, nada, d)),
  "adm/usuarios#atualizarUsuarioAction": soAdm((c) =>
    atualizarUsuario(c, { id: S.clientBUserId, ...v } as never, d),
  ),
  "adm/usuarios#inativarUsuarioAction": soAdm((c) =>
    inativarUsuario(c, { id: S.clientBUserId, ...v } as never, nada, d),
  ),
  "adm/usuarios#reativarUsuarioAction": soAdm((c) =>
    reativarUsuario(c, { id: S.clientBUserId, ...v } as never, nada, d),
  ),
  "adm/usuarios#redefinirSegundoFatorAction": soAdm((c) =>
    redefinirSegundoFator(c, { id: S.admUserId } as never, nada, d),
  ),
  "adm/usuarios#reenviarLinkAction": soAdm((c) => reenviarLinkSenha(c, S.clientBUserId, d)),
  // TL-140 Pedidos de titular (Etapa 10): só ADM (`usuario.gerenciar`)
  "adm/lgpd#registrarPedidoAction": soAdm((c) =>
    registrarPedidoDeTitular(
      c,
      { nome: "X", email: "x@x.test", tipo: "CORRECAO", recebidoEm: "2026-12-01" },
      "2026-12-02",
      d,
    ),
  ),
  "adm/lgpd#responderPedidoAction": soAdm((c) =>
    responderPedidoDeTitular(
      c,
      { id: S.clientBUserId, rowVersion: 1, desfecho: "RECUSADO", resposta: "x" },
      "2026-12-02",
      d,
    ),
  ),
  "adm/lgpd#exportarDadosAction": soAdm((c) =>
    exportarDadosDoTitular(c, { pedidoId: S.clientBUserId, senha: "x" }, nada, d),
  ),
  // Minha conta (TL-005): todo perfil, só sobre o próprio usuário
  "conta#salvarMeusDadosAction": {
    tipo: "PROPRIO_USUARIO",
    arquivo: "tests/integration/acesso.test.ts",
    teste: "cada um corrige só os próprios dados, com row_version",
  },
  "conta#encerrarSessaoAction": {
    tipo: "PROPRIO_USUARIO",
    arquivo: "tests/integration/acesso.test.ts",
    teste: "não alcança a sessão de outro usuário (RN-162)",
  },
  "conta#encerrarOutrasSessoesAction": {
    tipo: "PROPRIO_USUARIO",
    arquivo: "tests/integration/acesso.test.ts",
    teste: "lista as próprias sessões, encerra uma e depois todas as outras (SEG-13)",
  },
  // Notificações (TL-010): todo perfil, só sobre as próprias (RN-107, RN-162)
  "notificacoes#abrirNotificacaoAction": {
    tipo: "PROPRIO_USUARIO",
    arquivo: "tests/integration/notificacoes.test.ts",
    teste: "RN-162: a notificação de outro usuário é como se não existisse e continua não lida",
  },
  "notificacoes#marcarTodasComoLidasAction": {
    tipo: "PROPRIO_USUARIO",
    arquivo: "tests/integration/notificacoes.test.ts",
    teste: "DFT-13: marcar todas como lidas só alcança as do próprio usuário; filtro Não lidas",
  },
  // Ficha atualizada (RF-16; RN-131): ADM e o cliente dono do PMOC; técnico e outro cliente, 404
  "cliente#gerarFichaAction": {
    tipo: "DOCUMENTO_DO_CLIENTE",
    arquivo: "tests/integration/ficha.test.ts",
    teste: "RN-162 / RN-166: cliente de outro PMOC e técnico recebem 404",
  },
  "adm/pmocs#gerarFichaAction": {
    tipo: "DOCUMENTO_DO_CLIENTE",
    arquivo: "tests/integration/ficha.test.ts",
    teste: "RN-162 / RN-166: cliente de outro PMOC e técnico recebem 404",
  },
  // Assinatura do cliente (TL-307; Etapa 9): só o próprio cliente; ADM e técnico, 403; outro cliente, 404
  "cliente#assinarDocumentoAction": {
    tipo: "DOCUMENTO_DO_CLIENTE",
    arquivo: "tests/integration/assinatura.test.ts",
    teste: "RN-162: usuário de outro cliente recebe 404",
  },
  // Definir senha (TL-003): sem sessão; o token do link é a autorização
  "senha/definir#definirSenhaAction": {
    tipo: "SEM_SESSAO",
    arquivo: "tests/integration/acesso.test.ts",
    teste:
      "TL-003 sem sessão: link inventado ou já usado devolve LINK_INVALIDO e não troca a senha",
  },
};

/** Rotas de API: chave é o caminho sob `src/app/api`. */
const ROTAS: Record<string, Caso> = {
  // Prepara a URL de envio (logo da empresa, SEG-50): só o ADM
  arquivos: soAdm((c) =>
    prepararEnvio(
      c,
      {
        finalidade: "LOGO_EMPRESA",
        nome: null,
        mime: "image/png",
        tamanho: 10,
        sha256: "0".repeat(64),
      },
      d,
    ),
  ),
  // Download: ADM e o cliente dono; os outros recebem 404 (RN-162, RN-163, RN-166)
  "arquivos/[id]": {
    tipo: "SEM_SESSAO",
    arquivo: "tests/isolation/arquivos.test.ts",
    teste: "CLIENTE A baixa o do A e recebe 404 no do B (e vice-versa)",
  },
  // PUT do armazenamento local (SEG-50): o token assinado é a autorização; em produção não existe
  "arquivos/envio": {
    tipo: "SEM_SESSAO",
    arquivo: "tests/integration/empresa.test.ts",
    teste: "a URL de envio é de uso único, com prazo, tipo e tamanho (armazenamento local)",
  },
  // Cron (SEG-29b): sem sessão; o CRON_SECRET é a autorização e os jobs só rodam como SISTEMA
  "cron/diario": {
    tipo: "SEM_SESSAO",
    arquivo: "src/server/jobs/cron.test.ts",
    teste: "sem cabeçalho, com segredo errado ou sem o prefixo Bearer: 401",
  },
  "cron/fila": {
    tipo: "SEM_SESSAO",
    arquivo: "tests/integration/jobs.test.ts",
    teste: "só o SISTEMA executa; ADM, TECNICO e CLIENTE recebem SEM_PERMISSAO",
  },
  // Monitor externo (06 OBS-50 a OBS-52): sem sessão e sem dado de nenhum cliente
  health: {
    tipo: "SEM_SESSAO",
    arquivo: "tests/e2e/cabecalhos.spec.ts",
    teste: "rota de API: cabeçalhos fixos, sem cache",
  },
  "health/ready": {
    tipo: "SEM_SESSAO",
    arquivo: "tests/integration/jobs.test.ts",
    teste: "banco responde; degraded só quando o J-01 esperado ainda não rodou com sucesso",
  },
  // Contador do sino (TL-010; DFT-14): só as não lidas do próprio usuário
  notificacoes: {
    tipo: "PROPRIO_USUARIO",
    arquivo: "tests/integration/notificacoes.test.ts",
    teste:
      "cada usuário vê só as próprias, da mais recente à mais antiga, com o total de não lidas",
  },
  // Sincronização do PWA (05 §6.4): só o técnico, nas visitas que são ou foram dele
  "sync/v1/bootstrap": {
    tipo: "VISITA_DO_TECNICO",
    arquivo: "tests/integration/sync.test.ts",
    teste: "B13: o técnico B não vê na agenda nem grava na visita que nunca foi dele (404)",
  },
  "sync/v1/pull": {
    tipo: "VISITA_DO_TECNICO",
    arquivo: "tests/integration/sync.test.ts",
    teste: "B13: o técnico B não vê na agenda nem grava na visita que nunca foi dele (404)",
  },
  "sync/v1/photos/upload-url": {
    tipo: "VISITA_DO_TECNICO",
    arquivo: "tests/integration/sync.test.ts",
    teste: "B13: o técnico B não prepara foto na visita do A (404)",
  },
  "sync/v1/photos/confirm": {
    tipo: "VISITA_DO_TECNICO",
    arquivo: "tests/integration/sync.test.ts",
    teste: "B13: o técnico B não confirma foto na visita do A, nem com envio válido do A (404)",
  },
  "sync/v1/push": {
    tipo: "VISITA_DO_TECNICO",
    arquivo: "tests/integration/sync.test.ts",
    teste: "B13: ocorrência de outra visita não é gravada pela visita do técnico (404)",
  },
  "sync/v1/finalizadas": {
    tipo: "VISITA_DO_TECNICO",
    arquivo: "tests/integration/sync.test.ts",
    teste: "TL-200 Finalizadas: só as visitas que o próprio técnico finalizou (B13)",
  },
  // Relatório no app (TL-205; Etapa 8): só o técnico que finalizou a visita (RN-167)
  ...Object.fromEntries(
    ["", "/gerar", "/previa", "/enviar", "/pdf"].map((r) => [
      `sync/v1/relatorio${r}`,
      {
        tipo: "VISITA_DO_TECNICO",
        arquivo: "tests/integration/relatorio.test.ts",
        teste: "B13: o técnico B não lê nem escreve no relatório da visita do A (404)",
      } satisfies Caso,
    ]),
  ),
  "sync/v1/finalize": {
    tipo: "VISITA_DO_TECNICO",
    arquivo: "tests/integration/sync.test.ts",
    teste: "B13: o técnico B não finaliza a visita do A (404); ADM não usa a rota (403)",
  },
  // Better Auth (AF-04): login, senha e segundo fator, cobertos pelo S-04 e pelos testes de acesso
  "auth/[...all]": {
    tipo: "SEM_SESSAO",
    arquivo: "tests/integration/acesso.test.ts",
    teste: "inativar bane e derruba a sessão ativa; o login passa a ser recusado",
  },
};

function soAdm(...chamadas: Chamada[]): Caso {
  return { tipo: "SO_ADM", chamadas };
}

// ---------------------------------------------------------------------------------------------
// 1. Inventário
// ---------------------------------------------------------------------------------------------

const APP = join(process.cwd(), "src", "app");

function arquivos(dir: string, nome: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return arquivos(p, nome);
    return f === nome ? [p] : [];
  });
}

/** `src/app/(adm)/adm/pmocs/actions.ts` → `adm/pmocs`. */
const semGrupos = (p: string) =>
  relative(APP, p)
    .split(sep)
    .slice(0, -1)
    .filter((s) => !/^\(.*\)$/.test(s))
    .join("/");

function actionsNoCodigo(): string[] {
  return arquivos(APP, "actions.ts").flatMap((p) =>
    [...readFileSync(p, "utf8").matchAll(/^export const (\w+)\s*=/gm)].map(
      (m) => `${semGrupos(p)}#${m[1]}`,
    ),
  );
}

function rotasNoCodigo(): string[] {
  const api = join(APP, "api");
  return arquivos(api, "route.ts").map((p) => relative(api, p).split(sep).slice(0, -1).join("/"));
}

describe("inventário (05 §3.11: rota ou action nova sem teste quebra o CI)", () => {
  it("toda Server Action tem caso de isolamento, e o registro não tem action que sumiu", () => {
    expect(actionsNoCodigo().sort()).toEqual(Object.keys(ACTIONS).sort());
  });

  it("toda rota de API tem caso de isolamento, e o registro não tem rota que sumiu", () => {
    expect(rotasNoCodigo().sort()).toEqual(Object.keys(ROTAS).sort());
  });

  it("o teste citado em cada caso existe", () => {
    for (const c of [...Object.values(ACTIONS), ...Object.values(ROTAS)]) {
      if (c.tipo === "SO_ADM") continue;
      expect(readFileSync(join(process.cwd(), c.arquivo), "utf8"), c.teste).toContain(c.teste);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Ações só do ADM
// ---------------------------------------------------------------------------------------------

const soDoAdm = Object.entries({ ...ACTIONS, ...ROTAS }).flatMap(([nome, c]) =>
  c.tipo === "SO_ADM" ? c.chamadas.map((chamar, i) => ({ nome: `${nome} [${i}]`, chamar })) : [],
);

const linhasDeAuditoria = async () =>
  (await owner`SELECT count(*)::int AS n FROM audit_log`)[0]?.n as number;

describe.each([
  ["TECNICO", technicianCtx],
  ["CLIENTE A (com IDs do B)", () => clientCtx("A")],
])("%s não executa ação do ADM (MOD-04; SEG-20)", (_perfil, ctx) => {
  it.each(soDoAdm)("$nome", async ({ chamar }) => {
    const antes = await linhasDeAuditoria();
    const erro = await chamar(ctx()).then(
      () => null,
      (e: unknown) => e,
    );
    expect(erro, "a ação deveria ter sido recusada").not.toBeNull();
    expect((erro as { codigo?: string }).codigo).toBe("SEM_PERMISSAO");
    expect(await linhasDeAuditoria()).toBe(antes);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Leitura de outro cliente
// ---------------------------------------------------------------------------------------------

describe("o portal do cliente (TL-300 a TL-306) é só do CLIENTE: ADM e técnico recebem null", () => {
  it.each([
    ["ADM", () => admCtx()],
    ["TECNICO", technicianCtx],
  ])("%s", async (_p, ctx) => {
    const f = { localId: null, de: null, ate: null, estado: null, pagina: 1, porPagina: 5 };
    expect(await cabecalhoDoPortal(ctx(), d)).toBeNull();
    expect(await pmocsDoPortal(ctx(), { localId: null }, d)).toBeNull();
    expect(await relatoriosDoPortal(ctx(), f, d)).toBeNull();
    expect(
      await visitasDoPortal(ctx(), { aba: "PROXIMAS", localId: null, pagina: 1, porPagina: 5 }, d),
    ).toBeNull();
    expect(await equipamentosDoPortal(ctx(), { localId: null, tipoId: null }, d)).toBeNull();
  });
});

describe("CLIENTE A pedindo dado do B recebe null, que a tela devolve como 404 (RN-162)", () => {
  const a = () => clientCtx("A");
  it.each([
    ["cliente", () => obterCliente(a(), S.clientBId, d)],
    ["local", () => obterLocal(a(), S.siteBId, d)],
    ["contratos do local", () => listarContratosDoLocal(a(), S.siteBId, d)],
    ["contrato", () => obterContrato(a(), S.contractBId, d)],
    ["equipamentos do local", () => listarEquipamentosDoLocal(a(), S.siteBId, {}, d)],
    ["equipamento", () => obterEquipamento(a(), S.equipmentBId, d)],
    ["PMOC", () => obterPmoc(a(), S.pmocBId, d)],
    ["visita", () => obterVisita(a(), S.visitBId, d)],
    ["lançamento da visita (TL-132)", () => obterLancamento(a(), S.visitBId, d)],
    ["PMOC no portal (TL-303)", () => pmocDoPortal(a(), S.pmocBId, d)],
    ["relatório no portal (TL-305)", () => relatorioDoPortal(a(), S.visitBId, d)],
  ])("%s", async (_o, ler) => {
    expect(await ler()).toBeNull();
  });

  it("a agenda (TL-130) é só do ADM", async () => {
    const erro = await listarAgenda(a(), {}, d).then(
      () => null,
      (e: unknown) => e,
    );
    expect((erro as { codigo?: string } | null)?.codigo).toBe("SEM_PERMISSAO");
  });

  it("a lista de clientes é só do ADM", async () => {
    const erro = await listarClientes(a(), {}, d).then(
      () => null,
      (e: unknown) => e,
    );
    expect((erro as { codigo?: string } | null)?.codigo).toBe("SEM_PERMISSAO");
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Valor e reajuste do contrato (DEC-43): só o ADM
// ---------------------------------------------------------------------------------------------

describe("RN-196 / CA-07.7: valor, índice e % do contrato nunca saem para CLIENTE nem TECNICO", () => {
  // O seed grava R$ 98.765,43 com "Percentual fixo" de 4,32 % nos dois contratos.
  const vazou = (r: unknown) =>
    /98765|PERCENTUAL_FIXO|4\.32|financeiro"\s*:\s*\{/.test(JSON.stringify(r));

  it("o ADM recebe os três campos (controle do teste)", async () => {
    const c = await obterContrato(admCtx(), S.contractAId, d);
    expect(c?.financeiro).toEqual({
      valor: "98765.43",
      indice: "PERCENTUAL_FIXO",
      percentual: "4.32",
    });
    expect(vazou(c)).toBe(true);
  });

  it("CLIENTE dono do contrato o lê sem valor, índice e %", async () => {
    const c = await obterContrato(clientCtx("A"), S.contractAId, d);
    expect(c).not.toBeNull();
    expect(c?.financeiro).toBeNull();
    expect(vazou(c)).toBe(false);
    expect(vazou(await listarContratosDoLocal(clientCtx("A"), S.siteAId, d))).toBe(false);
  });

  it("portal do cliente (TL-300 a TL-306) sem valor, índice e %", async () => {
    const a = clientCtx("A");
    const f = { localId: null, de: null, ate: null, estado: null, pagina: 1, porPagina: 50 };
    const respostas = [
      await cabecalhoDoPortal(a, d),
      await pmocsDoPortal(a, { localId: null }, d),
      await pmocDoPortal(a, S.pmocAId, d),
      await relatoriosDoPortal(a, f, d),
      await visitasDoPortal(a, { aba: "PROXIMAS", localId: null, pagina: 1, porPagina: 50 }, d),
      await visitasDoPortal(a, { aba: "REALIZADAS", localId: null, pagina: 1, porPagina: 50 }, d),
      await equipamentosDoPortal(a, { localId: null, tipoId: null }, d),
    ];
    for (const r of respostas) expect(vazou(r)).toBe(false);
  });

  it("TECNICO não lê o contrato, e a visita dele não traz valor, índice nem %", async () => {
    expect(await obterContrato(technicianCtx(), S.contractAId, d)).toBeNull();
    expect(vazou(await obterVisita(technicianCtx(), S.visitAId, d))).toBe(false);
  });

  it("fora do repo de clientes, nenhuma consulta do código cita as colunas (03 RN-196)", () => {
    const raiz = join(process.cwd(), "src");
    const arquivos = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? arquivos(p) : /\.tsx?$/.test(n) ? [p] : [];
      });
    const citam = arquivos(raiz)
      .filter((p) =>
        // Nome da coluna inteiro: o do enum (`contract_adjustment_index`) não conta.
        /\b(total_value|adjustment_index|adjustment_percent)\b/.test(readFileSync(p, "utf8")),
      )
      .map((p) => relative(raiz, p).split(sep).join("/"));
    expect(citam).toEqual(["modules/clientes/repo.ts"]);
  });
});
