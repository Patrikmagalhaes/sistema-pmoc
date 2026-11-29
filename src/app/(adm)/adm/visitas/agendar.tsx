"use client";
import { CalendarCheck, CalendarClock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, FieldRow, Input, Select, Textarea } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { avisosDeAgenda, HORARIO, mesDeReferencia } from "@/lib/agenda";
import { chamarAcao } from "@/lib/chamar-acao";
import { useHidratado } from "@/lib/use-hidratado";
import { agendarVisitaAction } from "./actions";

const CONFLITO = "Esta visita foi alterada por outra pessoa. Recarregue a página.";

export interface VisitaParaAgendar {
  id: string;
  rowVersion: number;
  estado: "A_AGENDAR" | "AGENDADA";
  /** `reference_month` (`YYYY-MM-DD`). */
  referencia: string;
  data: string | null;
  horario: string | null;
  tecnicoId: string | null;
}

/**
 * Diálogo Agendar / Remarcar / Trocar técnico (04 TL-131; FL-10; doc 08 TL-131). Data e técnico
 * obrigatórios (RN-069, E-10.1), horário e motivo opcionais (RN-070). Data fora do mês de referência
 * mostra o aviso na hora e pede confirmação (RN-072, RN-116); data no passado só avisa (E-10.8).
 */
export function AgendarVisita({
  visita,
  tecnicos,
  hoje,
  variant = "primary",
  tamanho = "md",
}: {
  visita: VisitaParaAgendar;
  /** Só `TECNICO` `ATIVO` (RN-073). */
  tecnicos: { id: string; nome: string }[];
  /** Hoje em São Paulo (`YYYY-MM-DD`), para o aviso de data passada. */
  hoje: string;
  variant?: ButtonVariant;
  tamanho?: ButtonSize;
}) {
  const router = useRouter();
  const pronto = useHidratado();
  const id = useId();
  const agendar = visita.estado === "A_AGENDAR";
  const verbo = agendar ? "Agendar" : "Remarcar";
  const [aberto, setAberto] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [erros, setErros] = useState<Record<string, string | undefined>>({});
  const [data, setData] = useState(visita.data ?? "");
  const [horario, setHorario] = useState(visita.horario ?? "");
  const [tecnicoId, setTecnicoId] = useState(visita.tecnicoId ?? "");
  const [motivo, setMotivo] = useState("");
  // E-10.2: o técnico atual pode ter sido inativado; ele não aparece na lista (RN-073).
  const tecnicoAtualInativo = Boolean(
    visita.tecnicoId && !tecnicos.some((t) => t.id === visita.tecnicoId),
  );
  const avisos = data ? avisosDeAgenda(data, visita.referencia, hoje) : null;

  function abrir() {
    setData(visita.data ?? "");
    setHorario(visita.horario ?? "");
    setTecnicoId(tecnicoAtualInativo ? "" : (visita.tecnicoId ?? ""));
    setMotivo("");
    setErro(null);
    setErros({});
    setAberto(true);
  }

  async function enviar() {
    const e: Record<string, string> = {};
    if (!data) e.data = "Informe a data.";
    if (horario && !HORARIO.test(horario)) e.horario = "Horário inválido (use HH:MM).";
    if (!tecnicoId) e.tecnicoId = "Escolha o técnico.";
    setErros(e);
    if (Object.keys(e).length) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await chamarAcao(
        agendarVisitaAction({
          id: visita.id,
          rowVersion: visita.rowVersion,
          data,
          horario: horario || null,
          tecnicoId,
          motivo: motivo.trim() || null,
        }),
      );
      if (r.tipo === "conflito") return setErro(CONFLITO);
      if (r.tipo === "erro") {
        if (r.campos) setErros(r.campos);
        else setErro(r.mensagem);
        if (r.falha?.codigo === "TECNICO_INATIVO") router.refresh(); // E-10.2: a lista recarrega
        return;
      }
      setAberto(false);
      avisar.sucesso(
        r.dados.mudou ? (agendar ? "Visita agendada." : "Visita remarcada.") : "Nada foi alterado.",
      );
      router.refresh();
    } finally {
      setEnviando(false);
    }
  }

  return (
    <>
      <Button
        variant={variant}
        size={tamanho}
        disabled={!pronto}
        icon={
          agendar ? (
            <CalendarCheck size={20} aria-hidden="true" />
          ) : (
            <CalendarClock size={20} aria-hidden="true" />
          )
        }
        onClick={abrir}
      >
        {verbo}
      </Button>
      <Dialog
        aberto={aberto}
        aoFechar={() => setAberto(false)}
        travado={enviando}
        largura="md"
        titulo={agendar ? "Agendar visita" : "Remarcar ou trocar técnico"}
        onSubmit={enviar}
        rodape={
          <>
            <Button disabled={enviando} onClick={() => setAberto(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={enviando}>
              {enviando ? "Salvando…" : avisos?.foraDoMes ? `${verbo} mesmo assim` : verbo}
            </Button>
          </>
        }
      >
        {erro && <Alert tom="danger">{erro}</Alert>}
        <p className="text-small text-text-muted">
          Mês de referência: {mesDeReferencia(visita.referencia)}
        </p>
        <FieldRow>
          <Field id={`${id}-data`} label="Data" erro={erros.data}>
            <Input
              type="date"
              value={data}
              onChange={(ev) => setData(ev.target.value)}
              className="tabular-nums"
            />
          </Field>
          <Field id={`${id}-horario`} label="Horário" opcional erro={erros.horario}>
            <Input
              type="time"
              value={horario}
              onChange={(ev) => setHorario(ev.target.value)}
              className="tabular-nums"
            />
          </Field>
        </FieldRow>
        {avisos?.foraDoMes && <Alert tom="warning">{avisos.foraDoMes}</Alert>}
        {avisos?.noPassado && <Alert tom="warning">{avisos.noPassado}</Alert>}
        <Field
          id={`${id}-tecnico`}
          label="Técnico"
          erro={erros.tecnicoId}
          dica={
            tecnicoAtualInativo
              ? "O técnico atual não está mais ativo. Escolha outro."
              : tecnicos.length === 0
                ? "Nenhum técnico ativo. Cadastre um em Usuários."
                : undefined
          }
        >
          <Select value={tecnicoId} onChange={(ev) => setTecnicoId(ev.target.value)}>
            <option value="">Selecione</option>
            {tecnicos.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nome}
              </option>
            ))}
          </Select>
        </Field>
        <Field id={`${id}-motivo`} label="Motivo" opcional erro={erros.motivo}>
          <Textarea rows={2} value={motivo} onChange={(ev) => setMotivo(ev.target.value)} />
        </Field>
      </Dialog>
    </>
  );
}
