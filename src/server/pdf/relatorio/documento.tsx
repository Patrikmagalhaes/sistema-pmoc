/**
 * PDF do relatório da visita (RF-25.3, RF-25.4; RN-127, RN-132; layout [A VALIDAR]). Só desenha: todo
 * dado vem do retrato (`visit_report_version.data_snapshot`) e do texto final. Fontes padrão do PDF,
 * como o PMOC e o comprovante; rodapé de RN-132 com versão e código de verificação (RN-187). A prévia
 * (DFT-09) sai com a faixa "Prévia" e sem código.
 */
import { Document, Font, Image, Link, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { APP_NAME } from "@/lib/brand";
import { formatarData, formatarDataHora, formatarHora } from "@/lib/formato";
import { cnpj, codigoImpresso, enderecoEmLinha, telefone } from "@/modules/pmoc";
import type { DadosDoRelatorioV1 } from "@/modules/relatorios";

export interface ImagemDoPdf {
  dados: Buffer;
  formato: "png" | "jpg";
}

export interface EntradaPdfRelatorio {
  dados: DadosDoRelatorioV1;
  /** `final_text` (RF-25.1). */
  texto: string;
  /** `version_number`. */
  versao: number;
  /** `verification_code`; `null` na prévia. */
  codigoVerificacao: string | null;
  /** Link do rodapé para a TL-007; `null` na prévia. */
  urlVerificacao: string | null;
  /** Data de geração (rodapé e metadado). */
  geradoEm: Date;
  logo: ImagemDoPdf | null;
  /** Fotos da visita que o PDF consegue desenhar (JPEG e PNG), na ordem do retrato. */
  fotos: { arquivoId: string; imagem: ImagemDoPdf }[];
  previa: boolean;
}

/** Títulos do texto que saem em negrito (as seções que a montagem da IA usa, RF-24.2). */
export const TITULOS_DO_TEXTO = new Set([
  "Resumo da visita",
  "Situação por equipamento",
  "Necessidades de manutenção corretiva",
]);

// Sem hifenização automática (é de inglês).
Font.registerHyphenationCallback((palavra) => [palavra]);

const PRETO = "#000000";
const CINZA = "#555555";
const CINZA_CLARO = "#d9d9d9";
const A4_ALTURA = 841.89;

const borda = (lado: "Top" | "Bottom" | "Left" | "Right", largura = 0.5) => ({
  [`border${lado}Width`]: largura,
  [`border${lado}Color`]: PRETO,
  [`border${lado}Style`]: "solid" as const,
});

const s = StyleSheet.create({
  pagina: {
    paddingTop: 78,
    paddingBottom: 64,
    paddingHorizontal: 36,
    fontFamily: "Helvetica",
    fontSize: 9,
    lineHeight: 1.35,
    color: PRETO,
  },
  cabecalho: {
    position: "absolute",
    top: 20,
    left: 36,
    right: 36,
    flexDirection: "row",
    alignItems: "center",
    ...borda("Bottom", 0.75),
    paddingBottom: 6,
  },
  logo: { width: 90, height: 40, objectFit: "contain", marginRight: 10 },
  cabecalhoTexto: { flex: 1 },
  titulo: { fontSize: 14, fontFamily: "Helvetica-Bold", marginBottom: 8 },
  previa: {
    fontFamily: "Helvetica-Bold",
    borderWidth: 1,
    borderColor: PRETO,
    borderStyle: "solid",
    padding: 4,
    marginBottom: 8,
    textAlign: "center",
  },
  secao: { marginBottom: 10 },
  tituloSecao: {
    fontFamily: "Helvetica-Bold",
    fontSize: 10,
    backgroundColor: CINZA_CLARO,
    paddingVertical: 2,
    paddingHorizontal: 4,
    marginBottom: 4,
  },
  negrito: { fontFamily: "Helvetica-Bold" },
  linha: { flexDirection: "row", marginBottom: 2 },
  equipamento: { marginBottom: 8 },
  equipamentoTitulo: { fontFamily: "Helvetica-Bold", marginBottom: 2 },
  tabela: { ...borda("Top"), ...borda("Left") },
  tr: { flexDirection: "row" },
  th: { fontFamily: "Helvetica-Bold", backgroundColor: CINZA_CLARO },
  td: { ...borda("Right"), ...borda("Bottom"), paddingVertical: 1, paddingHorizontal: 3 },
  colAtividade: { width: "42%" },
  colResultado: { width: "12%" },
  colValor: { width: "14%" },
  colObservacao: { width: "32%" },
  cinza: { color: CINZA },
  paragrafo: { marginBottom: 2 },
  fotos: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  foto: { width: "48%", marginBottom: 8 },
  fotoImagem: { width: "100%", height: 180, objectFit: "contain" },
  assinatura: { marginTop: 12, ...borda("Top"), paddingTop: 4, width: 260 },
  rodape: {
    position: "absolute",
    bottom: 18,
    left: 36,
    right: 36,
    fontSize: 7,
    ...borda("Top"),
    paddingTop: 4,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  rodapeLink: { color: PRETO, textDecoration: "none" },
  rodapeMeio: { flex: 1, paddingLeft: 70, textAlign: "center" },
  rodapeDireita: { width: 70, textAlign: "right", fontFamily: "Helvetica-Bold" },
  // Por `top`, como no PMOC: com `bottom`, o react-pdf 4.9 posiciona texto com `render` fora da página.
  paginacao: { position: "absolute", top: A4_ALTURA - 41, left: 36, width: 70, fontSize: 7 },
});

/** Campo `rótulo: valor`; sem valor, a linha não sai (RN-132: nunca rótulo de campo vazio). */
const Campo = ({ rotulo, valor }: { rotulo: string; valor: string | null }) =>
  valor ? (
    <View style={s.linha}>
      <Text style={s.negrito}>{rotulo}: </Text>
      <Text>{valor}</Text>
    </View>
  ) : null;

const numero = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });

