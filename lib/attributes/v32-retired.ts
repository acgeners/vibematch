// ============================================================
// A avaliação v32 (9 notas 0–10) está APOSENTADA — dono único da regra
// ============================================================
// Desde a troca para os níveis (mig 233, alternativa B, decisão da curadora de 30/12/2026), os atributos
// que o app usa vêm SÓ da avaliação em níveis (configuração B). Uma avaliação v32 nova não aparece em tela
// nenhuma e não entra em cálculo nenhum: rodá-la seria gastar para produzir dado sem uso.
//
// 🔴 Duas camadas, como o gate de sessão (rota + fonte):
//   1. cada porta (botão da ficha, fila de atributos, "Gerar tudo", cadastro, chat) devolve a mensagem
//      ANTES de qualquer passo pago — inclusive os que vêm antes da avaliação (reviews, digest, tags);
//   2. `requestAiEvaluation` recusa por último, antes do cache e do provider: um caminho novo que esqueça a
//      camada 1 ainda não gasta.
//
// ⚠️ Scripts de PESQUISA da v32 (gold set, pilotos) e os testes da maquinaria mantida (plano de volta)
// podem passar declarando o motivo em `PERMITIR_AVALIACAO_V32="<motivo>"`. O servidor do app NUNCA:
// dentro do Next (`NEXT_RUNTIME` definido) a liberação é ignorada, e no navegador a variável não existe.

export const V32_EVALUATION_RETIRED = true

export const V32_RETIRED_MESSAGE =
  "A avaliação por notas (v32) foi aposentada: os atributos agora são avaliados em níveis (configuração B). " +
  "Esta obra aguarda a avaliação nova — nada foi cobrado."

/** Motivo declarado para rodar a v32 fora do app (pesquisa). Precisa de uma frase, não de um carimbo. */
export function v32ResearchOverride(env: Record<string, string | undefined> = process.env): string | null {
  if (env.NEXT_RUNTIME) return null
  const motivo = env.PERMITIR_AVALIACAO_V32?.trim()
  return motivo && motivo.split(/\s+/).length >= 3 ? motivo : null
}

/** A avaliação v32 está bloqueada agora? */
export function isV32EvaluationBlocked(env: Record<string, string | undefined> = process.env): boolean {
  return V32_EVALUATION_RETIRED && v32ResearchOverride(env) == null
}

export class V32EvaluationRetiredError extends Error {
  constructor() {
    super(V32_RETIRED_MESSAGE)
    this.name = "V32EvaluationRetiredError"
  }
}

/** A barreira final (camada 2): lança antes de qualquer gasto. */
export function exigirAvaliacaoV32Ativa(env: Record<string, string | undefined> = process.env): void {
  if (isV32EvaluationBlocked(env)) throw new V32EvaluationRetiredError()
}
