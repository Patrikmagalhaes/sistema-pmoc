/**
 * Exportação dos dados do titular em PDF simples (06 LG-20; TL-140). Mesmo conteúdo do JSON, em
 * seções de rótulo e valor; fontes padrão do PDF; só desenha.
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { APP_NAME } from "@/lib/brand";

export type Registro = Record<string, unknown>;

export interface SecaoDoTitular {
  titulo: string;
  /** Texto quando não há registros. */
  vazio: string;
  registros: Registro[];
}

export interface PdfDoTitular {
  geradoEm: Date;
  titular: string;
  pedido: string;
  secoes: SecaoDoTitular[];
}

/** Rótulos das chaves dos registros (UI); chave sem rótulo aparece como está. */
const ROTULOS: Record<string, string> = {
  nome: "Nome",
  email: "E-mail",
  telefone: "Telefone",
  perfil: "Perfil",
  situacao: "Situação",
  cliente: "Cliente",
  criadoEm: "Criado em",
  inativadoEm: "Inativado em",
  segundoFatorAtivo: "Segundo fator ativo",
  criadaEm: "Criada em",
  ultimoUso: "Último uso",
  expiraEm: "Expira em",
  ip: "Endereço IP",
  navegador: "Navegador",
  tipo: "Tipo",
  em: "Data e hora",
  documento: "Documento",
  versaoId: "Versão do documento",
  assinadoEm: "Assinado em",
  fuso: "Fuso",
  hashDoDocumento: "SHA-256 do documento",
  versaoDoAceite: "Versão do aceite",
  id: "Identificador",
  dataAgendada: "Data agendada",
  iniciadaEm: "Iniciada em",
  iniciadaNoAparelhoEm: "Iniciada (hora do aparelho)",
  finalizadaEm: "Finalizada em",
  local: "Local",
  tabela: "Tabela",
  acao: "Ação",
  registros: "Registros",
  primeira: "Primeira",
  ultima: "Última",
};

const valorImpresso = (v: unknown): string => {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (v instanceof Date) return v.toISOString();
  return String(v);
};

const s = StyleSheet.create({
  pagina: {
    paddingTop: 36,
    paddingBottom: 54,
    paddingHorizontal: 36,
    fontFamily: "Helvetica",
    fontSize: 8.5,
    lineHeight: 1.3,
  },
  titulo: { fontSize: 14, fontFamily: "Helvetica-Bold", marginBottom: 4 },
  subtitulo: { color: "#555555", marginBottom: 12 },
  secao: { marginBottom: 10 },
  tituloSecao: { fontFamily: "Helvetica-Bold", fontSize: 10, marginBottom: 4 },
  registro: {
    borderBottomWidth: 0.5,
    borderBottomColor: "#999999",
    borderBottomStyle: "solid",
    paddingVertical: 3,
  },
  linha: { flexDirection: "row" },
  rotulo: { width: 140, fontFamily: "Helvetica-Bold" },
  valor: { flex: 1 },
  rodape: {
    position: "absolute",
    bottom: 18,
    left: 36,
    right: 36,
    fontSize: 7,
    flexDirection: "row",
    justifyContent: "space-between",
  },
});

export function DocumentoDoTitular({ d }: { d: PdfDoTitular }) {
  return (
    <Document
      title="Dados do titular"
      creator={APP_NAME}
      producer={APP_NAME}
      creationDate={d.geradoEm}
    >
      <Page size="A4" style={s.pagina}>
        <Text style={s.titulo}>Dados pessoais do titular</Text>
        <Text style={s.subtitulo}>
          {d.titular} · {d.pedido} · gerado em {d.geradoEm.toISOString()}
        </Text>
        {d.secoes.map((secao) => (
          <View key={secao.titulo} style={s.secao}>
            <Text style={s.tituloSecao}>{secao.titulo}</Text>
            {secao.registros.length === 0 ? (
              <Text>{secao.vazio}</Text>
            ) : (
              secao.registros.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: registros sem chave própria, lista fixa
                <View key={i} style={s.registro} wrap={false}>
                  {Object.entries(r).map(([k, v]) => (
                    <View key={k} style={s.linha}>
                      <Text style={s.rotulo}>{ROTULOS[k] ?? k}</Text>
                      <Text style={s.valor}>{valorImpresso(v)}</Text>
                    </View>
                  ))}
                </View>
              ))
            )}
          </View>
        ))}
        <View style={s.rodape} fixed>
          <Text>Exportação de dados do titular (LGPD, art. 18). Documento de uso restrito.</Text>
          <Text>{APP_NAME}</Text>
        </View>
      </Page>
    </Document>
  );
}
