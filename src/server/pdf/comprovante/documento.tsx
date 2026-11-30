/**
 * PDF do comprovante de visita (RN-189; 05 §6.9; AF-10): o conteúdo que o responsável viu no
 * aparelho, o termo exibido, o nome digitado, a imagem da assinatura, as horas (aparelho e servidor)
 * e o SHA-256 do conteúdo. Só desenha: todo dado vem de `visit_receipt`. Fontes padrão do PDF;
 * rodapé de RN-132 (data de geração, nome do sistema, "Página n de total").
 */
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { APP_NAME } from "@/lib/brand";
import type { ConteudoDoComprovante } from "@/lib/comprovante";
import { formatarDataHora } from "@/lib/formato";

export interface EntradaPdfComprovante {
  conteudo: ConteudoDoComprovante;
  termo: string;
  responsavel: string;
  /** PNG da assinatura desenhada. */
  assinatura: Buffer;
  /** `device_signed_at`. */
  assinadoEm: Date;
  /** `created_at` (hora do servidor ao receber = data de geração do PDF). */
  recebidoEm: Date;
  sha256: string;
}

const PRETO = "#000000";
const CINZA = "#555555";
const A4_ALTURA = 841.89;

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
  titulo: { fontSize: 14, fontFamily: "Helvetica-Bold", marginBottom: 12 },
  secao: { marginBottom: 10 },
  negrito: { fontFamily: "Helvetica-Bold" },
  linha: { flexDirection: "row", marginBottom: 2 },
  equipamento: { marginTop: 6, fontFamily: "Helvetica-Bold" },
  atividade: { flexDirection: "row", marginLeft: 10, marginTop: 1 },
  resultado: { width: 34, fontFamily: "Helvetica-Bold" },
  termo: { marginTop: 8, marginBottom: 10 },
  assinatura: { width: 220, height: 90, objectFit: "contain", marginTop: 4 },
  traco: { width: 240, borderTopWidth: 0.5, borderTopColor: PRETO, borderTopStyle: "solid" },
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
  rodapeMeio: { flex: 1, paddingLeft: 70, textAlign: "center" },
  rodapeDireita: { width: 70, textAlign: "right", fontFamily: "Helvetica-Bold" },
  // Por `top`, como no PMOC: com `bottom`, o react-pdf 4.9 posiciona texto com `render` fora da página.
  paginacao: { position: "absolute", top: A4_ALTURA - 41, left: 36, width: 70, fontSize: 7 },
});

const Campo = ({ rotulo, valor }: { rotulo: string; valor: string }) => (
  <View style={s.linha}>
    <Text style={s.negrito}>{rotulo}: </Text>
    <Text>{valor}</Text>
  </View>
);

export function DocumentoComprovante({ e }: { e: EntradaPdfComprovante }) {
  const c = e.conteudo;
  return (
    <Document
      title="Comprovante de visita"
      creator={APP_NAME}
      producer={APP_NAME}
      creationDate={e.recebidoEm}
      modificationDate={e.recebidoEm}
    >
      <Page size="A4" style={s.pagina}>
        <Text style={s.titulo}>Comprovante de visita</Text>

        <View style={s.secao}>
          <Campo rotulo="Local" valor={`${c.local.nome} (${c.local.codigo})`} />
          <Campo rotulo="Endereço" valor={c.local.endereco} />
          <Campo rotulo="Técnico" valor={c.tecnico} />
          <Campo rotulo="Início" valor={formatarDataHora(new Date(c.inicio))} />
          <Campo rotulo="Fim" valor={formatarDataHora(new Date(c.fim))} />
          <Campo rotulo="Fotos" valor={String(c.fotos)} />
        </View>

        <View style={s.secao}>
          <Text style={s.negrito}>Equipamentos atendidos</Text>
          {c.equipamentos.map((eq) => (
            <View key={eq.tag} wrap={false}>
              <Text style={s.equipamento}>
                {eq.tag} · {eq.tipo} · {eq.ambiente}
              </Text>
              {eq.atividades.map((a, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lista do retrato, nunca reordenada
                <View key={`${eq.tag}-${i}`} style={s.atividade}>
                  <Text style={s.resultado}>{a.resultado}</Text>
                  <Text>
                    {a.titulo}
                    {a.requerCorretiva ? " (requer corretiva)" : ""}
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>

        <Text style={s.termo}>{e.termo}</Text>

        <View wrap={false}>
          <Image style={s.assinatura} src={{ data: e.assinatura, format: "png" }} />
          <View style={s.traco} />
          <Text>{e.responsavel}</Text>
          <Text style={s.cinza}>
            Assinado em {formatarDataHora(e.assinadoEm)} (hora do aparelho)
          </Text>
        </View>

        <View style={s.rodape} fixed>
          <View style={s.rodapeMeio}>
            <Text>
              Comprovante gerado digitalmente em {formatarDataHora(e.recebidoEm)} (recebido pelo
              sistema)
            </Text>
            <Text>SHA-256 do conteúdo: {e.sha256}</Text>
          </View>
          <Text style={s.rodapeDireita}>{APP_NAME}</Text>
        </View>
        <Text
          style={s.paginacao}
          fixed
          render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`}
        />
      </Page>
    </Document>
  );
}
