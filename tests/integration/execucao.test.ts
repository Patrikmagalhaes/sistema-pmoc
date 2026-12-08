/**
 * Etapa 6 – migração 0020 (03 §2.7; RN-084, RN-086, RN-149; 02 §11.2 CF-08 e CF-09; AF-16): regras
 * de `occurrence_record` garantidas no banco. Os registros são gravados direto pelo dono: o serviço
 * que os grava (sincronização) tem os próprios testes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AmbienteDeEmissao, prepararEmissao } from "./fixture-emissao";
import { failureText } from "./helpers";

const AGORA = new Date("2026-11-18T15:00:00Z");

let amb: AmbienteDeEmissao;
let tecnico: string;
/** Ocorrências do mês 1: verificação, medição (V) e verificação com foto. */
let oc: { verificacao: string; medicao: string; foto: string };
let visitaId: string;

beforeAll(async () => {
  amb = await prepararEmissao("pmoc_execucao", AGORA);
  const tipo = await amb.novoTipo("EXE", [
    "MM",
    { periodicidade: "MM", natureza: "MEDICAO", unidade: "V" },
    { periodicidade: "MM", exigeFoto: true },
  ]);
  const cen = await amb.cenario([tipo]);
  await amb.emitir(cen.pmocId);
  tecnico = await amb.usuario("TECNICO");

  const linhas = await amb.owner`SELECT o.id, pa.nature, pa.requires_photo
    FROM occurrence o JOIN pmoc_activity pa ON pa.id = o.pmoc_activity_id
    WHERE o.pmoc_id = ${cen.pmocId} AND o.month_index = 1 ORDER BY pa.display_order`;
  oc = {
    verificacao: linhas.find((l) => l.nature === "VERIFICACAO" && !l.requires_photo)?.id,
    medicao: linhas.find((l) => l.nature === "MEDICAO")?.id,
    foto: linhas.find((l) => l.requires_photo)?.id,
  };
  const [v] = await amb.owner`SELECT id FROM visit
    WHERE pmoc_id = ${cen.pmocId} AND reference_month_index = 1`;
  visitaId = v?.id;
  await amb.comoSistema(async (tx) => {
    await tx`UPDATE visit SET status = 'AGENDADA', scheduled_date = '2026-11-20',
      technician_user_id = ${tecnico} WHERE id = ${visitaId}`;
    await tx`UPDATE visit SET status = 'EM_ANDAMENTO', started_at = now(),
      started_by_user_id = ${tecnico} WHERE id = ${visitaId}`;
  });
}, 180_000);

afterAll(async () => {
  await amb.encerrar();
});

const gravar = (ocorrenciaId: string, campos: Record<string, unknown>) =>
  amb.comoSistema(
    (tx) =>
      tx`INSERT INTO occurrence_record ${tx({
        occurrence_id: ocorrenciaId,
        visit_id: visitaId,
        activity_nature: "VERIFICACAO",
        source: "APP_TECNICO",
        ...campos,
      })} RETURNING activity_nature, measurement_unit, row_version`,
  );

const estado = async (id: string) =>
  (await amb.owner`SELECT status FROM occurrence WHERE id = ${id}`)[0]?.status;

describe("0020: natureza e unidade vêm do plano (03 §2.7; DEC-30)", () => {
  it("a natureza enviada é trocada pela do plano e a unidade é copiada com o valor", async () => {
    const [r] = await gravar(oc.medicao, { result: "OK", measured_value: 220 });
    expect(r).toMatchObject({ activity_nature: "MEDICAO", measurement_unit: "V" });
    await amb.comoSistema(
      (tx) => tx`UPDATE occurrence_record SET measured_value = NULL, result = 'NOK',
        observation = 'sem acesso' WHERE occurrence_id = ${oc.medicao}`,
    );
    const [s] = await amb.owner`SELECT measurement_unit FROM occurrence_record
      WHERE occurrence_id = ${oc.medicao}`;
    expect(s?.measurement_unit).toBeNull();
  });

  it("natureza e ocorrência não mudam depois", async () => {
    const erro = await failureText(
      amb.comoSistema(
        (tx) => tx`UPDATE occurrence_record SET activity_nature = 'VERIFICACAO'
          WHERE occurrence_id = ${oc.medicao}`,
      ),
    );
    expect(erro).toMatch(/occurrence_record_immutable|imutáveis/);
  });
});

