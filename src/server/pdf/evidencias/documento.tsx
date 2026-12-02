/**
 * Página de evidências da assinatura eletrônica simples do cliente (RN-125; RNF-08; ADR-08; 06 INT-12).
 * Vai no fim do PDF aceito, por update incremental (`anexar.ts`). Mostra o documento, o assinante, a
 * data e hora com o fuso, o IP, o user-agent [A VALIDAR], o resumo SHA-256 do documento aceito (com a
 * frase da INT-12) e o texto do aceite exibido, com a versão. Fontes padrão do PDF; só desenha.
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { APP_NAME } from "@/lib/brand";

export interface EvidenciasDaAssinatura {
  /** Ex.: "PMOC", "Relatório da visita". */
  tipoDoDocumento: string;
  /** Linhas que identificam o documento (local, versão, data da visita…). */
  identificacao: { rotulo: string; valor: string }[];
  /** Código de verificação já no formato impresso (RN-187). */
  codigoVerificacao: string;
  assinante: { nome: string; email: string };
  assinadoEm: Date;
  fuso: string;
  ip: string;
  userAgent: string | null;
  /** `document_sha256` = `pdf_sha256` da versão (hash do documento aceito, INT-12 a). */
  sha256Aceito: string;
  aceite: { texto: string; versao: string };
}

const PRETO = "#000000";
const CINZA = "#555555";

/** Data e hora com segundos e o deslocamento do fuso (RN-125: "data/hora com fuso"). */
export function dataHoraComFuso(d: Date, fuso: string): string {
  const f = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: fuso,
    timeZoneName: "shortOffset",
  });
  return `${f.format(d).replace(",", "")} (${fuso})`;
}

const s = StyleSheet.create({
  pagina: {
    paddingTop: 36,
    paddingBottom: 64,
    paddingHorizontal: 36,
    fontFamily: "Helvetica",
    fontSize: 9,
    lineHeight: 1.35,
    color: PRETO,
  },
  titulo: { fontSize: 14, fontFamily: "Helvetica-Bold", marginBottom: 4 },
  subtitulo: { color: CINZA, marginBottom: 14 },
  secao: { marginBottom: 12 },
  tituloSecao: { fontFamily: "Helvetica-Bold", fontSize: 10, marginBottom: 4 },
  negrito: { fontFamily: "Helvetica-Bold" },
  linha: { flexDirection: "row", marginBottom: 2 },
  rotulo: { width: 130, fontFamily: "Helvetica-Bold" },
  valor: { flex: 1 },
  hash: { fontFamily: "Courier", fontSize: 8.5 },
  aceite: {
    borderWidth: 0.5,
    borderColor: PRETO,
    borderStyle: "solid",
    padding: 8,
  },
  cinza: { color: CINZA },
  rodape: {
    position: "absolute",
    bottom: 18,
    left: 36,
    right: 36,
    fontSize: 7,
    borderTopWidth: 0.5,
    borderTopColor: PRETO,
    borderTopStyle: "solid",
    paddingTop: 4,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  rodapeDireita: { width: 70, textAlign: "right", fontFamily: "Helvetica-Bold" },
});

const Linha = ({ rotulo, valor, hash }: { rotulo: string; valor: string; hash?: boolean }) => (
  <View style={s.linha}>
    <Text style={s.rotulo}>{rotulo}</Text>
    <Text style={hash ? [s.valor, s.hash] : s.valor}>{valor}</Text>
  </View>
);

export function PaginaDeEvidencias({ e }: { e: EvidenciasDaAssinatura }) {
  return (
    <Document
      title="Evidências da assinatura"
      creator={APP_NAME}
      producer={APP_NAME}
      creationDate={e.assinadoEm}
      modificationDate={e.assinadoEm}
    >
      <Page size="A4" style={s.pagina}>
        <Text style={s.titulo}>Evidências da assinatura eletrônica</Text>
        <Text style={s.subtitulo}>
          Assinatura eletrônica simples feita no portal do cliente, com usuário autenticado.
        </Text>

        <View style={s.secao}>
          <Text style={s.tituloSecao}>Documento</Text>
          <Linha rotulo="Tipo" valor={e.tipoDoDocumento} />
          {e.identificacao.map((l) => (
            <Linha key={l.rotulo} rotulo={l.rotulo} valor={l.valor} />
          ))}
          <Linha rotulo="Código de verificação" valor={e.codigoVerificacao} />
        </View>

        <View style={s.secao}>
          <Text style={s.tituloSecao}>Assinante</Text>
          <Linha rotulo="Nome" valor={e.assinante.nome} />
          <Linha rotulo="E-mail" valor={e.assinante.email} />
          <Linha rotulo="Data e hora" valor={dataHoraComFuso(e.assinadoEm, e.fuso)} />
          <Linha rotulo="Endereço IP" valor={e.ip} />
          {e.userAgent && <Linha rotulo="Navegador (user-agent)" valor={e.userAgent} />}
        </View>

        <View style={s.secao}>
          <Text style={s.tituloSecao}>Integridade</Text>
          <Text style={s.cinza}>Este é o resumo SHA-256 do documento aceito:</Text>
          <Text style={s.hash}>{e.sha256Aceito}</Text>
          <Text style={[s.cinza, { marginTop: 4 }]}>
            O documento aceito são as páginas anteriores a esta, sem alteração. Esta página foi
            acrescentada depois, sem modificar o documento aceito.
          </Text>
        </View>

        <View style={s.secao} wrap={false}>
          <Text style={s.tituloSecao}>Texto do aceite exibido (versão {e.aceite.versao})</Text>
          <View style={s.aceite}>
            <Text>{e.aceite.texto}</Text>
          </View>
        </View>

        <View style={s.rodape} fixed>
          <Text>
            Evidências registradas em {dataHoraComFuso(e.assinadoEm, e.fuso)}. Página acrescentada
            ao documento assinado.
          </Text>
          <Text style={s.rodapeDireita}>{APP_NAME}</Text>
        </View>
      </Page>
    </Document>
  );
}
