"use client";
import { AlertTriangle, Download, FileDown, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { avisar } from "@/components/ui/toaster";
import { dataBr } from "@/lib/agenda";
import { chamarAcao } from "@/lib/chamar-acao";
import { ROTULO_TIPO_DE_PEDIDO } from "@/lib/titular";
import { exportarDadosAction, registrarPedidoAction, responderPedidoAction } from "./actions";

export interface PedidoNaTela {
  id: string;
  rowVersion: number;
  nome: string;
  email: string;
  usuarioId: string | null;
  usuarioNome: string | null;
  tipo: string;
  recebidoEm: string;
  prazo: string;
  situacao: "ABERTO" | "CONCLUIDO" | "RECUSADO";
  respondidoEm: string | null;
  resposta: string | null;
  destaque: boolean;
}

interface UsuarioParaSelecao {
  id: string;
  nome: string;
  email: string;
  situacao: "ATIVO" | "INATIVO";
}

/** TL-140: tabela com as ações por linha (Exportar dados; Concluir / Recusar). */
export function PedidosDeTitular({
  linhas,
  vazio,
  rodape,
}: {
  linhas: PedidoNaTela[];
  vazio: ReactNode;
  rodape: ReactNode;
}) {
  const [exportar, setExportar] = useState<PedidoNaTela | null>(null);
  const [responder, setResponder] = useState<{
    p: PedidoNaTela;
    desfecho: "CONCLUIDO" | "RECUSADO";
  } | null>(null);

  return (
    <>
      <DataTable
        rotulo="Pedidos de titular"
        linhas={linhas}
        chave={(p) => p.id}
        colunas={[
          {
            titulo: "Titular",
            celula: (p) => (
              <span className="flex flex-col">
                <span>{p.nome}</span>
                <span className="text-small text-text-muted">{p.email}</span>
              </span>
            ),
          },
          { titulo: "Tipo", celula: (p) => ROTULO_TIPO_DE_PEDIDO[p.tipo] ?? p.tipo },
          {
            titulo: "Usuário do sistema",
            celula: (p) => p.usuarioNome ?? "—",
            ocultarNoCelular: true,
          },
          { titulo: "Recebido em", celula: (p) => dataBr(p.recebidoEm), numerico: true },
          {
            titulo: "Prazo",
            numerico: true,
            celula: (p) =>
              p.destaque ? (
                <span className="inline-flex items-center gap-1 font-semibold text-warning-text">
                  <AlertTriangle size={16} aria-hidden="true" />
                  {dataBr(p.prazo)}
                  <span className="sr-only"> (prazo próximo)</span>
                </span>
              ) : (
                dataBr(p.prazo)
              ),
          },
          {
            titulo: "Resposta",
            ocultarNoCelular: true,
            celula: (p) =>
              p.respondidoEm ? (
                <span className="flex flex-col">
                  <span>{dataBr(p.respondidoEm)}</span>
                  <span className="text-small text-text-muted">{p.resposta}</span>
                </span>
              ) : (
                "—"
              ),
          },
        ]}
        estado={{
          titulo: "Estado",
          celula: (p) => <StatusBadge tipo="pedidoTitular" valor={p.situacao} />,
        }}
        acao={{
          titulo: "Ações",
          celula: (p) => (
            <span className="flex flex-wrap gap-2">
              {p.usuarioId && (
                <Button
                  size="sm"
                  icon={<FileDown size={16} aria-hidden="true" />}
                  onClick={() => setExportar(p)}
                >
                  Exportar dados do usuário
                </Button>
              )}
              {p.situacao === "ABERTO" && (
                <>
                  <Button size="sm" onClick={() => setResponder({ p, desfecho: "CONCLUIDO" })}>
                    Concluir
                  </Button>
                  <Button size="sm" onClick={() => setResponder({ p, desfecho: "RECUSADO" })}>
                    Recusar
                  </Button>
                </>
              )}
            </span>
          ),
        }}
        vazio={vazio}
        rodape={rodape}
      />
      {exportar && <ExportarDados pedido={exportar} aoFechar={() => setExportar(null)} />}
      {responder && (
        <ResponderPedido
          pedido={responder.p}
          desfecho={responder.desfecho}
          aoFechar={() => setResponder(null)}
        />
      )}
    </>
  );
}

/** TL-140 "Registrar pedido" (botão do cabeçalho e do estado vazio) + diálogo. */
export function RegistrarPedido({
  usuarios,
  hoje,
}: {
  usuarios: UsuarioParaSelecao[];
  hoje: string;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function registrar(form: HTMLFormElement) {
    const d = new FormData(form);
    const v = (k: string) => String(d.get(k) ?? "");
    setEnviando(true);
    setErro(null);
    const r = await chamarAcao(
      registrarPedidoAction({
        nome: v("nome"),
        email: v("email"),
        usuarioId: v("usuarioId") || null,
        tipo: v("tipo"),
        recebidoEm: v("recebidoEm"),
      }),
    );
    setEnviando(false);
    if (r.tipo !== "ok") {
      setErros(r.tipo === "erro" ? (r.campos ?? {}) : {});
      setErro(r.tipo === "erro" ? r.mensagem : "Recarregue a página.");
      return;
    }
    avisar.sucesso("Pedido registrado.");
    setAberto(false);
    setErros({});
    router.refresh();
  }

  return (
    <>
      <Button
        variant="primary"
        icon={<Plus size={20} aria-hidden="true" />}
        onClick={() => setAberto(true)}
      >
        Registrar pedido
      </Button>
      {aberto && (
        <Dialog
          aberto
          aoFechar={() => setAberto(false)}
          titulo="Registrar pedido"
          travado={enviando}
          onSubmit={(ev) => void registrar(ev.currentTarget)}
          rodape={
            <>
              <Button variant="secondary" disabled={enviando} onClick={() => setAberto(false)}>
                Cancelar
              </Button>
              <Button type="submit" variant="primary" loading={enviando}>
                {enviando ? "Registrando…" : "Registrar pedido"}
              </Button>
            </>
          }
        >
          {erro && <Alert tom="danger">{erro}</Alert>}
          <Field id="pedido-nome" label="Nome do titular" erro={erros.nome}>
            <Input name="nome" required maxLength={200} />
          </Field>
          <Field id="pedido-email" label="E-mail" erro={erros.email}>
            <Input name="email" type="email" required maxLength={254} />
          </Field>
          <Field id="pedido-usuario" label="Usuário do sistema" opcional erro={erros.usuarioId}>
            <Select name="usuarioId" defaultValue="">
              <option value="">Não é usuário do sistema</option>
              {usuarios.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nome} ({u.email}){u.situacao === "INATIVO" ? " – inativo" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="pedido-tipo" label="Tipo" erro={erros.tipo}>
            <Select name="tipo" required defaultValue="">
              <option value="" disabled>
                Selecione
              </option>
              {Object.entries(ROTULO_TIPO_DE_PEDIDO).map(([valor, rotulo]) => (
                <option key={valor} value={valor}>
                  {rotulo}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="pedido-recebido"
            label="Recebido em"
            dica="O prazo de resposta é calculado a partir desta data."
            erro={erros.recebidoEm}
          >
            <Input name="recebidoEm" type="date" required max={hoje} defaultValue={hoje} />
          </Field>
        </Dialog>
      )}
    </>
  );
}

/** TL-140 "Concluir" / "Recusar": resposta obrigatória (`response_summary`). */
function ResponderPedido({
  pedido,
  desfecho,
  aoFechar,
}: {
  pedido: PedidoNaTela;
  desfecho: "CONCLUIDO" | "RECUSADO";
  aoFechar: () => void;
}) {
  const router = useRouter();
  const [resposta, setResposta] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [erroCampo, setErroCampo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const concluir = desfecho === "CONCLUIDO";

  async function confirmar() {
    if (!resposta.trim()) {
      setErroCampo("Descreva o que foi respondido ou feito.");
      return;
    }
    setEnviando(true);
    setErro(null);
    const r = await chamarAcao(
      responderPedidoAction({ id: pedido.id, rowVersion: pedido.rowVersion, desfecho, resposta }),
    );
    setEnviando(false);
    if (r.tipo === "conflito") {
      setErro("Este pedido foi alterado por outra pessoa. Recarregue a página."); // UF-07
      return;
    }
    if (r.tipo === "erro") {
      setErroCampo(r.campos?.resposta ?? null);
      setErro(r.mensagem);
      return;
    }
    avisar.sucesso(concluir ? "Pedido concluído." : "Pedido recusado.");
    aoFechar();
    router.refresh();
  }

  return (
    <Dialog
      aberto
      aoFechar={aoFechar}
      titulo={concluir ? "Concluir pedido" : "Recusar pedido"}
      travado={enviando}
      onSubmit={() => void confirmar()}
      rodape={
        <>
          <Button variant="secondary" disabled={enviando} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" loading={enviando}>
            {enviando ? "Gravando…" : concluir ? "Concluir" : "Recusar"}
          </Button>
        </>
      }
    >
      {erro && <Alert tom="danger">{erro}</Alert>}
      <p className="text-body text-text">
        {pedido.nome} · {ROTULO_TIPO_DE_PEDIDO[pedido.tipo] ?? pedido.tipo}
      </p>
      <Field id="pedido-resposta" label="Resposta" erro={erroCampo}>
        <Textarea
          value={resposta}
          onChange={(e) => setResposta(e.target.value)}
          rows={4}
          maxLength={2000}
        />
      </Field>
    </Dialog>
  );
}

/** Baixa um arquivo gerado na memória (o arquivo não fica guardado no sistema). */
function baixar(conteudo: BlobPart, tipo: string, nome: string) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** TL-140 "Exportar dados do usuário" (LG-20; SEG-12): pede a senha e oferece JSON e PDF. */
function ExportarDados({ pedido, aoFechar }: { pedido: PedidoNaTela; aoFechar: () => void }) {
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [erroSenha, setErroSenha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [arquivos, setArquivos] = useState<{
    nomeBase: string;
    json: string;
    pdfBase64: string;
  } | null>(null);

  async function confirmar() {
    setEnviando(true);
    setErro(null);
    setErroSenha(null);
    const r = await chamarAcao(exportarDadosAction({ pedidoId: pedido.id, senha }));
    setEnviando(false);
    setSenha("");
    if (r.tipo !== "ok") {
      if (r.tipo === "erro" && r.campos?.senha) setErroSenha(r.campos.senha);
      else setErro(r.tipo === "erro" ? r.mensagem : "Recarregue a página.");
      return;
    }
    setArquivos(r.dados);
  }

  const pdf = () => Uint8Array.from(atob(arquivos?.pdfBase64 ?? ""), (c) => c.charCodeAt(0));

  return (
    <Dialog
      aberto
      aoFechar={aoFechar}
      titulo="Exportar dados do usuário"
      travado={enviando}
      onSubmit={arquivos ? undefined : () => void confirmar()}
      rodape={
        arquivos ? (
          <Button variant="secondary" onClick={aoFechar}>
            Fechar
          </Button>
        ) : (
          <>
            <Button variant="secondary" disabled={enviando} onClick={aoFechar}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={enviando}>
              {enviando ? "Gerando…" : "Exportar"}
            </Button>
          </>
        )
      }
    >
      {erro && <Alert tom="danger">{erro}</Alert>}
      <p className="text-body text-text">
        Dados de {pedido.usuarioNome ?? pedido.nome}. A exportação fica registrada.
      </p>
      {arquivos ? (
        <div className="flex flex-wrap gap-3">
          <Button
            icon={<Download size={18} aria-hidden="true" />}
            onClick={() => baixar(arquivos.json, "application/json", `${arquivos.nomeBase}.json`)}
          >
            Baixar JSON
          </Button>
          <Button
            icon={<Download size={18} aria-hidden="true" />}
            onClick={() => baixar(pdf(), "application/pdf", `${arquivos.nomeBase}.pdf`)}
          >
            Baixar PDF
          </Button>
        </div>
      ) : (
        <Field id="exportar-senha" label="Confirme sua senha" erro={erroSenha}>
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
          />
        </Field>
      )}
    </Dialog>
  );
}
