/**
 * O aviso do chat quando o perfil de gosto está desatualizado SÓ por obras reavaliadas
 * (`isStaleOnlyByReassessment`). Nesse caso o chat não regenera o perfil — a revisão das avaliações
 * pessoais é feita em lotes, e regenerar a cada lote pagaria perfis intermediários —, então ele precisa
 * dizer que falta atualizar.
 */
export const REASSESSMENT_PENDING_NOTICE =
  "ℹ️ Seu perfil de gosto está desatualizado: você reavaliou várias obras desde que ele foi gerado. " +
  "Não o atualizei agora porque a atualização é paga. Quando terminar a revisão, use “Recomputar” na " +
  "página Perfil de gosto da sua conta."

/** Põe o aviso no começo da resposta, uma vez por conversa — repetido a cada turno, ninguém o leria. */
export function withReassessmentNotice(
  content: string,
  pending: boolean,
  priorMessages: ReadonlyArray<{ role: string; content: string }>,
): string {
  if (!pending) return content
  const jaAvisou = priorMessages.some((m) => m.role === "assistant" && m.content.startsWith(REASSESSMENT_PENDING_NOTICE))
  return jaAvisou ? content : `${REASSESSMENT_PENDING_NOTICE}\n\n${content}`
}
