/**
 * Textos e limites de "Desfazer esta avaliação" (migration 231) — num lugar só, porque a tela da
 * obra, a tela de resultado e a action dizem a mesma coisa sobre o mesmo gesto.
 */

/** O motivo é opcional; o teto existe porque a action é endpoint público. */
export const UNDO_REASON_MAX = 1000

/**
 * O que acontece ao desfazer, na frase da confirmação. `previous` é a avaliação para onde a obra
 * volta (`null` = não há anterior: a obra fica sem notas da IA).
 */
export function undoConsequence(previous: { evaluatedAt: string } | null): string {
  if (!previous) {
    return "Esta é a única avaliação da obra: as notas da IA saem e ela volta para a fila de avaliação. Correções da curadoria e notas manuais ficam."
  }
  const when = new Date(previous.evaluatedAt)
  const date = Number.isNaN(when.getTime())
    ? "anterior"
    : `de ${when.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" })}`
  return `As notas e justificativas voltam às da avaliação ${date}, inteiras. Correções da curadoria e notas manuais ficam.`
}
