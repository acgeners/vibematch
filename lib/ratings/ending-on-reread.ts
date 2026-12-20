/**
 * Quando o Final pode ser avaliado (decisões da Ana, 18/12/2026) — dono único da regra nas três telas que salvam as
 * categorias (página da obra, `/rate` e `/pilot-taste`) e no salvamento no servidor (`savePilotTaste`).
 *
 * Final NOVO só em obra que terminou de lançar ("Completed") e que você terminou de ler ("Finished"). O Final já dado
 * fica na avaliação e na nota (a média das 7 e do Final):
 * - na releitura de obra concluída (a obra saiu de "Finished"), ele pode ser trocado ou removido explicitamente;
 * - em obra que não terminou de lançar, ele só pode ser removido.
 * Até 18/12 o salvamento de qualquer estrela gravava o Final vazio fora de "Finished": com o Final na média, uma troca
 * de status mudava a nota. E a publicação não era olhada: obra em hiato marcada "Finished" recebia Final.
 */

import { isConcludedPublicationStatus, isFullyReadPersonalStatus } from "@/lib/constants/status-lookups"

export type EndingAccess = "editable" | "change_or_remove" | "remove_only" | "locked"

export function endingAccess(a: { released: boolean; fullyRead: boolean; value: number | null | undefined }): EndingAccess {
  if (a.released && a.fullyRead) return "editable"
  if (a.value == null) return "locked"
  return a.released ? "change_or_remove" : "remove_only"
}

/** O mesmo, a partir dos ids de status (`works.publication_status_id` e `personal_status_id`). */
export function endingStatus(publicationStatusId: number | null | undefined, personalStatusId: number | null | undefined): {
  released: boolean
  fullyRead: boolean
} {
  return { released: isConcludedPublicationStatus(publicationStatusId), fullyRead: isFullyReadPersonalStatus(personalStatusId) }
}

/** Dá para dar ou trocar a estrela do Final? */
export function endingCanRate(access: EndingAccess): boolean {
  return access === "editable" || access === "change_or_remove"
}

/** O motivo da trava, na tela. A publicação vem primeiro: sem ela, terminar de ler não libera. */
export function endingLockReason(released: boolean): string {
  return released ? "Avalie ao terminar de ler" : "Avalie quando a obra terminar de lançar"
}

/**
 * O que o salvamento grava do Final: o valor da tela (o já dado continua) e "não se aplica" só quando a obra sem
 * Final ainda não libera a avaliação. `applicable` = terminou de lançar E terminou de ler.
 */
export function endingForSave(applicable: boolean, value: number | null | undefined): { value: number | null; endingNa: boolean } {
  return { value: value ?? null, endingNa: !applicable && value == null }
}

/**
 * O Final que o SERVIDOR aceita gravar, comparando o que chega com o que está gravado: a action é um endpoint público, e
 * a trava da tela não protege nada sozinha. Remover é sempre permitido; dar ou trocar, só onde a regra deixa. Fora
 * disso, fica o gravado.
 */
export function endingAllowedOnSave(a: {
  released: boolean
  fullyRead: boolean
  stored: number | null | undefined
  incoming: number | null | undefined
}): number | null {
  const stored = a.stored ?? null
  const incoming = a.incoming ?? null
  if (incoming === stored || incoming == null) return incoming
  return endingCanRate(endingAccess({ released: a.released, fullyRead: a.fullyRead, value: stored })) ? incoming : stored
}