describe("0020: estado da ocorrência acompanha o registro finalizado (RN-084, RN-086)", () => {
  it("rascunho não muda o estado; finalizar leva a OK; correção do resultado leva a NOK", async () => {
    await gravar(oc.verificacao, { result: "OK" });
    expect(await estado(oc.verificacao)).toBe("PREVISTA");

    await amb.comoSistema(
      (
        tx,
      ) => tx`UPDATE occurrence_record SET finalized_at = now(), finalized_by_user_id = ${tecnico},
        executed_on = '2026-11-20', executed_by_user_id = ${tecnico}
        WHERE occurrence_id = ${oc.verificacao}`,
    );
    expect(await estado(oc.verificacao)).toBe("OK");

    await amb.comoSistema(
      (tx) => tx`UPDATE occurrence_record SET result = 'NOK', observation = 'corrigido'
        WHERE occurrence_id = ${oc.verificacao}`,
    );
    expect(await estado(oc.verificacao)).toBe("NOK");
  });

  it("registro finalizado não volta a rascunho (RN-087)", async () => {
    const erro = await failureText(
      amb.comoSistema(
        (tx) => tx`UPDATE occurrence_record SET finalized_at = NULL, finalized_by_user_id = NULL
          WHERE occurrence_id = ${oc.verificacao}`,
      ),
    );
    expect(erro).toMatch(/occurrence_record_finalized|rascunho/);
  });

  it("ocorrência não vira OK/NOK sem registro finalizado de mesmo resultado (RN-149)", async () => {
    const erro = await failureText(
      amb.comoSistema((tx) => tx`UPDATE occurrence SET status = 'OK' WHERE id = ${oc.foto}`),
    );
    expect(erro).toMatch(/occurrence_status_record|registro finalizado/);
  });
});

describe("0020: motivos novos e texto do comprovante", () => {
  it("sync_review_item aceita VISITA_CANCELADA e OCORRENCIA_JA_RESOLVIDA (CF-08, CF-09)", async () => {
    for (const motivo of ["VISITA_CANCELADA", "OCORRENCIA_JA_RESOLVIDA"]) {
      await amb.comoSistema(
        (tx) => tx`INSERT INTO sync_review_item (visit_id, user_id, idempotency_key, operation,
          payload, reason, applied)
          VALUES (${visitaId}, ${tecnico}, gen_random_uuid(), 'occurrence_record.upsert', '{}',
            ${motivo}, false)`,
      );
    }
    const erro = await failureText(
      amb.comoSistema(
        (tx) => tx`INSERT INTO sync_review_item (visit_id, user_id, idempotency_key, operation,
          payload, reason, applied)
          VALUES (${visitaId}, ${tecnico}, gen_random_uuid(), 'x', '{}', 'INVENTADO', false)`,
      ),
    );
    expect(erro).toMatch(/sync_review_item_reason_check/);
  });

  it("textos padrão: a versão vigente (2) é a definitiva, sem aviso de provisório (AF-16)", async () => {
    const textos = await amb.owner`SELECT DISTINCT ON (code) code, version, body FROM standard_text
      ORDER BY code, version DESC`;
    expect(textos.map((t) => [t.code, t.version])).toEqual([
      ["ACEITE_ASSINATURA", 2],
      ["RECOMENDACOES_PMOC", 2],
      ["TERMO_COMPROVANTE", 2],
    ]);
    for (const t of textos) expect(t.body).not.toMatch(/A VALIDAR/);
  });
});
