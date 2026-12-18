import { scoreToPostReadingStars } from "@/lib/constants/post-reading-criteria"

/**
 * A avaliação PESSOAL de uma obra, como ela chega ao perfil de gosto e ao Deep Dive — o dono único
 * da regra e do texto. Os dois consumidores chamam ESTE módulo; um terceiro formatador seria a
 * família "dois critérios pro mesmo fato", com o modelo lendo a mesma obra de dois jeitos.
 *
 * Existem DUAS réguas, e elas medem coisas diferentes mesmo quando o nome coincide:
 *
 * | régua | onde mora | mede |
 * |---|---|---|
 * | categorias de gosto (a atual) | `pilot_taste_scores.like_*_score` | o quanto a pessoa GOSTOU de cada aspecto ("se o tipo dela combina com o que você curte, não se é bem escrita") |
 * | avaliação antiga (craft) | `user_work_state.post_*_score` | a QUALIDADE da execução ("Female Lead fraca… bem construída") — saiu da tela; o dado ficou |
 *
 * A regra (aprovada em 17/12/2026):
 * - as 7 categorias obrigatórias completas ⇒ só as categorias, mais o Final quando AVALIADO; a
 *   avaliação antiga não vai (a nota da obra já é a das categorias, e mandar as duas convidaria o
 *   modelo a somar "Female Lead 4" com "Female Lead 2" como se fossem a mesma pergunta);
 * - categorias incompletas ⇒ as preenchidas, as obrigatórias que faltam NOMEADAS como não
 *   avaliadas, e a avaliação antiga em bloco separado, se existir;
 * - sem categorias ⇒ a avaliação antiga, se existir.
 *
 * O Final é opcional: só existe para obra terminada. Ausente, ele não é listado como "não avaliado"
 * — em ~2/3 das obras ele não se aplica, e listá-lo em todas seria ruído, não informação.
 *
 * Puro de propósito: os rótulos chegam de quem chama (as categorias vêm da tabela `criteria`; a
 * régua antiga, das constantes geradas dela). Quem lê o banco é `loadOwnAssessments`.
 */

export interface AssessmentScore {
  /**
   * Chave estável (`like_*_score` ou `post_*_score`). O rótulo vai para o texto; a chave vai para a
   * assinatura (`assessmentSignature`), porque renomear uma categoria na tabela não é reavaliar nada.
   */
  key: string
  label: string
  /** 1–5. As duas réguas gravam 2 · 4 · 6,5 · 8 · 10, que são as 5 estrelas. */
  stars: number
}

export interface OwnAssessment {
  /** As categorias de gosto — a fonte principal. `null` = nenhuma categoria avaliada. */
  taste: {
    scores: AssessmentScore[]
    /** Obrigatórias sem estrela. Vazio quando as 7 estão completas. */
    notRated: string[]
  } | null
  /** A avaliação antiga de qualidade — só quando as categorias não estão completas. */
  legacyQuality: AssessmentScore[] | null
}

export const NO_OWN_ASSESSMENT: OwnAssessment = { taste: null, legacyQuality: null }

export interface TasteCategoryInput {
  key: string
  label: string
  value: number | null | undefined
  /** As 7 que formam a nota. O Final é `false`: entra só quando avaliado. */
  required: boolean
}

export interface LegacyQualityInput {
  key: string
  label: string
  value: number | null | undefined
}

function toScore(c: { key: string; label: string; value: number | null | undefined }): AssessmentScore | null {
  const stars = c.value == null ? null : scoreToPostReadingStars(Number(c.value))
  return stars == null ? null : { key: c.key, label: c.label, stars }
}

export function buildOwnAssessment(taste: TasteCategoryInput[], legacy: LegacyQualityInput[]): OwnAssessment {
  const scores = taste.map(toScore).filter((s): s is AssessmentScore => s != null)
  const required = taste.filter((c) => c.required)
  const notRated = required.filter((c) => toScore(c) == null).map((c) => c.label)
  const complete = required.length > 0 && notRated.length === 0

  const legacyScores = legacy.map(toScore).filter((s): s is AssessmentScore => s != null)

  return {
    taste: scores.length > 0 ? { scores, notRated: complete ? [] : notRated } : null,
    legacyQuality: !complete && legacyScores.length > 0 ? legacyScores : null,
  }
}

export function isEmptyOwnAssessment(a: OwnAssessment): boolean {
  return a.taste == null && a.legacyQuality == null
}

/**
 * O que a pessoa DISSE sobre a obra, sem os rótulos — a base do gatilho "obras reavaliadas" da
 * defasagem do perfil (`profile-staleness.ts`). Muda quando uma estrela muda, quando o Final passa a
 * ser avaliado e quando a avaliação antiga muda numa obra em que ela é a reserva (com as 7 completas
 * ela não está na avaliação, logo não conta). Não muda quando uma categoria é renomeada.
 */
export function assessmentSignature(a: OwnAssessment): string {
  const pares = (scores: AssessmentScore[] | null | undefined) => (scores ?? []).map((s) => `${s.key}=${s.stars}`).join(",")
  return `gosto:${pares(a.taste?.scores)}|antiga:${pares(a.legacyQuality)}`
}

const TASTE_PREFIX = "quanto gostou (categorias de gosto, 1–5)"
const LEGACY_PREFIX = "avaliação antiga de QUALIDADE (outra régua: como a obra foi feita, não quanto gostou; 1–5)"

function joinScores(scores: AssessmentScore[]): string {
  return scores.map((s) => `${s.label} ${s.stars}/5`).join(" · ")
}

/** 0 a 2 linhas, sem recuo — quem chama decide onde elas entram. */
export function formatOwnAssessment(a: OwnAssessment): string[] {
  const lines: string[] = []
  if (a.taste) {
    const missing = a.taste.notRated.length > 0 ? ` · não avaliadas: ${a.taste.notRated.join(", ")}` : ""
    lines.push(`${TASTE_PREFIX}: ${joinScores(a.taste.scores)}${missing}`)
  }
  if (a.legacyQuality) lines.push(`${LEGACY_PREFIX}: ${joinScores(a.legacyQuality)}`)
  return lines
}

/**
 * Como ler as linhas acima — vai no system prompt do perfil E no do Deep Dive, para que os dois
 * leiam a mesma coisa do mesmo jeito.
 */
export const OWN_ASSESSMENT_PROMPT_RULE = `COMO LER A AVALIAÇÃO PESSOAL DE CADA OBRA:
- \`user_score\` (0–10) continua sendo o sinal PRINCIPAL do quanto o usuário gostou da obra.
- "${TASTE_PREFIX}": a satisfação PESSOAL do usuário com cada aspecto (1 = não gostou, 5 = adorou). Mede gosto, não qualidade: um protagonista bem escrito de que ele não gostou recebe nota baixa. Use para entender POR QUE a nota foi alta ou baixa, e dê peso a padrões que se repetem em várias obras — não a uma diferença isolada de um nível numa obra só.
- Categoria que não aparece NÃO FOI AVALIADA — nunca a leia como nota baixa. "não avaliadas: …" nomeia as que faltam. O Final só existe para obra que o usuário terminou; quando não aparece, apenas não foi avaliado.
- "${LEGACY_PREFIX}": uma régua ANTERIOR, que mede a execução da obra e não a satisfação do usuário. Só aparece quando as categorias de gosto não estão completas. Não a trate como equivalente às categorias, mesmo quando o nome coincide (Female Lead, Male Lead, Ritmo, Arte).`
