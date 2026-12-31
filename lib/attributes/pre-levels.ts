// ============================================================
// Conteúdo produzido ANTES da troca para os níveis — dono único da régua
// ============================================================
// Veredito (ranker), Perfil de gosto e Deep Dive gravados com prompts que recebiam as 9 notas da v32. Eles
// continuam valendo como estão (nada é regenerado sozinho), mas a tela diz de que régua vieram.
// A régua é a VERSÃO do prompt que produziu o conteúdo: a primeira com os níveis é a de hoje
// (ranker v8, perfil v9, Deep Dive deep-dive-v9). Versão desconhecida conta como anterior.

export const FIRST_LEVELS_VERSION = { ranking: 8, tasteProfile: 9, deepDive: 9 } as const

export const PRE_LEVELS_NOTE = "Gerado antes da troca para os níveis, quando os atributos ainda eram as notas da v32."

const numero = (v: string | null | undefined): number | null => {
  // "v8", "deep-dive-v9", "v8+lacre=nenhum": o número logo depois do "v".
  const m = /v(\d+)/.exec(v ?? "")
  return m ? Number(m[1]) : null
}
const anterior = (v: string | null | undefined, primeira: number) => {
  const n = numero(v)
  return n == null || n < primeira
}

export const isPreLevelsRanking = (promptVersion: string | null | undefined) => anterior(promptVersion, FIRST_LEVELS_VERSION.ranking)
export const isPreLevelsTasteProfile = (promptVersion: string | null | undefined) => anterior(promptVersion, FIRST_LEVELS_VERSION.tasteProfile)
export const isPreLevelsDeepDive = (promptVersion: string | null | undefined) => anterior(promptVersion, FIRST_LEVELS_VERSION.deepDive)

/**
 * O perfil como os prompts de NÍVEIS o recebem: sem `criterion_preferences` (faixas em notas 0–10 da v32,
 * que não têm tradução para nível). Um perfil antigo continua mandando tags, temas e padrões; o novo já vem
 * com as faixas vazias.
 */
export function profileForLevelsPrompt<T extends { criterion_preferences?: unknown }>(profile: T): Omit<T, "criterion_preferences"> & { criterion_preferences: Record<string, never> } {
  return { ...profile, criterion_preferences: {} }
}