/** Valor medido com a unidade (RF-25.4); sem medição, traço. */
export function valorComUnidade(valor: number | null, unidade: string | null): string {
  if (valor === null) return "—";
  return unidade ? `${numero.format(valor)} ${unidade}` : numero.format(valor);
}

/** "08:10 às 09:40"; só o início ou só o fim quando faltar um; `null` sem nenhum. */
function horario(inicio: string | null, fim: string | null): string | null {
  const i = inicio ? formatarHora(new Date(inicio)) : null;
  const f = fim ? formatarHora(new Date(fim)) : null;
  if (i && f) return `${i} às ${f}`;
  return i ?? f;
}

const dataDoDia = (d: string) => formatarData(new Date(`${d}T12:00:00-03:00`));

export function DocumentoRelatorio({ e }: { e: EntradaPdfRelatorio }) {
  const d = e.dados;
  const local = d.local;
  const fotos = new Map(e.fotos.map((f) => [f.arquivoId, f.imagem]));
  const fotosDoPdf = d.equipamentos.flatMap((eq) =>
    eq.fotos.flatMap((f) => {
      const imagem = fotos.get(f.arquivoId);
      return imagem ? [{ ...f, tag: eq.tag, imagem }] : [];
    }),
  );
  const rodape = [
    `Relatório gerado digitalmente em ${formatarDataHora(e.geradoEm)}`,
    `v${e.versao}`,
  ].join(" · ");
  return (
    <Document
      title="Relatório da visita"
      creator={APP_NAME}
      producer={APP_NAME}
      creationDate={e.geradoEm}
      modificationDate={e.geradoEm}
    >
      <Page size="A4" style={s.pagina}>
        <View style={s.cabecalho} fixed>
          {e.logo ? (
            <Image style={s.logo} src={{ data: e.logo.dados, format: e.logo.formato }} />
          ) : null}
          <View style={s.cabecalhoTexto}>
            <Text style={s.negrito}>{d.empresa.razaoSocial}</Text>
            <Text>
              CNPJ {cnpj(d.empresa.cnpj)} · Telefone {telefone(d.empresa.telefone)}
            </Text>
          </View>
        </View>

        <Text style={s.titulo}>Relatório da visita</Text>
        {e.previa ? (
          <Text style={s.previa}>Prévia – este relatório ainda não foi enviado ao cliente</Text>
        ) : null}

        <View style={s.secao}>
          <Text style={s.tituloSecao}>Dados da visita</Text>
          <Campo
            rotulo="Cliente"
            valor={`${d.cliente.razaoSocial} · CNPJ ${cnpj(d.cliente.cnpj)}`}
          />
          <Campo rotulo="Local" valor={`${local.nome} (${local.codigo})`} />
          <Campo rotulo="Endereço" valor={enderecoEmLinha(local)} />
          <Campo rotulo="Data da visita" valor={dataDoDia(d.visita.dataDeExecucao)} />
          <Campo rotulo="Horário" valor={horario(d.visita.inicio, d.visita.fim)} />
          <Campo rotulo="Técnico responsável" valor={d.visita.tecnicoExecutor} />
          <Campo rotulo="Elaborado por" valor={d.elaborador} />
        </View>

        <View style={s.secao}>
          <Text style={s.tituloSecao}>Registros por equipamento</Text>
          {d.equipamentos.map((eq) => (
            <View key={eq.id} style={s.equipamento}>
              <Text style={s.equipamentoTitulo}>
                {[eq.tag, eq.tipo, eq.ambiente, [eq.marca, eq.modelo].filter(Boolean).join(" ")]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {eq.atividades.length > 0 ? (
                <View style={s.tabela}>
                  <View style={[s.tr, s.th]} wrap={false}>
                    <Text style={[s.td, s.colAtividade]}>Atividade</Text>
                    <Text style={[s.td, s.colResultado]}>Resultado</Text>
                    <Text style={[s.td, s.colValor]}>Valor</Text>
                    <Text style={[s.td, s.colObservacao]}>Observação</Text>
                  </View>
                  {eq.atividades.map((a) => (
                    <View key={a.ocorrenciaId} style={s.tr} wrap={false}>
                      <Text style={[s.td, s.colAtividade]}>
                        {a.titulo}
                        {a.requerCorretiva ? " (requer corretiva)" : ""}
                      </Text>
                      <Text style={[s.td, s.colResultado, s.negrito]}>{a.resultado}</Text>
                      <Text style={[s.td, s.colValor]}>{valorComUnidade(a.valor, a.unidade)}</Text>
                      <Text style={[s.td, s.colObservacao]}>{a.observacao ?? ""}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              {eq.observacao ? (
                <Text style={s.paragrafo}>
                  <Text style={s.negrito}>Observação do equipamento: </Text>
                  {eq.observacao}
                </Text>
              ) : null}
            </View>
          ))}
        </View>

        <View style={s.secao}>
          <Text style={s.tituloSecao}>Relatório</Text>
          {e.texto.split("\n").map((linha, i) => (
            <Text
              // biome-ignore lint/suspicious/noArrayIndexKey: linhas do texto, nunca reordenadas
              key={i}
              style={[s.paragrafo, TITULOS_DO_TEXTO.has(linha.trim()) ? s.negrito : {}]}
            >
              {linha === "" ? " " : linha}
            </Text>
          ))}
        </View>

        {fotosDoPdf.length > 0 ? (
          <View style={s.secao}>
            <Text style={s.tituloSecao}>Fotos</Text>
            <View style={s.fotos}>
              {fotosDoPdf.map((f) => (
                <View key={f.id} style={s.foto} wrap={false}>
                  <Image
                    style={s.fotoImagem}
                    src={{ data: f.imagem.dados, format: f.imagem.formato }}
                  />
                  <Text style={s.cinza}>{[f.tag, f.legenda].filter(Boolean).join(" · ")}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View style={s.secao} wrap={false}>
          <Text style={s.tituloSecao}>Assinatura do cliente</Text>
          <Text style={s.cinza}>
            Assinatura eletrônica pelo portal do cliente, registrada com data, hora e identificação
            do assinante.
          </Text>
          <View style={s.assinatura}>
            <Text>{d.cliente.nomeFantasia ?? d.cliente.razaoSocial}</Text>
          </View>
        </View>

        <View style={s.rodape} fixed>
          <View style={s.rodapeMeio}>
            <Text>{rodape}</Text>
            {e.codigoVerificacao && e.urlVerificacao ? (
              <Link src={e.urlVerificacao} style={s.rodapeLink}>
                Código de verificação: {codigoImpresso(e.codigoVerificacao)}
              </Link>
            ) : (
              <Text>Prévia sem código de verificação</Text>
            )}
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
