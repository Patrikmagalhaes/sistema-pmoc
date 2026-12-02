import { z } from "zod";

/** FL-17 passo 5 / TL-307 "Confirmar assinatura". `aceite` marcado é obrigatório (E-17.5). */
export const assinarDocumentoSchema = z.object({
  tipo: z.enum(["PMOC", "RELATORIO"]),
  /** `pmoc_version.id` ou `visit_report_version.id` exibido na tela. */
  versaoId: z.uuid(),
  /** `pdf_sha256` do documento exibido (E-17.3). */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Versão do texto do aceite exibido (`standard_text` `ACEITE_ASSINATURA`). */
  versaoDoAceite: z.string().regex(/^\d{1,6}$/),
  aceite: z.literal(true),
});

export type AssinarDocumentoInput = z.input<typeof assinarDocumentoSchema>;
