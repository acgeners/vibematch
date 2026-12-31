// NÃO é "use server": este módulo exporta funções PURAS síncronas (computeRecalc,
// buildWork) usadas pelo recalc e por diagnósticos — e Server Actions exigem que
// todo export seja async. `recalculateAll` é chamado só server-side (recalc-queue,
// scripts), nunca como Server Action direta de um client; `server-only` garante
// que o módulo nunca entre no bundle do cliente.
import "server-only"

import { revalidatePath, revalidateTag } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchRecalcWorks } from "@/server/queries/recalc-works"
import { getPublicationStatusNameById } from "@/lib/constants/status-lookups"
import {
  normalizeGPT,
  sumVotes,
  calculatePlatformAvg,
  computeGlobalPlatformMean,
  normalizeChapters,
} from "@/lib/calculations"
import { calculateGPTWithDiagnostics, calculateGPT } from "@/lib/calculations/gpt"
import { getCurrentUserId, ensurePermission, getOwnerUserId } from "@/server/queries/current-user"
import { loadOwnerLabels, withOwnerLabels, mirrorOwnerScores } from "@/server/queries/owner-labels"
import { getBiasMap } from "@/lib/calculations/attribute-bias"
import {
  applyBiasToCategoryScores,
  type AttributeBiasMap,
  type CategoryScoreWithSource,
} from "@/lib/ai-recommendation/calibrated-scores"
import {
  trainExpectedPredictor,
  expectedOutOfFoldPredictions,
  type ExpectedScoreInput,
} from "@/lib/calculations/expected"
import {
  trainChancePredictor,
  CHANCE_LIKED_THRESHOLD,
  type ChanceInput,
} from "@/lib/calculations/chance"
import {
  inferScoreWeights,
  type WeightInferenceInput,
  type CurrentWeight,
  type WeightInferenceResult,
} from "@/lib/ml/weight-inference"
import { computeCalibration, computeBucketBreakdown } from "@/lib/calculations/calibration"
import { computeVerdictScale, type VerdictScale } from "@/lib/calculations/decision"
import type { BucketInput, OofBucketBreakdown } from "@/lib/calculations/calibration"
import {
  criterionAlignment,
  weightedTagOverlap,
  netNameOverlap,
} from "@/lib/ai-recommendation/personal-fit"
import { loadCurrentTasteProfile } from "@/lib/ai-recommendation/taste-profile"
import {
  buildTasteProfileHeuristic,
  buildRatedTagCounts,
  mergeDeclaredTagPreferences,
} from "@/lib/ai-recommendation/taste-profile-heuristic"
import { NO_OWN_ASSESSMENT } from "@/lib/ai-recommendation/own-assessment"
import { getDeclaredTagPreferences } from "@/server/queries/tag-preferences"
import { missingScoringAttributes } from "@/lib/calculations/scoring-features"
import {
  adultContentFor,
  asPersistedEditionPrediction,
  defaultMixedEdition,
  groupEditionRows,
  isMixedEditionState,
  MIXED_EDITIONS,
  scoresForEdition,
  parseMixedEdition,
} from "@/lib/editions/mixed-edition"
import type { EditionPrediction, EditionScoreRow, MixedEdition, PredictionByEdition } from "@/lib/editions/mixed-edition"
import { toExplanationPayload } from "@/lib/calculations/expected-explanation"
import type { ExpectedExplanationColumn, ExpectedExplanationPayload } from "@/lib/calculations/expected-explanation"
import { fetchAllEditionScores, loadMixedEditionSettingsFor } from "@/server/queries/edition-scores"
import { readFantasyDrift, scoringCriteriaSignature } from "@/server/queries/fantasy-drift"
import { SCORING_CONTRACT, LEVEL_SCORING_CONTRACT, conferirContratoDoCalculo, mensagemDeContratoQuebrado } from "@/lib/calculations/scoring-contract"
import { LEVEL_MODEL_FEATURES, levelFeatureMap, levelsUsable, trainingAdultEdition } from "@/lib/attributes/levels"
import type { WorkLevels } from "@/lib/attributes/levels"
import { loadCurrentLevels } from "@/server/queries/attribute-levels"
import { fetchAllRows } from "@/lib/supabase/paginate"
import { exigirContratoDeScoring } from "@/server/queries/canonical-contract"
import { assertRecalcCodeAllowed } from "@/server/recalc/code-guard"
import { reconcileStructuralInferenceForRecalc, recalcPendingAfter } from "@/server/editions/structural-inference-sync"
import type { DeclaredTagPref } from "@/server/queries/tag-preferences"
import { loadArtLabels } from "@/server/queries/pilot-taste"
import { computeArtForCatalog } from "@/lib/art/model"
import { parseArtSignal } from "@/lib/art/signal"
import type { TasteProfilePayload } from "@/lib/ai-recommendation/types"
import { tagGroupKeyFromId } from "@/lib/constants/tag-groups-utils"
import { applyTransitionalFantasy, resolveTransitionalFantasy } from "@/lib/calculations/fantasy-scoring-transition"
import type { FantasyScoringSource } from "@/lib/calculations/fantasy-scoring-transition"
import {
  CRITERION_SLUGS,
  type CategoryScoreMap,
  type CriterionSlug,
  type ScoreWeight,
  type PlatformRating,
  type FormulaConfig,
  type SynopsisQuality,
} from "@/types/domain"

const POST_SCORE_FIELDS = [
  "post_story_score",
  "post_fl_score",
  "post_ml_score",
  "post_character_development_score",
  "post_pacing_score",
  "post_art_visual_score",
  "post_impact_immersion_score",
  "post_originality_score",
] as const

/**
 * Ajuste manual de observação aplicado de forma determinística sobre a Nota
 * Esperada — clamp ∈ [-0.30, +0.30], soma direta em pontos de nota, resultado
 * clampado em [0, 10]. `ObsAdjustment` não é feature do Ridge (ver
 * lib/calculations/expected.ts): ele é somado UMA vez, aqui, sobre a saída do modelo.
 */
function applyObsAdjustment(expected: number, observationAdjustment: number): number {
  const obs = Math.min(Math.max(observationAdjustment, -0.3), 0.3)
  return Math.max(0, Math.min(10, expected + obs))
}

export interface RawWork {
  id: string
  publication_status_id: number | null
  total_chapters: number | null
  synopsis_quality: string | null
  observation_adjustment: number
  user_score: number | null
  is_archived: boolean
  year: number | null
  year_end: number | null
  original_title: string | null
  post_story_score: number | null
  post_fl_score: number | null
  post_ml_score: number | null
  post_character_development_score: number | null
  post_pacing_score: number | null
  post_art_visual_score: number | null
  post_impact_immersion_score: number | null
  post_originality_score: number | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  category_scores: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  platform_ratings: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  work_tags?: any[]
  /**
   * `works.art_signal` cru (jsonb). NÃO entra em nenhum cálculo de nota — alimenta só o
   * estimador de arte, que é critério de ordenação/filtro. Ver `lib/art/`.
   */
  art_signal?: unknown
  /** `works.edition_state` (mig 204). Só `mixed` tem nota por edição. */
  edition_state?: string | null
  /**
   * `user_work_state.read_edition` de quem é o rótulo (mig 216): a versão que a AVALIAÇÃO descreve.
   * `null` = desconhecida (histórico). Mesclado do espelho por `withOwnerLabels`.
   */
  read_edition?: string | null
  /**
   * Os níveis da avaliação EM VIGOR (mig 233), anexados por quem carrega (`loadCurrentLevels`). Só o
   * modo dos níveis os lê; `null`/ausente = obra PENDENTE (sem Prevista, sem Chance, fora do treino).
   */
  attribute_levels?: WorkLevels | null
}

/**
 * Contexto de EDIÇÃO do recálculo (migrations 213/214): a edição PADRÃO de quem recebe a nota
 * (`defaultMixedEdition`) — a das colunas de sempre (`expected_*`, `chance_*`) — e as linhas de
 * `work_edition_scores` por obra. A outra edição também é prevista e vai para `expected_by_edition`.
 */
export interface RecalcEditionContext {
  /** `hide_adult_content` de quem recebe a nota (é uma CONTA: sem sessão aqui, mas logada). */
  hideAdult: boolean
  rowsByWork: Map<string, EditionScoreRow[]>
}

/**
 * A edição padrão de quem recebe a nota — a mesma régua da página. É a mesma para toda obra mixed:
 * a R18 só nos extras deixou de mudar o padrão em 2026-11-15.
 */
export function recalcDefaultEdition(ctx: RecalcEditionContext): MixedEdition {
  return defaultMixedEdition({ hideAdult: ctx.hideAdult, signedIn: true })
}

/** Os mapas de notas VISTOS numa edição (cru e calibrado). */
interface EditionMaps {
  raw: CategoryScoreMap
  calibrated: CategoryScoreMap
}

interface WorkComputed {
  id: string
  userScore: number | null
  publicationStatus: string
  totalChapters: number | null
  synopsisQuality: SynopsisQuality | null
  observationAdjustment: number
  /** Idade (ano atual − ano de início), duração e origem — features do expected. */
  releaseAge: number | null
  runLength: number | null
  origin: string
  categoryScores: CategoryScoreMap
  /**
   * categoryScores com offset de atributos aplicado (Fase 1.5). Usado nos
   * features do Ridge, criterionFit e personalFit — NÃO no ia_eval persistido (Nota.IA
   * fica como opinião crua da IA). Idêntico a categoryScores quando o biasMap
   * é zero (obras sem nenhum atributo de origem IA, ou sem bias coletado).
   */
  categoryScoresCalibrated: CategoryScoreMap
  /**
   * De onde veio o valor do slot `fantasy` nos dois mapas acima (transição, ver
   * lib/calculations/fantasy-scoring-transition.ts). Só diagnóstico — não é persistido.
   */
  fantasyScoringSource: FantasyScoringSource
  /**
   * 🔴 O mapa da PREVISÃO. Em obra `mixed` com contexto de edição, é `categoryScores` com o
   * `adult_content` da EDIÇÃO (ou SEM ele, quando a edição não tem nota — e aí o gate dos 9 atributos
   * deixa a Nota Prevista nula, que é o "não avaliado para esta edição"). Nos demais casos, é o
   * próprio `categoryScores` (mesma referência).
   *
   * ⚠️ O TREINO usa `trainCategoryScores*`, não este mapa: o rótulo é da edição LIDA, não da padrão.
   */
  predictionCategoryScores: CategoryScoreMap
  predictionCategoryScoresCalibrated: CategoryScoreMap
  /** A edição das colunas de sempre (null em obra não-mixed). Vai para `expected_edition`. */
  predictionEdition: MixedEdition | null
  /** Obra mixed com contexto: os mapas de CADA edição (a padrão é `predictionCategoryScores`). */
  editionMaps: Record<MixedEdition, EditionMaps> | null
  /** Obra mixed com contexto: a previsão das DUAS edições. Vai para `expected_by_edition`. */
  expectedByEdition: PredictionByEdition | null
  /** IA(n) e CriterionFit sobre o mapa da previsão (iguais aos de treino fora das mixed). */
  predIaEvalNormalizedCalibrated: number
  predCriterionFitScore: number | null
  /**
   * 🔴 O mapa do TREINO (rótulo = nota de quem lê). Obra mixed COM rótulo e versão da leitura
   * conhecida (`read_edition`): o mapa DAQUELA edição — o `adult_content` é o da versão lida, nunca o
   * da outra (sem nota na edição ⇒ sem o atributo, e o imputador do treino trata como faltante). Em
   * todo o resto (não-mixed, sem rótulo, versão desconhecida): o PRÓPRIO legado, mesma referência —
   * comportamento idêntico ao de antes.
   */
  trainingEdition: MixedEdition | null
  trainCategoryScores: CategoryScoreMap
  trainCategoryScoresCalibrated: CategoryScoreMap
  trainIaEvalNormalizedCalibrated: number
  trainCriterionFitScore: number | null
  platformRatings: PlatformRating[]
  totalVotes: number
  tags: Array<{ name: string; group: string | null }>
  /** Média simples dos 8 post-reading-scores setados. `null` se nenhum. */
  meanPostScore: number | null
  /** Map field → value pros 8 post-reading scores (input do Stage 2). */
  postScores: Partial<Record<(typeof POST_SCORE_FIELDS)[number], number | null>>
  // sinais derivados do TasteProfile (preenchidos quando profile não é stub)
  lovedTagOverlap: number | null
  avoidedTagOverlap: number | null
  criterionFitScore: number | null
  // calculados em memória
  iaEvalRaw: number
  iaEvalNormalized: number
  /** iaEvalNormalized derivado dos categoryScoresCalibrated — feature do Ridge. */
  iaEvalNormalizedCalibrated: number
  chaptersNormalized: number
  platformAvg: number | null
  /** Nota Prevista = saída do Ridge (+ obs). A Nota.Calc foi aposentada (ver computeRecalc). */
  expectedScore: number | null
  /** Stage 1 puro (baseline a partir do perfil). */
  expectedBaseline: number | null
  /** Stage 2 puro (ajuste de qualidade ±). 0 quando Stage 2 não rodou. */
  expectedQualityAdj: number | null
  /** De onde saiu a Nota Prevista (`expected-explanation.ts`) — pessoal como ela. */
  expectedExplanation: ExpectedExplanationColumn | null
  expectedIsStub: boolean
  personalFit: number | null
  /** Percentil (0–100) do personalFit dentro da biblioteca (migration 071). */
  personalFitPercentile: number | null
  /** Overlap líquido por NOME (amado − 1.5×evitado) — base do Alinhamento e do
   * desempate intra-tier (substitui o net por group::name a partir de 2026-06-27). */
  netName: number | null
  /** Chance de gostar 0–100 (Força 1 da Bússola). NULL quando o modelo é stub. */
  chanceScore: number | null
  chanceIsStub: boolean
  /**
   * Modo dos níveis: a obra tem avaliação válida em vigor E ela casa com a estrutura de versões de hoje.
   * Sem isto a obra é PENDENTE. No modo antigo (v32) é sempre `false` e não é lido.
   */
  hasLevels: boolean
}

const CURRENT_YEAR = new Date().getFullYear()

/**
 * Origem inferida pelo script do título original — feature do expected_score
 * (preferência de mídia): Hangul → "ko" (manhwa) | Kana → "ja" (mangá) | Han
 * sem kana/hangul → "zh" (manhua) | latino/outro → "other" | vazio → "unknown".
 */
function detectOrigin(originalTitle: string | null): string {
  if (!originalTitle) return "unknown"
  if (/[가-힯ᄀ-ᇿ]/.test(originalTitle)) return "ko"
  if (/[぀-ヿ]/.test(originalTitle)) return "ja"
  if (/[一-鿿]/.test(originalTitle)) return "zh"
  return "other"
}

export function buildWork(
  raw: RawWork,
  biasMap: AttributeBiasMap,
  edition?: RecalcEditionContext,
  opts: { levelMode?: boolean } = {},
): WorkComputed {
  if (opts.levelMode) return withLevelMaps(buildWork(raw, biasMap, edition), raw, edition)
  const categoryScores: CategoryScoreMap = {}
  const withSource: Partial<Record<CriterionSlug, CategoryScoreWithSource>> = {}
  for (const cs of raw.category_scores ?? []) {
    categoryScores[cs.criterion_slug] = Number(cs.score)
    withSource[cs.criterion_slug as CriterionSlug] = {
      value: Number(cs.score),
      source: (cs.source ?? "imported") as CategoryScoreWithSource["source"],
    }
  }
  // Offset de atributos aplicado on-read (Fase 1.5). Só corrige notas de
  // origem IA (ai_accepted/ai_calibrated); demais passam intactas. Slugs
  // ausentes viram null → omitidos do map calibrado.
  const calibrated = applyBiasToCategoryScores(withSource, biasMap)
  const categoryScoresCalibrated: CategoryScoreMap = {}
  for (const slug of CRITERION_SLUGS) {
    const v = calibrated[slug as CriterionSlug]
    if (v != null) categoryScoresCalibrated[slug] = v
  }
  // Transição de `fantasy`: o slot do cálculo lê o legado `fantasy_nobility` quando existe (régua
  // única no Ridge/IA(n)/criterionFit/chance), e o `fantasy` real fica só como fallback. DEPOIS da
  // calibração, de propósito: o legado entra cru. Não toca nas linhas de `category_scores`.
  const fantasyScoring = resolveTransitionalFantasy(raw.category_scores ?? [])
  applyTransitionalFantasy({ raw: categoryScores, calibrated: categoryScoresCalibrated }, fantasyScoring)

  // Nota por EDIÇÃO (migs 213/214): só na previsão, só em obra mixed, nunca da outra edição. As DUAS
  // edições têm mapa; a padrão vira o mapa das colunas de sempre, a outra é prevista à parte.
  let predictionCategoryScores: CategoryScoreMap = categoryScores
  let predictionCategoryScoresCalibrated: CategoryScoreMap = categoryScoresCalibrated
  let predictionEdition: MixedEdition | null = null
  let editionMaps: Record<MixedEdition, EditionMaps> | null = null
  if (edition && isMixedEditionState(raw.edition_state)) {
    const legacySource = withSource.adult_content?.source
    const mapsFor = (ed: MixedEdition): EditionMaps => {
      const resolution = adultContentFor(
        { isMixed: true, legacyScore: categoryScores.adult_content, editionRows: edition.rowsByWork.get(raw.id) },
        ed,
      )
      // O offset de viés (Fase 1.5) só corrige nota de ORIGEM IA. A nota da edição herda a origem da
      // legada quando É a legada (`reused_existing`); baseline e curadoria passam crus.
      const editionSource: CategoryScoreWithSource["source"] =
        resolution.kind === "edition" && resolution.row.source === "reused_existing" && legacySource ? legacySource : "manual"
      const calibratedAdult =
        resolution.kind === "edition"
          ? applyBiasToCategoryScores({ adult_content: { value: resolution.score, source: editionSource } }, biasMap).adult_content
          : null
      const calibrated = { ...categoryScoresCalibrated }
      if (calibratedAdult != null) calibrated.adult_content = calibratedAdult
      else delete calibrated.adult_content
      return { raw: scoresForEdition(categoryScores, resolution), calibrated }
    }
    editionMaps = { normal: mapsFor("normal"), r18: mapsFor("r18") }
    predictionEdition = recalcDefaultEdition(edition)
    predictionCategoryScores = editionMaps[predictionEdition].raw
    predictionCategoryScoresCalibrated = editionMaps[predictionEdition].calibrated
  }
  // Treino: a edição da LEITURA, só com rótulo e versão conhecida. Sem isso, o legado (mesma referência).
  const userScore = raw.user_score == null ? null : Number(raw.user_score)
  const trainingEdition = editionMaps && userScore != null ? parseMixedEdition(raw.read_edition) : null
  const trainCategoryScores = trainingEdition && editionMaps ? editionMaps[trainingEdition].raw : categoryScores
  const trainCategoryScoresCalibrated =
    trainingEdition && editionMaps ? editionMaps[trainingEdition].calibrated : categoryScoresCalibrated
  const platformRatings: PlatformRating[] = (raw.platform_ratings ?? []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (p: any) => ({
      id: p.id ?? "",
      work_id: raw.id,
      platform: p.platform,
      rating: p.rating == null ? null : Number(p.rating),
      vote_count: Number(p.vote_count ?? 0),
    })
  )
  const tags: Array<{ name: string; group: string | null }> = (raw.work_tags ?? [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((wt: any) => wt?.tags)
    .filter((t: { name?: string | null } | null | undefined): t is { name: string; tag_group_id?: string | null } => Boolean(t?.name))
    .map((t: { name: string; tag_group_id?: string | null }) => ({
      name: t.name,
      group: tagGroupKeyFromId(t.tag_group_id),
    }))

  // Média simples dos post-reading-scores presentes. Quando nenhum é setado,
  // fica null — o MedianImputer cuida no Ridge.
  const postValues: number[] = []
  for (const field of POST_SCORE_FIELDS) {
    const v = raw[field]
    if (v != null) postValues.push(Number(v))
  }
  const meanPostScore = postValues.length > 0
    ? postValues.reduce((a, b) => a + b, 0) / postValues.length
    : null

  const postScores: Partial<Record<(typeof POST_SCORE_FIELDS)[number], number | null>> = {}
  for (const field of POST_SCORE_FIELDS) {
    const v = raw[field]
    postScores[field] = v == null ? null : Number(v)
  }

  return {
    id: raw.id,
    userScore,
    publicationStatus: getPublicationStatusNameById(raw.publication_status_id) ?? "Unknown",
    totalChapters: raw.total_chapters,
    synopsisQuality: raw.synopsis_quality as SynopsisQuality | null,
    observationAdjustment: Number(raw.observation_adjustment ?? 0),
    releaseAge: raw.year != null ? CURRENT_YEAR - raw.year : null,
    // year_end < year é dado corrompido (fim antes do início) — trata como null pra
    // imputar a mediana em vez de virar outlier de dezenas de σ no StandardScaler do
    // Ridge, que inflava a Nota Prevista (contribuição fantasma). Ver memória
    // project_expected_runlength_corrupt_yearend_outlier.
    runLength:
      raw.year != null && raw.year_end != null && raw.year_end >= raw.year
        ? raw.year_end - raw.year
        : null,
    origin: detectOrigin(raw.original_title),
    categoryScores,
    categoryScoresCalibrated,
    fantasyScoringSource: fantasyScoring.source,
    predictionCategoryScores,
    predictionCategoryScoresCalibrated,
    predictionEdition,
    editionMaps,
    trainingEdition,
    trainCategoryScores,
    trainCategoryScoresCalibrated,
    trainIaEvalNormalizedCalibrated: 0,
    trainCriterionFitScore: null,
    expectedByEdition: null,
    predIaEvalNormalizedCalibrated: 0,
    predCriterionFitScore: null,
    platformRatings,
    totalVotes: sumVotes(platformRatings),
    tags,
    meanPostScore,
    postScores,
    lovedTagOverlap: null,
    avoidedTagOverlap: null,
    criterionFitScore: null,
    iaEvalRaw: 0,
    iaEvalNormalized: 0,
    iaEvalNormalizedCalibrated: 0,
    chaptersNormalized: 0,
    platformAvg: null,
    expectedScore: null,
    expectedBaseline: null,
    expectedQualityAdj: null,
    expectedExplanation: null,
    expectedIsStub: true,
    personalFit: null,
    personalFitPercentile: null,
    netName: null,
    chanceScore: null,
    chanceIsStub: false,
    hasLevels: false,
  }
}

/**
 * MODO DOS NÍVEIS: troca os mapas de atributo da obra (treino, previsão e edições) pelos indicadores de
 * nível da avaliação em vigor (`levelFeatureMap`). Obra pendente fica com mapas VAZIOS — o gate da
 * previsão a deixa sem Nota Prevista e sem Chance, e o treino a exclui. Nada da v32 entra no cálculo:
 * os mapas de `category_scores` são descartados aqui (seguem no banco, sem uso).
 */
function withLevelMaps(w: WorkComputed, raw: RawWork, edition?: RecalcEditionContext): WorkComputed {
  const levels = raw.attribute_levels ?? null
  const usable = levels != null && levelsUsable(levels, raw.edition_state).ok
  const vazio = (): CategoryScoreMap => ({})
  const mapa = (m: Record<string, number> | null): CategoryScoreMap => (m ?? {}) as CategoryScoreMap
  const isMixed = Boolean(edition) && isMixedEditionState(raw.edition_state)
  let editionMaps: Record<MixedEdition, EditionMaps> | null = null
  let predictionEdition: MixedEdition | null = null
  let pred: CategoryScoreMap
  if (isMixed && edition) {
    const normal = usable ? mapa(levelFeatureMap(levels!, "normal")) : vazio()
    const r18 = usable ? mapa(levelFeatureMap(levels!, "r18")) : vazio()
    editionMaps = { normal: { raw: normal, calibrated: normal }, r18: { raw: r18, calibrated: r18 } }
    predictionEdition = recalcDefaultEdition(edition)
    pred = editionMaps[predictionEdition].raw
  } else {
    pred = usable ? mapa(levelFeatureMap(levels!, null)) : vazio()
  }
  let train = pred
  let trainingEdition: MixedEdition | null = null
  if (usable && w.userScore != null && isMixed) {
    const ed = trainingAdultEdition(levels!, raw.read_edition)
    trainingEdition = ed
    train = ed === predictionEdition ? pred : mapa(levelFeatureMap(levels!, ed))
  }
  return {
    ...w,
    categoryScores: pred,
    categoryScoresCalibrated: pred,
    predictionCategoryScores: pred,
    predictionCategoryScoresCalibrated: pred,
    predictionEdition,
    editionMaps,
    trainingEdition,
    trainCategoryScores: train,
    trainCategoryScoresCalibrated: train,
    hasLevels: usable,
  }
}

/** Entrada do Ridge no modo dos níveis: as de sempre, com o bloco de atributos = indicadores de nível, e
 * a Nota da IA e o Alinhamento de Critérios como CONSTANTES (zero informação depois do scaler), como no
 * braço `niveis_nao_lineares` do teste da etapa 5. */
const LEVEL_IA_EVAL_CONSTANT = 5
const LEVEL_CRITERION_FIT_CONSTANT = 0.5
function levelExpectedInput(w: WorkComputed, map: CategoryScoreMap): ExpectedScoreInput {
  return {
    ...buildExpectedInput(w),
    categoryScores: map,
    iaEvalNormalized: LEVEL_IA_EVAL_CONSTANT,
    criterionFitScore: LEVEL_CRITERION_FIT_CONSTANT,
  }
}
const LEVEL_MODEL_OPTIONS = { criterionSlugs: LEVEL_MODEL_FEATURES } as const

/**
 * Chance E: P(nota ≥ τ) com o erro da Prevista tratado como normal de média 0 e desvio σ — em PONTOS
 * PERCENTUAIS (0–100, duas casas), a mesma escala que `chance_score` sempre teve (`predictScore` da
 * logística e `displayChance` leem 0–100).
 */
function chanceFromExpected(expected: number | null, sigma: number | null): number | null {
  if (expected == null || sigma == null || !Number.isFinite(sigma) || sigma <= 0) return null
  const z = (CHANCE_LIKED_THRESHOLD - expected) / sigma
  return Math.round((1 - normalCdf(z)) * 10000) / 100
}
/** Φ por erf (Abramowitz–Stegun 7.1.26, erro < 1,5e−7 — o mesmo usado nos testes da etapa 5). */
function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  const erf = z >= 0 ? y : -y
  return 0.5 * (1 + erf)
}

/**
 * Input pro L1 (expected_score) — arquitetura 2-stage:
 *   - Stage 1 (baseline) usa features de perfil/tipo (incl. IA(n), tag overlaps,
 *     CriterionFitScore — tudo que descreve "que tipo de obra é essa").
 *   - Stage 2 (quality adj) usa os 8 post-reading scores granulares.
 */
function buildExpectedInput(w: WorkComputed): ExpectedScoreInput {
  return {
    categoryScores: w.categoryScoresCalibrated,
    iaEvalNormalized: w.iaEvalNormalizedCalibrated,
    platformAvg: w.platformAvg,
    totalVotes: w.totalVotes,
    totalChapters: w.totalChapters,
    synopsisQuality: w.synopsisQuality,
    observationAdjustment: w.observationAdjustment,
    publicationStatus: w.publicationStatus,
    lovedTagOverlap: w.lovedTagOverlap,
    avoidedTagOverlap: w.avoidedTagOverlap,
    criterionFitScore: w.criterionFitScore,
    releaseAge: w.releaseAge,
    runLength: w.runLength,
    origin: w.origin,
    postScores: w.postScores,
  }
}

/**
 * Input do TREINO — o legado, exceto obra mixed com rótulo de versão conhecida: aí o mapa da edição
 * LIDA. Fora disso é idêntico a `buildExpectedInput`.
 */
function buildExpectedTrainInput(w: WorkComputed): ExpectedScoreInput {
  if (w.trainCategoryScoresCalibrated === w.categoryScoresCalibrated) return buildExpectedInput(w)
  return {
    ...buildExpectedInput(w),
    categoryScores: w.trainCategoryScoresCalibrated,
    iaEvalNormalized: w.trainIaEvalNormalizedCalibrated,
    criterionFitScore: w.trainCriterionFitScore,
  }
}

/**
 * Input da PREVISÃO — o de treino com o mapa da edição (obra mixed) no lugar do legado. Fora das
 * mixed é idêntico a `buildExpectedInput`.
 */
function buildExpectedPredictionInput(w: WorkComputed): ExpectedScoreInput {
  if (w.predictionCategoryScoresCalibrated === w.categoryScoresCalibrated) return buildExpectedInput(w)
  return {
    ...buildExpectedInput(w),
    categoryScores: w.predictionCategoryScoresCalibrated,
    iaEvalNormalized: w.predIaEvalNormalizedCalibrated,
    criterionFitScore: w.predCriterionFitScore,
  }
}

/**
 * MAE CV TRULY honesta da Nota Prevista (expected_score).
 *
 * Diferente do `model.cvMAE` interno do RidgeCV — que é otimista porque (a) o
 * StandardScaler/imputer são fitados em TODAS as rotuladas antes do split do CV
 * e (b) as features de perfil (criterionFit, tag-overlaps, IA(n) calibrado) são
 * computadas uma vez com o perfil+pesos fitados em todas as rotuladas, então a
 * fold held-out já "viu" o próprio rótulo via feature — aqui o perfil de gosto e
 * os pesos auto-inferidos são RECOMPUTADOS dentro de cada fold só com o treino
 * do fold, e o predictor (com seu próprio pré-processamento) é re-treinado por
 * fold. Tipicamente fica ~0.03-0.05 acima do cvMAE vazado.
 *
 * Resíduo conhecido: o offset de bias (categoryScoresCalibrated) é mantido fixo
 * (é offset de atributo da Fase 1.5, não derivado de user_score por obra).
 *
 * Retorna null quando treino < 30 (CV instável) ou tudo vira stub.
 */
function computeHonestExpectedCvMae(
  trainSet: WorkComputed[],
  baseWeights: ScoreWeight[],
  scoreWeightsAuto: boolean,
  includeQuality: boolean,
  k = 5,
  seed = 42,
  /** Tags declaradas (exógenas) — mescladas no perfil de cada fold sem leak. */
  declared: DeclaredTagPref[] = [],
  /** Modo dos níveis: o bloco de atributos são os indicadores; Nota da IA e Alinhamento de Critérios constantes. */
  levelMode = false,
): { mae: number | null; rmse: number | null } {
  const n = trainSet.length
  if (n < 30) return { mae: null, rmse: null }

  const idx = Array.from({ length: n }, (_, i) => i)
  let state = seed
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[idx[i], idx[j]] = [idx[j], idx[i]]
  }
  // Mesmo critério de folds do trainExpectedPredictor: k FIXO (era LOOCV abaixo de 50).
  // Este é o laço EXTERNO da CV aninhada — cada fold re-infere pesos, reconstrói o perfil
  // e re-treina o Ridge. Com LOOCV e 40 rótulos isso era 40 dessas cascatas por recalc.
  const effK = Math.max(2, Math.min(k, n))
  const folds: number[][] = Array.from({ length: effK }, () => [])
  idx.forEach((v, i) => folds[i % effK].push(v))

  const knownSlugs = new Set<string>(CRITERION_SLUGS as readonly string[])
  const currentWeights: CurrentWeight[] = baseWeights
    .filter((w): w is ScoreWeight & { slug: CriterionSlug } => knownSlugs.has(w.slug))
    .map((w) => ({ slug: w.slug as CriterionSlug, weight: w.weight }))

  let absSum = 0
  let sqSum = 0
  let count = 0
  for (const fold of folds) {
    const testSet = new Set(fold)
    const trainWorks = trainSet.filter((_, i) => !testSet.has(i))
    const testWorks = fold.map((i) => trainSet[i])
    if (trainWorks.length < 20) continue

    // Pesos do fold: re-inferidos só do treino (se auto); senão usa os manuais. Modo dos níveis: a Nota
    // da IA é constante, então os pesos não entram em conta nenhuma (pula a inferência).
    let foldWeights = baseWeights
    if (scoreWeightsAuto && !levelMode) {
      const inf = inferScoreWeights(
        trainWorks.map((w) => ({
          workId: w.id,
          categoryScores: w.trainCategoryScores,
          userScore: w.userScore as number,
        })),
        currentWeights,
      )
      if (!inf.isStub) {
        const bySlug = new Map<string, number>(
          inf.suggestions.map((s) => [s.slug, s.suggestedWeight]),
        )
        foldWeights = baseWeights.map((w) => ({ ...w, weight: bySlug.get(w.slug) ?? w.weight }))
      }
    }

    // Perfil de gosto do fold: construído só do treino → sem leak na held-out.
    // As tags declaradas são EXÓGENAS (ditas pelo usuário, constantes entre folds,
    // não derivam de rótulo held-out) → incluí-las não vaza e torna o MAE honesto
    // refletir a feature que existe em produção.
    const profile = buildTasteProfileHeuristic(
      trainWorks.map((w) => ({
        id: w.id,
        title: "",
        userScore: w.userScore,
        ownAssessment: NO_OWN_ASSESSMENT,
        personalStatus: null,
        synopsis: null,
        categoryScores: w.trainCategoryScores,
        tags: w.tags,
      })),
      declared,
    )

    const buildInputV32 = (w: WorkComputed): ExpectedScoreInput => ({
      categoryScores: w.trainCategoryScoresCalibrated,
      iaEvalNormalized: normalizeGPT(calculateGPT(w.trainCategoryScoresCalibrated, foldWeights)),
      platformAvg: w.platformAvg,
      totalVotes: w.totalVotes,
      totalChapters: w.totalChapters,
      synopsisQuality: w.synopsisQuality,
      observationAdjustment: w.observationAdjustment,
      publicationStatus: w.publicationStatus,
      lovedTagOverlap: weightedTagOverlap(w.tags, profile.loved_tags),
      avoidedTagOverlap: weightedTagOverlap(w.tags, profile.avoided_tags),
      criterionFitScore: criterionAlignment(w.trainCategoryScoresCalibrated, profile.criterion_preferences),
      releaseAge: w.releaseAge,
      runLength: w.runLength,
      origin: w.origin,
      postScores: w.postScores,
    })
    const buildInput = (w: WorkComputed): ExpectedScoreInput =>
      levelMode
        ? { ...buildInputV32(w), iaEvalNormalized: LEVEL_IA_EVAL_CONSTANT, criterionFitScore: LEVEL_CRITERION_FIT_CONSTANT }
        : buildInputV32(w)

    const predictor = trainExpectedPredictor(
      trainWorks.map(buildInput),
      trainWorks.map((w) => w.userScore as number),
      includeQuality,
      false,
      levelMode ? LEVEL_MODEL_OPTIONS : {},
    )
    if (predictor.isStub) continue
    const preds = predictor.predict(testWorks.map(buildInput))
    for (let i = 0; i < testWorks.length; i++) {
      // O score entregue É o Ridge (calc aposentado da Prevista), então a CV mede ele.
      const d = preds[i].expected - (testWorks[i].userScore as number)
      absSum += Math.abs(d)
      sqSum += d * d
      count++
    }
  }
  return count > 0 ? { mae: absSum / count, rmse: Math.sqrt(sqSum / count) } : { mae: null, rmse: null }
}

/**
 * Reprocessa TODA a base:
 *   1. Calcula percentis de #Votos -> atualiza pseudo_votes_nota_m
 *   2. Calcula GPT.N, Nota.M, Cps.N para todos
 *   3. Treina o Ridge nos títulos com user_score e prediz a Nota Prevista para todos
 *   4. Mede as MAEs da Nota Prevista (in-sample e CV honesta)
 *   5. Alinhamento, Chance de gostar
 *   6. Bulk upsert em calculated_scores
 *   7. Persiste novo formula_config
 *
 * A Nota.Calc foi APOSENTADA (ver o bloco "Nota.Calc aposentada" em computeRecalc): este
 * recálculo não calcula nem grava mais `calc_score`, `mae_calc`, `rmse_calc` nem
 * `pseudo_votes_blend`. As colunas ficam no banco como legado.
 */
/**
 * Contexto de execução do recálculo. EXPLÍCITO (sem heurística de ambiente):
 *  - "next-runtime": Server Actions/páginas/gatilhos — usa leituras cacheadas
 *    (`unstable_cache`) e invalida o cache (`revalidatePath`/`revalidateTag`);
 *  - "headless": CLI/workers/scripts — usa leituras UNCACHED e PULA a invalidação
 *    de cache (não há request scope; `unstable_cache`/`revalidate*` lançariam
 *    "incrementalCache/static store missing"). Mesmo núcleo matemático e mesmas
 *    escritas funcionais nos dois caminhos.
 */
export type RecalculateExecutionContext = "next-runtime" | "headless"

export async function recalculateAll(ctx: RecalculateExecutionContext = "next-runtime") {
  const headless = ctx === "headless"
  // 🔴 Código canônico, ANTES de tudo: fora do Fly, contra a nuvem, só a ponta de origin/main
  // regrava o catálogo (server/recalc/code-guard.ts). O runner já recusa antes do job; esta é a
  // segunda linha, para qualquer caminho que chegue aqui.
  assertRecalcCodeAllowed()
  const supabase = createAdminClient()
  // 🔴 Contrato canônico (migration 202), ANTES de ler o catálogo: se o banco impõe um scoring que
  // não é o deste código, nada é calculado nem gravado (e `recalc_pending` fica de pé). O trigger
  // recusaria a escrita de qualquer jeito — aqui o checkout defasado descobre isso sem custo.
  await exigirContratoDeScoring(supabase)

  // Inferência ESTRUTURAL da nota por versão das mixed, ANTES de ler essas notas logo abaixo: as
  // linhas inferidas e a previsão mudam juntas, nesta execução. Falha macia (o recálculo segue, a
  // pendência fica) — ver server/editions/structural-inference-sync.ts.
  const editionInference = await reconcileStructuralInferenceForRecalc(supabase)

  // Offset de atributos (Fase 1.5) — carregado uma vez e aplicado on-read.
  const userId = await getCurrentUserId(supabase)
  const biasMap = await getBiasMap(userId, supabase)

  // L0+ (Bloco 2.1, Pago): incluiria as 8 features de qualidade no Ridge.
  // DESLIGADO: medição honesta mostrou que o estimador de qualidade via
  // sinopse/tags adiciona RUÍDO — MAE CV 0.63 vs baseline 0.54 (ver
  // plan-arquitetura-notas.md). A qualidade de execução não é prevísivel
  // pré-leitura a partir da mesma info que o modelo já tem. Infra (tabela,
  // estimador, backfill) mantida parada; reativar SÓ com um estimador
  // reviews-based (L0+ v2), flipando o flag abaixo.
  const L0_QUALITY_ENABLED = false
  // && curto-circuita: com o flag desligado, nem consulta o papel (isto roda em
  // contexto de fila, onde não há sessão).
  const includeQuality = L0_QUALITY_ENABLED && (await ensurePermission("consume_ai")).ok

  // 🔴 Os RÓTULOS que treinam o Ridge saem de `user_work_state`, não das colunas de `works`
  // (Fase B do desatrelamento). O select abaixo NÃO pede mais as colunas pessoais: elas eram
  // DESCARTADAS de qualquer jeito — `withOwnerLabels` sobrescreve TODAS as PERSONAL_COLUMNS
  // com as do dono, vindas do espelho, tenham vindo no select ou não. Pedi-las a `works` só
  // atrasaria o `DROP COLUMN`; o catálogo (id, status, capítulos, ano, tags…) continua aqui.
  //
  // `loadOwnerLabels` falha alto se os rótulos sumirem — porque um Ridge sem rótulos não
  // reclama: ele cai na média do treino e devolve 878 notas plausíveis e erradas.
  const [worksRes, weightsRes, configRes, tasteProfile, declaredTagPrefs, ownerLabels, artLabels, editionCtx] =
    await Promise.all([
      // 🔴 `.limit(2000)` NÃO é honrado — o PostgREST corta em 1000. Medido em 2026-09-08:
      // 1.010 obras ativas na nuvem, então 10 delas ficavam FORA do recalc: nunca entravam
      // no treino do Ridge nem recebiam nota nova, e a tela mostrava a nota velha sem nada
      // acusar. Paginado, o custo é +1 requisição por execução.
      //
      // 🔴 Em ORDEM CANÔNICA (por id): sem ela o recálculo sai diferente a cada UPDATE em
      // `works`, com os mesmos dados — ver `fetchRecalcWorks`.
      (async () => {
        const rows = await fetchRecalcWorks(supabase)
        return { data: rows, error: null as { message: string } | null }
      })(),
      supabase.from("score_weights").select("*").eq("is_active", true),
      supabase.from("formula_config").select("*").order("updated_at", { ascending: false }).limit(1),
      // 🔴 EXPLÍCITO, não "o corrente". O recalc roda em background, sem sessão — e até a
      // migration 147 havia UM perfil corrente no banco inteiro: um Assinante gerando o dele
      // derrubava o do dono, e este recalc treinaria o Ridge DELE com as loved_tags DELA.
      // Sem erro, sem log, 878 notas mudadas. Ver lib/ai-recommendation/taste-profile.ts.
      getOwnerUserId().then((id) => loadCurrentTasteProfile(id)),
      getDeclaredTagPreferences(supabase, { headless }),
      loadOwnerLabels(),
      // Rótulos de arte DO DONO — mesmo motivo do `getOwnerUserId` acima: sem sessão, resolver
      // pelo usuário corrente treinaria o estimador do catálogo no gosto de outra pessoa.
      getOwnerUserId().then((id) => loadArtLabels(id, supabase)),
      // Nota por EDIÇÃO das obras mixed (migs 213/214) + a edição padrão DO DONO — explícito, pelo
      // mesmo motivo do perfil acima: sem sessão, "o usuário corrente" seria o singleton por acaso.
      getOwnerUserId().then(async (id): Promise<RecalcEditionContext> => {
        const [rows, settings] = await Promise.all([fetchAllEditionScores(supabase), loadMixedEditionSettingsFor(id, supabase)])
        return { hideAdult: settings.hideAdult, rowsByWork: groupEditionRows(rows) }
      }),
    ])

  if (worksRes.error) throw new Error(worksRes.error.message)
  if (weightsRes.error) throw new Error(weightsRes.error.message)
  if (configRes.error) throw new Error(configRes.error.message)

  // A troca da fonte acontece AQUI, num lugar só: as colunas pessoais que vieram de `works`
  // são substituídas pelas do dono, lidas do espelho. Daqui pra baixo, o pipeline inteiro
  // (features, Ridge, chance, viés) continua vendo exatamente a mesma forma de sempre — é o
  // que permite exigir que as 882 `expected_score` saiam IDÊNTICAS.
  // 🔴 MODO DOS NÍVEIS (mig 233): a avaliação em vigor de cada obra entra no lugar dos atributos da v32.
  // Obra sem ela fica pendente (sem Prevista e sem Chance) — o carregador FALHA alto se uma obra vier
  // pela metade, em vez de completar.
  const levelsByWork = await loadCurrentLevels(supabase)
  const rawWorks = withOwnerLabels(worksRes.data as RawWork[], ownerLabels).map((raw) => ({
    ...raw,
    attribute_levels: levelsByWork.get(raw.id) ?? null,
  }))
  const works = rawWorks.map((raw) => buildWork(raw, biasMap, editionCtx, { levelMode: true }))

  // L0+ (Pago): pra obras SEM pós-leitura do user (não-lidas), preenche
  // postScores com a estimativa de qualidade da IA (ai_quality_predictions).
  // Só afeta as features de qualidade do expected_score (Nota.Pr usa meanPostScore,
  // que NÃO é tocado). Read works mantêm os valores reais do user.
  // Mapa work_id → qualidade estimada pela IA (todas as obras que tiverem).
  // Usado pra (1) preencher postScores das não-lidas e (2) o MAE CV honesto.
  const aiQualityByWork = new Map<string, Record<string, number>>()
  if (includeQuality) {
    const { data: qpred } = await supabase
      .from("ai_quality_predictions")
      .select("work_id, field, score")
    for (const r of (qpred ?? []) as Array<{ work_id: string; field: string; score: number | string }>) {
      const m = aiQualityByWork.get(r.work_id) ?? {}
      m[r.field] = Number(r.score)
      aiQualityByWork.set(r.work_id, m)
    }
    for (const w of works) {
      if (w.meanPostScore != null) continue // lida (tem pós-leitura real) — não sobrescreve
      const pred = aiQualityByWork.get(w.id)
      if (!pred) continue
      for (const field of POST_SCORE_FIELDS) {
        if (pred[field] != null) w.postScores[field] = pred[field]
      }
    }
  }
  const weights = weightsRes.data as ScoreWeight[]
  let config = (configRes.data?.[0] ?? null) as FormulaConfig | null

  if (!config) {
    const { data: insertedConfig, error: insertConfigError } = await supabase
      .from("formula_config")
      .insert({ formula_version: "v1" })
      .select("*")
      .limit(1)

    if (insertConfigError) throw new Error(insertConfigError.message)
    config = (insertedConfig?.[0] ?? null) as FormulaConfig | null
    if (!config) throw new Error("formula_config não encontrado")
  }

  if (works.length === 0) {
    return { recalculated: 0, calibration: null }
  }

  // Interesse efetivo (manual ⊕ previsto mais recente) por obra — feature do
  // Chance de gostar (Força 1 da Bússola). Chunk pra não estourar o limite do .in().
  const effectiveInterestByWork = new Map<string, string | null>()
  {
    const bestPred = new Map<string, { ver: number; q: string | null }>()
    const workIds = works.map((w) => w.id)
    const chunks: string[][] = []
    for (let i = 0; i < workIds.length; i += 150) chunks.push(workIds.slice(i, i + 150))
    const predResults = await Promise.all(
      chunks.map((chunk) =>
        supabase
          .from("synopsis_quality_predictions")
          .select("work_id, predicted_quality, prompt_version")
          .in("work_id", chunk),
      ),
    )
    for (const res of predResults) {
      for (const r of (res.data ?? []) as Array<{ work_id: string; predicted_quality: string | null; prompt_version: string | null }>) {
        const m = (r.prompt_version ?? "").match(/(\d+)/)
        const ver = m ? parseInt(m[1], 10) : -1
        const prev = bestPred.get(r.work_id)
        if (!prev || ver > prev.ver) bestPred.set(r.work_id, { ver, q: r.predicted_quality ?? null })
      }
    }
    for (const w of works) {
      effectiveInterestByWork.set(w.id, w.synopsisQuality ?? bestPred.get(w.id)?.q ?? null)
    }
  }

  const {
    rows, pseudoVotesNotaM, gptMean, gptClampHits, gptClampHitRate,
    gptNegativeActivations, negativeActivationRate, inferenceSnapshot,
    maeExpected, rmseExpected, maeExpectedBaseline, cvMaeExpected, expectedPredictor,
    cvSig, oofBucketBreakdown, chanceSigma, honestExpectedCvRmse,
  } = computeRecalc({ works, weights, config, tasteProfile, declaredTagPrefs, includeQuality, aiQualityByWork, effectiveInterestByWork, levelMode: true })

  // ---------- 6b) Estimativa de arte ----------
  // 🔴 FORA do `computeRecalc` de propósito: a arte NÃO entra em nenhuma nota (plugada no
  // Ridge dá ΔMAE −0,005, com IC excluindo o +0,007 teórico — ela é 1/7 do `user_score`, logo
  // entra com a variância dividida por 49). O que ela é: critério de ORDENAÇÃO e FILTRO, e
  // `computeRecalc` tem 14 chamadores que não têm por que carregar este passo.
  //
  // Barato aqui porque a metade cara já foi paga na escrita: `works.art_signal` traz 6 números
  // por obra, e o digest — que é parte do que torna `works` cara de ler — fica fora do select.
  const artResult = computeArtForCatalog(
    rawWorks.map((raw) => ({
      id: raw.id,
      signal: parseArtSignal(raw.art_signal),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tagSlugs: (raw.work_tags ?? []).map((wt: any) => wt?.tags?.slug).filter(Boolean) as string[],
      label: artLabels.get(raw.id) ?? null,
    })),
  )
  // Linha NOVA em vez de mutação: `rows` segue indo intacta pro espelho per-user, que tem
  // allowlist própria de colunas — e a arte é catálogo, não estado pessoal.
  const rowsComArte = rows.map((row) => ({
    ...row,
    art_estimate: artResult.get(row.work_id as string)?.estimate ?? null,
    art_percentile: artResult.get(row.work_id as string)?.percentile ?? null,
  }))

  const { error: upsertErr } = await supabase
    .from("calculated_scores")
    .upsert(rowsComArte, { onConflict: "work_id" })
  if (upsertErr) throw new Error(upsertErr.message)

  // 🔴 Nada misturado: toda linha de `calculated_scores` que este recálculo NÃO cobriu (obra arquivada,
  // por exemplo) ainda carrega a Prevista/Chance da v32. Ela passa a "sem previsão" pelo contrato dos
  // níveis — upsert (o trigger da 202 aceita) só das colunas de previsão; o resto da linha fica.
  await clearPredictionsOutsideRecalc(supabase, new Set(rows.map((r) => r.work_id as string)))

  // A régua do Veredito na Prioridade (migration 193). Medida sobre o CATÁLOGO,
  // porque é isso que a torna a mesma em toda tela — derivar das linhas visíveis
  // faria a obra ter Prioridades diferentes conforme o filtro.
  //
  // ⚠️ O veredito NÃO é reescrito por este recalc (ele é pago e roda à parte), então
  // vem do banco. É uma coluna, ~1000 linhas: alguns KB contra os 5,3 MB que este
  // recalc já lê.
  const verdictScale = await measureVerdictScale(supabase, rows)

  // FATIA 2b — os scores DERIVADOS ganham dono. `calculated_scores` não tem `user_id`, então a
  // Nota Prevista que está lá é a do DONO — e hoje ela aparece pra Leitora como se fosse dela
  // ("você vai gostar 8,6 disso" é a previsão do gosto DELE).
  //
  // Mesmo dual-write das Fatias 1 e 2a: escreve nas duas. `calculated_scores` segue sendo a
  // fonte do dono durante a transição (ele é imune); `user_calculated_scores` serve os outros.
  const scoreMirror = await mirrorOwnerScores(ownerLabels.ownerId, rows)
  if (scoreMirror.error) throw new Error(scoreMirror.error)

  // Atualiza calculated_scores.confidence como pass-through da
  // ai_evaluations.confidence mais recente. Função criada na migration 022.
  // Falha aqui não invalida o resto do recalculate.
  const { error: confidenceErr } = await supabase.rpc("refresh_calculated_scores_confidence")
  if (confidenceErr) {
    console.warn("[recalculateAll] refresh_calculated_scores_confidence falhou:", confidenceErr.message)
  }

  // ---------- 7) Persistir novo formula_config ----------
  const { error: configUpdateErr } = await supabase
    .from("formula_config")
    .update({
      // Ramo legado removido — mae/rmse_predicted, distance_p95, stacker e
      // ridge_coefficients zerados (serão dropados em migration de follow-up).
      // `mae_calc`, `rmse_calc` e `pseudo_votes_blend` NÃO são mais gravados: eram da
      // Nota.Calc, aposentada. As colunas guardam o último valor, como legado.
      mae_predicted: null,
      rmse_predicted: null,
      pseudo_votes_nota_m: pseudoVotesNotaM,
      // Centro da amplificação GPT.N (média do GPT cru deste recalc). Reusado
      // como `center` em normalizeGPT nos caminhos single-work.
      gpt_mean: gptMean,
      // A régua do Veredito. NULL quando não há dispersão pra medir — e aí o
      // veredito não ajusta nada, que é o lado seguro (ver decision.ts).
      verdict_mean: verdictScale?.mean ?? null,
      verdict_std: verdictScale?.sd ?? null,
      expected_std: verdictScale?.expectedSd ?? null,
      gpt_clamp_hit_rate: gptClampHitRate,
      negative_activation_rate: negativeActivationRate,
      distance_p95: null,
      stacker_coefficients: null,
      ridge_coefficients: null,
      score_weights_inferred: inferenceSnapshot && !inferenceSnapshot.isStub
        ? {
            suggestions: inferenceSnapshot.suggestions,
            trainSize: inferenceSnapshot.trainSize,
            alpha: inferenceSnapshot.alpha,
            cvMAE: inferenceSnapshot.cvMAE,
          }
        : null,
      mae_expected: maeExpected,
      rmse_expected: rmseExpected,
      mae_expected_baseline: maeExpectedBaseline,
      cv_mae_expected_stage1: cvMaeExpected,
      // Sem treino sequencial: stage2 cvMAE não existe mais; valor de baseline
      // serve de proxy de "quanto o modelo erra sem qualidade" no painel.
      cv_mae_expected_stage2: null,
      expected_stage2_train_size: expectedPredictor.isStub
        ? null
        : expectedPredictor.trainWithPostScores,
      expected_ridge_coefficients: expectedPredictor.isStub
        ? null
        : {
            featureNames: expectedPredictor.featureNames,
            coefficients: expectedPredictor.model.coefficients,
            // `calcBlendWeight` deixou de ser gravado: a Prevista é o Ridge puro (sem blend
            // com calc). Linhas antigas o mantêm no JSON, e nada o lê.
            // Assinatura dos inputs da nested-CV (quick-win Q): pula o recompute
            // de ~550ms quando as obras rotuladas não mudaram entre recalcs.
            cvSig: cvSig ?? undefined,
            // Modo dos níveis: a RMSE honesta (reuso junto da assinatura) e o σ que a Chance E usou.
            cvRmse: honestExpectedCvRmse ?? undefined,
            chanceSigma: chanceSigma ?? undefined,
            // MAE por faixa OUT-OF-FOLD (diagnóstico honesto do painel). Fica aqui
            // pra não exigir migration de coluna nova no caminho crítico do recalc.
            oofBucketBreakdown: oofBucketBreakdown ?? undefined,
          },
      last_recalculated_at: new Date().toISOString(),
      // Limpa a pendência (migration 096) NO MESMO update — corta 1 round-trip
      // (~450ms no DB remoto) vs o UPDATE separado anterior. 096 está aplicada
      // (recalc_pending é lido pela fila/sonda). Race conhecido e benigno: uma
      // edição entre o load das obras e este UPDATE perde o flag até o próximo
      // trigger (single-user, janela de segundos; a próxima edição re-arma).
      // 🔴 Exceção: a inferência estrutural por versão ficou devendo (erro parcial ou total) ⇒ a
      // pendência FICA, com a janela de 1h reiniciada — ver `recalcPendingAfter`.
      ...recalcPendingAfter(editionInference, new Date().toISOString()),
    })
    .eq("id", config.id)
  if (configUpdateErr) throw new Error(configUpdateErr.message)

  // Snapshot histórico — append-only. Falha aqui não invalida o recálculo;
  // só perde uma entrada do gráfico de tendência.
  // Deriva do slot 3: quanto de `fantasy` já é avaliação real e quanto ainda é o seed da 197.
  // Falha aqui não invalida o recálculo — é observabilidade; perde-se uma linha da série.
  let drift: Awaited<ReturnType<typeof readFantasyDrift>> | null = null
  try {
    drift = await readFantasyDrift(supabase)
  } catch (e) {
    console.warn("[recalculateAll] fantasy-drift falhou:", (e as Error).message)
  }

  const { error: historyErr } = await supabase.from("calibration_history").insert({
    formula_version: config.formula_version,
    stacker_enabled: false,
    mae_loocv_stacker: null,
    mae_final: null,
    // `mae_calc` não é mais medida (Nota.Calc aposentada) — a coluna fica NULL nas linhas novas.
    mae_predicted: null,
    mae_expected: maeExpected,
    cv_mae_expected: cvMaeExpected,
    train_size: expectedPredictor.trainSize,
    total_works: works.length,
    stacker_coefficients: null,
    fantasy_real_count: drift?.real ?? null,
    fantasy_legacy_copy_count: drift?.legacy ?? null,
    fantasy_real_ratio: drift?.ratio ?? null,
    scoring_criteria_signature: scoringCriteriaSignature(),
  })
  if (historyErr) {
    console.warn("[recalculateAll] calibration_history insert falhou:", historyErr.message)
  }

  // Invalidação de cache só faz sentido (e só funciona) no runtime do Next.
  // Headless (CLI) não tem request scope ⇒ pular (senão lança "static store
  // missing"). O recálculo em si — escritas + limpeza de recalc_pending — já
  // ocorreu acima; o cache do app revalida no próximo page-load/gatilho normal.
  if (!headless) {
    revalidatePath("/catalog")
    revalidatePath("/ranking")
    revalidatePath("/curation/settings")
    revalidatePath("/")
    revalidateTag("score-color-thresholds", "max")
    revalidateTag("low-coverage", "max")
  }

  return {
    recalculated: works.length,
    // O que a inferência estrutural por versão fez nesta execução — erro parcial aparece aqui, não só no log.
    editionInference,
    diagnostics: {
      gptClampHits,
      gptClampHitRate,
      negativeActivationCounts: gptNegativeActivations,
      negativeActivationRate,
    },
    calibration: {
      // Campos do ramo legado (Nota.Pr/Final/stacker) zerados — a Nota Prevista
      // agora é o expected_score. Mantidos na shape pra não quebrar consumidores.
      trainSize: expectedPredictor.trainSize,
      isStub: expectedPredictor.isStub,
      alpha: expectedPredictor.model.alpha,
      cvMAE: expectedPredictor.model.cvMAE,
      cvRMSE: expectedPredictor.model.cvRMSE,
      maePredicted: null,
      maeFinal: null,
      maeExpected,
      maeExpectedBaseline,
      rmsePredicted: null,
      rmseFinal: null,
      rmseExpected,
      expectedIsStub: expectedPredictor.isStub,
      expectedTrainSize: expectedPredictor.trainSize,
      expectedTrainWithPostScores: expectedPredictor.trainWithPostScores,
      expectedFeatureNames: expectedPredictor.featureNames,
      expectedCoefficients: expectedPredictor.model.coefficients,
      // cvMAE INTERNO do RidgeCV (só seleção de α por fold) — otimista/vazado.
      // Mantido pra diagnóstico; NÃO usar como vitrine.
      expectedCvMAE: expectedPredictor.model.cvMAE,
      // MAE CV HONESTA (mesmo número da headline cv_mae_expected_stage1):
      // nested-CV (Free) ou held-out com qualidade estimada (Pago). É a que o
      // toast/UI deve reportar. NULL em fallback/stub.
      expectedHonestCvMAE: cvMaeExpected,
      expectedBaselineIndices: expectedPredictor.baselineIndices,
      expectedQualityIndices: expectedPredictor.qualityIndices,
      pseudoVotesNotaM,
      featureNames: expectedPredictor.featureNames,
      coefficients: expectedPredictor.model.coefficients,
      stacker: null,
    },
  }
}

/**
 * As linhas de `calculated_scores` fora do recálculo ficam "sem previsão" pelo contrato dos níveis.
 * Paginado (o catálogo passa de 1000) e em lotes; só as colunas de PREVISÃO entram no upsert.
 */
async function clearPredictionsOutsideRecalc(supabase: ReturnType<typeof createAdminClient>, covered: Set<string>) {
  const existentes = await fetchAllRows<{ work_id: string; scoring_contract: string | null; expected_score: number | null; chance_score: number | null }>(
    () => supabase.from("calculated_scores").select("work_id, scoring_contract, expected_score, chance_score"),
    { orderBy: ["work_id"], label: "calculated_scores (limpeza)" },
  )
  const sobrando = existentes.filter(
    (r) => !covered.has(r.work_id) && (r.scoring_contract !== LEVEL_SCORING_CONTRACT || r.expected_score != null || r.chance_score != null),
  )
  for (let i = 0; i < sobrando.length; i += 200) {
    const lote = sobrando.slice(i, i + 200).map((r) => ({
      work_id: r.work_id,
      expected_score: null,
      expected_baseline: null,
      expected_quality_adj: null,
      expected_is_stub: true,
      expected_edition: null,
      expected_by_edition: null,
      expected_explanation: null,
      chance_score: null,
      chance_is_stub: true,
      scoring_contract: LEVEL_SCORING_CONTRACT,
    }))
    const { error } = await supabase.from("calculated_scores").upsert(lote, { onConflict: "work_id" })
    if (error) throw new Error(`calculated_scores (limpeza): ${error.message}`)
  }
}

/** FNV-1a 32-bit → string curta. Determinístico, sem deps. */
/**
 * Mede a régua do Veredito (média/σ do `alignment_score` no catálogo + σ da Nota
 * Prevista recém-calculada) para `formula_config`.
 *
 * ⚠️ O σ da Prevista sai das linhas que ACABARAM de ser calculadas, e não de uma
 * segunda leitura: elas são a verdade deste recalc, e reler devolveria o estado
 * anterior em qualquer corrida concorrente.
 *
 * ⚠️ Paginado: `select` corta em 1000 linhas sem avisar, e o catálogo já passa de
 * 980 — a 1001ª obra sairia da régua em silêncio, deslocando média e σ.
 *
 * Falha de leitura devolve `null` (a régua fica nula ⇒ o veredito não ajusta),
 * nunca uma régua parcial: meia amostra dá um centro errado, e centro errado é
 * exatamente o defeito que esta régua existe para corrigir.
 */
async function measureVerdictScale(
  supabase: ReturnType<typeof createAdminClient>,
  rows: Array<{ work_id: string; expected_score: number | null }>,
): Promise<VerdictScale | null> {
  const PAGE = 1000
  const alignmentByWork = new Map<string, number>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("calculated_scores")
      .select("work_id, alignment_score")
      .not("alignment_score", "is", null)
      .order("work_id", { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) {
      console.warn("[recalculateAll] régua do veredito não medida:", error.message)
      return null
    }
    if (!data?.length) break
    for (const r of data as Array<{ work_id: string; alignment_score: number | null }>) {
      if (r.alignment_score != null) alignmentByWork.set(r.work_id, Number(r.alignment_score))
    }
    if (data.length < PAGE) break
  }

  return computeVerdictScale(
    rows.map((r) => ({
      expected: r.expected_score,
      alignment: alignmentByWork.get(r.work_id) ?? null,
    })),
  )
}

function hashString(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

function stableMap(o: Record<string, unknown> | null | undefined): string {
  if (!o) return ""
  return Object.keys(o).sort().map((k) => `${k}=${o[k]}`).join(",")
}

/**
 * Assinatura FIEL dos inputs da nested-CV honesta (computeHonestExpectedCvMae).
 * A MAE honesta depende SÓ das obras ROTULADAS (ordem + label + features que a CV
 * usa) + pesos-base + flag auto + tags declaradas. Edição de obra NÃO
 * rotulada (a comum) não muda nada disso ⇒ assinatura idêntica ⇒ reusa a MAE
 * persistida e pula os ~550ms da nested-CV. Quando uma obra rotulada (ou os votos
 * globais, via platformAvg) muda, a assinatura muda e a CV recomputa.
 */
function cvInputSignature(
  trainSet: WorkComputed[],
  weights: ScoreWeight[],
  scoreWeightsAuto: boolean,
  declared: DeclaredTagPref[],
  levelMode = false,
): string {
  const head = [
    ...(levelMode ? [`modo:${LEVEL_SCORING_CONTRACT}`] : []),
    `auto:${scoreWeightsAuto}`,
    `w:${weights.map((w) => `${w.slug}=${w.weight}`).sort().join("|")}`,
    `decl:${JSON.stringify(declared)}`,
  ]
  const body = trainSet.map((w) =>
    [
      w.id, w.userScore, stableMap(w.trainCategoryScores), stableMap(w.trainCategoryScoresCalibrated),
      w.platformAvg, w.totalVotes, w.totalChapters, w.synopsisQuality, w.observationAdjustment,
      w.publicationStatus, w.releaseAge, w.runLength, w.origin,
      stableMap(w.postScores as Record<string, unknown>),
      w.tags.map((t) => `${t.name}/${t.group ?? ""}`).sort().join(";"),
    ].join("~"),
  )
  return hashString([...head, ...body].join("\n"))
}

export interface RecalcComputeInput {
  works: WorkComputed[]
  weights: ScoreWeight[]
  config: FormulaConfig
  tasteProfile: Awaited<ReturnType<typeof loadCurrentTasteProfile>>
  declaredTagPrefs: DeclaredTagPref[]
  includeQuality: boolean
  aiQualityByWork: Map<string, Record<string, number>>
  /** Interesse efetivo (manual ⊕ previsto) por obra — feature do Chance (Força 1). */
  effectiveInterestByWork?: Map<string, string | null>
  /** Pula a nested-CV honesta (cara). Usado no diagnóstico leave-one-out. */
  fast?: boolean
  /**
   * 🔴 MODO DOS NÍVEIS (contrato `n15-niveis-b1-v1`, mig 233). Os dois recálculos de produção ligam;
   * desligado é o caminho antigo da v32, mantido só para os testes dele e para o plano de volta.
   * As obras precisam ter sido construídas com `buildWork(…, { levelMode: true })`.
   */
  levelMode?: boolean
}

/**
 * Núcleo PURO do recálculo (sem I/O — não lê nem escreve no banco). Recebe os
 * dados já carregados e devolve as linhas de calculated_scores + os agregados
 * pra formula_config. Extraído de recalculateAll pra testabilidade e pro
 * diagnóstico de blast radius (recomputar com 1 obra perturbada, em memória).
 */
export function computeRecalc(input: RecalcComputeInput) {
  // 🔴 ANTES de qualquer conta: a Nota.IA sai dos pesos do BANCO e o Ridge da lista do CÓDIGO.
  // Se os dois conjuntos divergirem, esta rodada seria metade de cada contrato — ver
  // `lib/calculations/scoring-contract.ts`. Aqui, e não em `recalculateAll`, porque este é o
  // ponto por onde passam OS DOIS caminhos de recálculo (o do dono e o per-usuário).
  // No modo dos níveis a Nota.IA não existe (aposentada): `score_weights` não entra em conta nenhuma,
  // e o contrato que vale é o dos níveis (preflight `exigirContratoDeScoring` + trigger da 202).
  if (!input.levelMode) {
    const contrato = conferirContratoDoCalculo(input.weights)
    if (!contrato.ok) throw new Error(mensagemDeContratoQuebrado(contrato))
  }

  const { works, weights, config, tasteProfile, declaredTagPrefs, includeQuality, aiQualityByWork, effectiveInterestByWork = new Map<string, string | null>(), fast = false, levelMode = false } = input
  const modelOpts = levelMode ? LEVEL_MODEL_OPTIONS : {}

  // ---------- 1) Percentis de votos -> pseudo_votes_nota_m ----------
  // Calculamos cedo pra usar nas demais etapas
  const interimCalibration = computeCalibration(
    works.map((w) => ({
      workId: w.id,
      userScore: w.userScore,
      calcScore: null,
      predictedScore: null,
      finalScore: null,
      totalVotes: w.totalVotes,
    }))
  )

  // pseudo_votes pode ser null se houver <5 works com votos. Esse caso é
  // extremamente improvável em produção, mas mantém defaults sanos pra não
  // quebrar o pooling bayesiano da Nota.M. (`pseudoVotesBlend`, o outro número que
  // `computeCalibration` devolve, era só da Nota.Calc — aposentada — e não é mais usado.)
  const pseudoVotesNotaM = interimCalibration.pseudoVotesNotaM ?? 1000

  // ---------- 1b) Pesos automáticos (opcional) ----------
  // Quando config.score_weights_auto = true (default desde migration 069),
  // inferimos pesos via Ridge sobre os 9 critérios contra user_score e
  // usamos no lugar dos manuais persistidos em score_weights. Pesos manuais
  // ficam preservados na tabela como fallback. Inferência cai pra os manuais
  // automaticamente quando treino < 20 (isStub).
  let effectiveWeights: ScoreWeight[] = weights
  let inferenceSnapshot: WeightInferenceResult | null = null
  if (config.score_weights_auto && !levelMode) {
    const inferenceInputs: WeightInferenceInput[] = works
      .filter((w) => w.userScore != null)
      .map((w) => ({
        workId: w.id,
        categoryScores: w.trainCategoryScores,
        userScore: w.userScore as number,
      }))
    const knownSlugs = new Set<string>(CRITERION_SLUGS as readonly string[])
    const currentWeights: CurrentWeight[] = weights
      .filter((w): w is ScoreWeight & { slug: CriterionSlug } => knownSlugs.has(w.slug))
      .map((w) => ({ slug: w.slug as CriterionSlug, weight: w.weight }))
    inferenceSnapshot = inferScoreWeights(inferenceInputs, currentWeights)
    if (!inferenceSnapshot.isStub) {
      const weightBySlug = new Map<string, number>(
        inferenceSnapshot.suggestions.map((s) => [s.slug, s.suggestedWeight]),
      )
      effectiveWeights = weights.map((w) => ({
        ...w,
        weight: weightBySlug.get(w.slug) ?? w.weight,
      }))
    }
  }

  // ---------- 2) GPT, GPT.N, Cps.N, Nota.M ----------
  let gptClampHits = 0
  const gptNegativeActivations: Record<string, number> = {}
  // Pass 1: GPT cru de todas — precisamos da média do catálogo antes de normalizar.
  let gptRawSum = 0
  for (const w of works) {
    if (levelMode) {
      // Nota.IA aposentada no modo dos níveis: constante (zero informação no Ridge, como no teste).
      w.iaEvalRaw = 0
      w.chaptersNormalized = normalizeChapters(w.totalChapters)
      continue
    }
    const { value, diagnostics } = calculateGPTWithDiagnostics(w.categoryScores, effectiveWeights)
    w.iaEvalRaw = value
    gptRawSum += value
    w.chaptersNormalized = normalizeChapters(w.totalChapters)
    if (diagnostics.clampHit) gptClampHits += 1
    for (const [slug, activated] of Object.entries(diagnostics.negativeActivations)) {
      if (!activated) continue
      gptNegativeActivations[slug] = (gptNegativeActivations[slug] ?? 0) + 1
    }
  }
  // Centro da amplificação = média do GPT cru do catálogo (não o fixo 5). Remove
  // o viés sistemático que centrar em 5 introduzia (ver normalizeGPT). Persistido
  // em formula_config.gpt_mean e reusado nos caminhos single-work.
  const gptMean = works.length > 0 ? gptRawSum / works.length : 5
  // Pass 2: normaliza GPT.N com o centro do catálogo.
  for (const w of works) {
    if (levelMode) {
      w.iaEvalNormalized = LEVEL_IA_EVAL_CONSTANT
      w.iaEvalNormalizedCalibrated = LEVEL_IA_EVAL_CONSTANT
      w.predIaEvalNormalizedCalibrated = LEVEL_IA_EVAL_CONSTANT
      w.trainIaEvalNormalizedCalibrated = LEVEL_IA_EVAL_CONSTANT
      w.criterionFitScore = LEVEL_CRITERION_FIT_CONSTANT
      w.predCriterionFitScore = LEVEL_CRITERION_FIT_CONSTANT
      w.trainCriterionFitScore = LEVEL_CRITERION_FIT_CONSTANT
      continue
    }
    w.iaEvalNormalized = normalizeGPT(w.iaEvalRaw, gptMean)
    // Versão calibrada do mesmo agregado, só pra feature do Ridge. Mantida em
    // center=5 — é indiferente, pois o StandardScaler do Ridge remove centro/escala.
    w.iaEvalNormalizedCalibrated = normalizeGPT(
      calculateGPT(w.categoryScoresCalibrated, effectiveWeights),
    )
    w.predIaEvalNormalizedCalibrated =
      w.predictionCategoryScoresCalibrated === w.categoryScoresCalibrated
        ? w.iaEvalNormalizedCalibrated
        : normalizeGPT(calculateGPT(w.predictionCategoryScoresCalibrated, effectiveWeights))
    w.trainIaEvalNormalizedCalibrated =
      w.trainCategoryScoresCalibrated === w.categoryScoresCalibrated
        ? w.iaEvalNormalizedCalibrated
        : normalizeGPT(calculateGPT(w.trainCategoryScoresCalibrated, effectiveWeights))
  }

  // Global mean precisa dos platform_avg de todos. Calcular em 2 passes:
  // pass 1: platform_avg "local" (prior = 8.0 default), só pra ter algo
  const tempGlobalMean = 8.0
  for (const w of works) {
    w.platformAvg = calculatePlatformAvg(w.platformRatings, tempGlobalMean, pseudoVotesNotaM)
  }
  // pass 2: usar a média desses como prior real
  const realGlobalMean = computeGlobalPlatformMean(
    works.map((w) => w.platformAvg).filter((v): v is number => v != null)
  )
  for (const w of works) {
    w.platformAvg = calculatePlatformAvg(w.platformRatings, realGlobalMean, pseudoVotesNotaM)
  }

  // ---------- 2b) Perfil efetivo: persistido ⊕ tags declaradas ----------
  // O perfil persistido (heurístico/LLM) é mesclado com as preferências de tag
  // DECLARADAS (amo/evito) via prior com encolhimento (λ=n/(n+k)). Aplicado
  // AQUI (não na geração do perfil) pra as declarações valerem já no próximo
  // recalc, mesmo com o perfil persistido defasado. Idempotente. Item A.
  const ratedTagCounts = buildRatedTagCounts(works.filter((w) => w.userScore != null))
  const baseProfile: TasteProfilePayload = tasteProfile && !tasteProfile.is_stub
    ? tasteProfile.profile
    : {
        loved_tags: [],
        avoided_tags: [],
        loved_themes: [],
        avoided_themes: [],
        criterion_preferences: {},
        narrative_patterns: [],
        summary: "",
      }
  const mergedProfile = mergeDeclaredTagPreferences(baseProfile, declaredTagPrefs, ratedTagCounts)
  // Sem sinal (loved/avoided/prefs vazios) → trata como null (comportamento legado).
  const effectiveProfile: TasteProfilePayload | null =
    mergedProfile.loved_tags.length ||
    mergedProfile.avoided_tags.length ||
    Object.keys(mergedProfile.criterion_preferences).length
      ? mergedProfile
      : null

  // Features derivadas do perfil efetivo pro Ridge. Perfil sem sinal → ficam null
  // e o MedianImputer lida no pipeline. Mesmo perfil usado em personal_fit (5b).
  if (effectiveProfile) {
    for (const w of works) {
      w.lovedTagOverlap = weightedTagOverlap(w.tags, effectiveProfile.loved_tags)
      w.avoidedTagOverlap = weightedTagOverlap(w.tags, effectiveProfile.avoided_tags)
      if (levelMode) {
        // O Alinhamento de Critérios lia faixas 0–10 da v32: sai do modelo (constante), como no teste.
        w.criterionFitScore = LEVEL_CRITERION_FIT_CONSTANT
        w.predCriterionFitScore = LEVEL_CRITERION_FIT_CONSTANT
        w.trainCriterionFitScore = LEVEL_CRITERION_FIT_CONSTANT
        continue
      }
      w.criterionFitScore = criterionAlignment(w.categoryScoresCalibrated, effectiveProfile.criterion_preferences)
      w.predCriterionFitScore =
        w.predictionCategoryScoresCalibrated === w.categoryScoresCalibrated
          ? w.criterionFitScore
          : criterionAlignment(w.predictionCategoryScoresCalibrated, effectiveProfile.criterion_preferences)
      w.trainCriterionFitScore =
        w.trainCategoryScoresCalibrated === w.categoryScoresCalibrated
          ? w.criterionFitScore
          : criterionAlignment(w.trainCategoryScoresCalibrated, effectiveProfile.criterion_preferences)
    }
  }

  // ---------- 3) Conjunto de treino (obras com user_score) ----------
  // O ramo legado (Nota.Pr/Nota.Final/stacker/kNN) foi removido — a Nota Prevista
  // é o expected_score (single Ridge; o blend com Nota.Calc foi aposentado). Mantemos só trainSet
  // e trainTargets, que alimentam o expected.
  // Modo dos níveis: só treina quem TEM avaliação válida em vigor (obra pendente com nota fica fora — sem
  // nível não há o que ensinar ao modelo, e preencher com a v32 seria misturar as duas réguas).
  const trainSet = works.filter((w) => w.userScore != null && (!levelMode || w.hasLevels))
  const trainTargets = trainSet.map((w) => w.userScore as number)

  // ---------- 3c) Nota Prevista: expected_score (single Ridge + decomposição) ----------
  // UM Ridge com 22 features (14 baseline + 8 quality granulares + Status one-hot)
  // treinado conjuntamente contra user_score. Decomposição "baseline + quality"
  // é computada pós-hoc via atribuição linear (intercept + Σ coef × x por grupo).
  // Mantém precisão do legacy (ratio ~0.98×) E dá interpretabilidade da
  // contribuição de cada axis pra o waterfall.
  const expectedTrainInputs = levelMode
    ? trainSet.map((w) => levelExpectedInput(w, w.trainCategoryScoresCalibrated))
    : trainSet.map(buildExpectedTrainInput)
  // Treino com o mapa da edição LIDA (ou o legado, se desconhecida); previsão com o da edição padrão.
  const expectedAllInputs = levelMode
    ? works.map((w) => levelExpectedInput(w, w.predictionCategoryScoresCalibrated))
    : works.map(buildExpectedPredictionInput)
  const expectedPredictor = trainExpectedPredictor(expectedTrainInputs, trainTargets, includeQuality, false, modelOpts)
  const expectedPredictions = expectedPredictor.predict(expectedAllInputs)
  // A justificativa de cada previsão: a MESMA conta, parcela por parcela (ver `explain`).
  const expectedExplanations = expectedPredictor.explain(expectedAllInputs)

  // ---------- 3d) MAE CV HONESTA (e, no modo dos níveis, o σ da Chance) ----------
  // Headline "Precisão da previsão". Free: nested-CV TRULY honesta (perfil+pesos recomputados por fold
  // — sem o leak do model.cvMAE interno). Pago: MAE CV held-out com qualidade estimada pela IA (não-
  // circular), mais abaixo. Ambos caem pro model.cvMAE se o honesto não rodar (treino pequeno/erro).
  // Calculada AQUI (antes da Chance) porque, no modo dos níveis, a Chance E sai do erro dela (σ).
  let honestExpectedCvMae: number | null = null
  let honestExpectedCvRmse: number | null = null
  // Assinatura dos inputs do CV (cara). Calculada quando o CV é elegível pra (a) decidir reuso e
  // (b) persistir pro próximo recalc. Custo ~ms. O modo entra na assinatura: a CV da v32 nunca é
  // reaproveitada como se fosse a dos níveis.
  const cvSig =
    !expectedPredictor.isStub && !includeQuality
      ? cvInputSignature(trainSet, weights, config.score_weights_auto ?? false, declaredTagPrefs, levelMode)
      : null
  if (!fast && !expectedPredictor.isStub && !includeQuality) {
    const prevSig = config.expected_ridge_coefficients?.cvSig
    const prevMae = config.cv_mae_expected_stage1
    const prevRmse = (config.expected_ridge_coefficients as { cvRmse?: number } | null | undefined)?.cvRmse ?? null
    if (cvSig != null && prevSig === cvSig && prevMae != null && (!levelMode || prevRmse != null)) {
      // Inputs do CV idênticos ao último recalc → reusa a MAE (e o σ) persistidos e PULA a nested-CV.
      honestExpectedCvMae = prevMae
      honestExpectedCvRmse = prevRmse
    } else {
      try {
        const cv = computeHonestExpectedCvMae(
          trainSet,
          weights,
          config.score_weights_auto ?? false,
          includeQuality,
          5,
          42,
          declaredTagPrefs,
          levelMode,
        )
        honestExpectedCvMae = cv.mae
        honestExpectedCvRmse = cv.rmse
      } catch (err) {
        console.warn(
          "[recalculateAll] computeHonestExpectedCvMae falhou — usando model.cvMAE:",
          err instanceof Error ? err.message : err,
        )
      }
    }
  }
  // σ da Chance E: o erro HONESTO da Prevista; sem ele (treino < 30, modo rápido), o da CV interna do
  // Ridge (otimista). Stub ⇒ sem σ ⇒ sem Chance.
  const chanceSigma: number | null = !levelMode || expectedPredictor.isStub
    ? null
    : honestExpectedCvRmse ?? (expectedPredictor.model.cvRMSE > 0 ? expectedPredictor.model.cvRMSE : null)

  // ---------- Nota Prevista = Ridge puro · Nota.Calc aposentada ----------
  // Até 2026-09-29 havia aqui um blend `w·Ridge + (1−w)·calcNoObs`, com `w` escolhido por
  // busca em grade no OOF a cada recalc. Aposentado por medição (231 rotuladas): `w` já
  // estava em 1,0 na nuvem, e o blend avaliado honestamente PIORAVA o MAE (+0,008, IC95%
  // [+0,001; +0,016]; `calc` tem R² 0,965 nos inputs do Ridge e corr 0,066 com o resíduo
  // dele). O que o blend ainda fazia era instabilidade: `w` oscilava entre recalcs
  // (0,95 ↔ 1,0) e `w = 0,9` movia centenas de posições sem ganho medido.
  // Em 2026-10-07 a Nota.Calc saiu INTEIRA: não é mais calculada nem gravada (`calc_score`,
  // `mae_calc`, `rmse_calc`, `pseudo_votes_blend` ficam no banco com o último valor, como
  // legado). Remedido no clone local antes de tirar: sabotar o calc (+5 ou 0) mudou ZERO
  // células de 1.010 linhas fora as dele; corr com o resíduo OOF 0,05; peso ótimo do blend 0.
  // As predições OOF continuam: alimentam o MAE por faixa abaixo.
  let oofPreds: number[] | null = null
  if (!expectedPredictor.isStub && trainSet.length >= 30) {
    oofPreds = expectedOutOfFoldPredictions(expectedTrainInputs, trainTargets, includeQuality, 5, false, modelOpts)
  }

  // MAE por faixa OUT-OF-FOLD (honesto) — resíduos das predições OOF por faixa de
  // tipicidade (distância ao centróide) e de votos, no lugar do MAE in-sample que
  // o painel mostrava (otimista por construção: o expected_score é treinado NA
  // própria obra). Reusa `computeBucketBreakdown` passando a predição OOF do Ridge
  // no campo `expectedScore`. `overallMae` OOF é a referência pra "faixas fora do
  // padrão". Só quando há OOF (treino ≥ 30 e não-stub); senão null → painel cai no
  // in-sample. É diagnóstico: não toca em nenhum score.
  let oofBucketBreakdown: OofBucketBreakdown | null = null
  if (oofPreds) {
    const distances = expectedPredictor.predictWithDistance(expectedTrainInputs).distances
    const oofInputs: BucketInput[] = trainSet.map((w, i) => {
      const oof = (oofPreds as number[])[i]
      return {
        workId: w.id,
        userScore: w.userScore as number,
        calcScore: null,
        predictedScore: null,
        finalScore: null,
        totalVotes: w.totalVotes,
        predictionDistance: Number.isFinite(distances[i]) ? distances[i] : null,
        expectedScore: Number.isFinite(oof) ? oof : null,
      }
    })
    const covered = oofInputs.filter((it) => it.expectedScore != null)
    const overallMae =
      covered.length > 0
        ? covered.reduce((s, it) => s + Math.abs((it.expectedScore as number) - it.userScore!), 0) / covered.length
        : null
    oofBucketBreakdown = { ...computeBucketBreakdown(oofInputs), overallMae }
  }

  for (let i = 0; i < works.length; i++) {
    const p = expectedPredictions[i]
    const w = works[i]
    // Nota Prevista SÓ existe quando os 9 atributos da IA estão presentes. Sem
    // eles, os features dominantes do Ridge (category_scores + IA(n) + criterionFit)
    // são median-imputados e a predição colapsa na média do público →
    // uma nota "parcial" que não reflete previsão nenhuma (ex.: 3.1 numa obra sem
    // avaliação). Nesses casos deixamos expected_score = null: some de todas as
    // telas (badges gateiam em `expected_score != null`; o ranking joga essas
    // obras pro fim via -Infinity). Presença é source-independente (IA/import/manual).
    // 🔴 Sobre o mapa da PREVISÃO: obra mixed sem nota na edição fica sem Nota Prevista — nunca a da
    // outra edição, nunca a misturada.
    // Modo dos níveis: o gate é a avaliação em vigor (obra pendente ⇒ sem Prevista), e o mapa da edição
    // pedida tem de existir (mixed sem o nível dessa versão ⇒ sem Prevista dela).
    const hasAiAttributes = levelMode
      ? w.hasLevels && Object.keys(w.predictionCategoryScores).length > 0
      : missingScoringAttributes(w.predictionCategoryScores).length === 0
    if (!hasAiAttributes) {
      w.expectedScore = null
      w.expectedBaseline = null
      w.expectedQualityAdj = null
      w.expectedExplanation = null
      w.expectedIsStub = expectedPredictor.isStub
      continue
    }
    // Nota Prevista = saída do Ridge. A Nota.Calc não existe mais (ver o bloco "Nota.Calc
    // aposentada" acima). observation_adjustment é um nudge manual DETERMINÍSTICO (±0.30) somado
    // UMA vez sobre ela — não é feature do Ridge (ver lib/calculations/expected.ts).
    w.expectedScore = applyObsAdjustment(p.expected, w.observationAdjustment)
    w.expectedExplanation = toExplanationPayload(expectedExplanations[i], w.observationAdjustment, w.expectedScore)
    // Invariante do waterfall: baseline + qualityAdj == expected (pré-obs). Em Free
    // qualityAdj=0 → baseline = p.expected. O coef cru do Ridge fica preservado em
    // formula_config.expected_ridge_coefficients.
    w.expectedBaseline = p.expected - p.qualityAdj
    w.expectedQualityAdj = p.qualityAdj
    w.expectedIsStub = expectedPredictor.isStub
  }

  // MAE in-sample decomposto: baseline-only, combined (baseline+qualityAdj).
  // In-sample: obras com user_score e expected_score preenchidos.
  let maeExpected: number | null = null
  let rmseExpected: number | null = null
  let maeExpectedBaseline: number | null = null
  if (!expectedPredictor.isStub && trainSet.length > 0) {
    const trainPreds = expectedPredictor.predict(expectedTrainInputs)
    let sumAbsCombined = 0
    let sumSqCombined = 0
    let sumAbsBaseline = 0
    for (let i = 0; i < trainSet.length; i++) {
      const manual = trainSet[i].userScore as number
      const diffCombined = trainPreds[i].expected - manual
      const diffBaseline = trainPreds[i].baseline - manual
      sumAbsCombined += Math.abs(diffCombined)
      sumSqCombined += diffCombined * diffCombined
      sumAbsBaseline += Math.abs(diffBaseline)
    }
    maeExpected = sumAbsCombined / trainSet.length
    rmseExpected = Math.sqrt(sumSqCombined / trainSet.length)
    maeExpectedBaseline = sumAbsBaseline / trainSet.length
  }

  // MAE CV HONESTO (Pago/includeQuality): k-fold onde as obras held-out são
  // previstas com a qualidade ESTIMADA pela IA (como nas não-lidas), NÃO com os
  // post-scores reais. Quebra a circularidade (user_score = média dos post-scores)
  // que torna o cv_mae do modelo otimista. Sem estimativa IA pra a obra held-out,
  // cai pra qualidade vazia (mediana) → conservador até o backfill cobrir as lidas.
  let honestCvMae: number | null = null
  if (includeQuality && !expectedPredictor.isStub && trainSet.length >= 20) {
    const idx = trainSet.map((_, i) => i)
    let state = 42
    const rand = () => {
      state = (state * 1664525 + 1013904223) >>> 0
      return state / 0x100000000
    }
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[idx[i], idx[j]] = [idx[j], idx[i]]
    }
    const k = trainSet.length < 50 ? trainSet.length : 5
    const folds: number[][] = Array.from({ length: k }, () => [])
    idx.forEach((v, i) => folds[i % k].push(v))
    let sumAbs = 0
    let count = 0
    for (const fold of folds) {
      const testSet = new Set(fold)
      const trIn: ExpectedScoreInput[] = []
      const trTg: number[] = []
      for (let i = 0; i < trainSet.length; i++) {
        if (testSet.has(i)) continue
        trIn.push(expectedTrainInputs[i]) // treino com qualidade real
        trTg.push(trainSet[i].userScore as number)
      }
      if (trIn.length < 20) continue
      const foldPred = trainExpectedPredictor(trIn, trTg, true)
      if (foldPred.isStub) continue
      const heldInputs = fold.map((i) => ({
        ...expectedTrainInputs[i],
        postScores: (aiQualityByWork.get(trainSet[i].id) ?? {}) as ExpectedScoreInput["postScores"],
      }))
      const preds = foldPred.predict(heldInputs)
      for (let j = 0; j < fold.length; j++) {
        sumAbs += Math.abs(preds[j].expected - (trainSet[fold[j]].userScore as number))
        count++
      }
    }
    if (count > 0) honestCvMae = sumAbs / count
  }

  // ---------- 5) Personal fit (determinístico, a partir do TasteProfile) ----------
  // Independente da Nota Prevista — alinhamento de gosto via tags + critérios.
  // Usa o MESMO perfil efetivo das features (persistido ⊕ tags declaradas).
  if (effectiveProfile) {
    // Alinhamento = overlap líquido por NOME (amado − 1.5×evitado). Validado
    // (bootstrap 2026-06-27) como melhor desempate intra-tier que o personal_fit
    // de 3 componentes (que ficava ABAIXO do acaso, ~0.47) e que o net por
    // group::name (~0.51). netName cru → tag_overlap_net (desempate); personalFit
    // = netName normalizado [0,1] (min-max é monotônico → mesmo rank/percentil),
    // preservando o input `fit` 0–1 do Veredito e o filtro por percentil.
    for (const w of works) {
      w.netName = netNameOverlap(w.tags, effectiveProfile.loved_tags, effectiveProfile.avoided_tags)
    }
    const nets = works.map((w) => w.netName).filter((v): v is number => v != null)
    if (nets.length > 0) {
      const minN = Math.min(...nets)
      const rangeN = Math.max(...nets) - minN
      for (const w of works) {
        w.personalFit = w.netName == null ? null : rangeN > 0 ? (w.netName - minN) / rangeN : 0.5
      }
    }

    // Percentil dentro da biblioteca (migration 071). O personalFit cru tem
    // teto matematicamente baixo (~0.55 mesmo nas melhores obras) — o
    // percentil comunica "Top X%" que é mais honesto na UI.
    const fits = works
      .map((w) => w.personalFit)
      .filter((v): v is number => v != null)
      .sort((a, b) => a - b)
    if (fits.length > 0) {
      // Ranks por valor (primeira ocorrência) — tie-break por midpoint.
      const rankByValue = new Map<number, number>()
      for (let i = 0; i < fits.length; i++) {
        if (!rankByValue.has(fits[i])) rankByValue.set(fits[i], i)
      }
      const countByValue = new Map<number, number>()
      for (const v of fits) countByValue.set(v, (countByValue.get(v) ?? 0) + 1)

      for (const w of works) {
        if (w.personalFit == null) continue
        const firstIdx = rankByValue.get(w.personalFit) ?? 0
        const tieCount = countByValue.get(w.personalFit) ?? 1
        // Midpoint percentile: (firstIdx + tieCount/2) / N × 100
        const pct = ((firstIdx + tieCount / 2) / fits.length) * 100
        w.personalFitPercentile = Math.round(pct * 100) / 100
      }
    }
  }

  // ---------- 5c) Chance de gostar (Força 1 da Bússola) ----------
  // P(user_score ≥ τ) calibrada, sobre features de fit. Treina nas obras
  // rotuladas, prevê pra todas. As prefs livres (texto) NÃO entram aqui — só
  // chegam via `interesseOrdinal` (o LLM Interesse-na-obra já as ingere).
  // Ver lib/calculations/chance.ts + PLANO-BUSSOLA-3-FORCAS.md.
  const declaredLoveNames = new Set<string>()
  const declaredAvoidNames = new Set<string>()
  for (const p of declaredTagPrefs) {
    const nm = p.name?.toLowerCase()
    if (!nm) continue
    if (p.stance === "love") declaredLoveNames.add(nm)
    else if (p.stance === "avoid") declaredAvoidNames.add(nm)
  }
  const INTEREST_ORDINAL: Record<string, number> = { "♥": 1, "♥♥": 2, "♥♥♥": 3, "♥♥♥♥": 4 }
  const buildChanceInput = (w: WorkComputed, scores: CategoryScoreMap = w.categoryScores): ChanceInput => {
    const nTags = Math.max(w.tags.length, 1)
    let love = 0
    let avoid = 0
    for (const t of w.tags) {
      const nm = t.name.toLowerCase()
      if (declaredLoveNames.has(nm)) love += 1
      else if (declaredAvoidNames.has(nm)) avoid += 1
    }
    const band = effectiveInterestByWork.get(w.id) ?? w.synopsisQuality ?? null
    return {
      categoryScores: scores,
      declaredLovedFrac: love / nTags,
      declaredAvoidedFrac: avoid / nTags,
      personalFit: w.personalFit,
      interesseOrdinal: band ? INTEREST_ORDINAL[band] ?? null : null,
    }
  }
  const chanceTrainInputs: ChanceInput[] = []
  const chanceTrainLabels: number[] = []
  for (const w of works) {
    if (w.userScore == null || levelMode) continue
    chanceTrainInputs.push(buildChanceInput(w, w.trainCategoryScores))
    chanceTrainLabels.push(w.userScore >= CHANCE_LIKED_THRESHOLD ? 1 : 0)
  }
  const chancePredictor = trainChancePredictor(chanceTrainInputs, chanceTrainLabels)
  // Treino com o mapa da edição lida (ou legado); previsão com o da edição padrão — mesmo arranjo da Nota Prevista.
  const chanceScores = chancePredictor.predictScore(works.map((w) => buildChanceInput(w, w.predictionCategoryScores)))
  /**
   * Obra mixed: a edição sem `adult_content` (`not_rated`) fica SEM Chance, como fica sem Nota
   * Prevista. A ausência ali é decisão ("não avaliado para esta edição"), não dado faltando — o
   * imputador pela mediana fabricaria uma Chance para a edição. Só o mapa de EDIÇÃO: obra não-mixed e
   * outros atributos faltantes seguem com a imputação de sempre.
   */
  const edicaoSemNotaAdulta = (w: WorkComputed, scores: CategoryScoreMap) =>
    w.editionMaps != null && scores.adult_content == null
  works.forEach((w, i) => {
    if (levelMode) {
      // Chance E (etapa 5): sai da própria Nota Prevista — obra sem Prevista (pendente) fica sem Chance.
      w.chanceIsStub = chanceSigma == null
      w.chanceScore = chanceFromExpected(w.expectedScore, chanceSigma)
      return
    }
    w.chanceIsStub = chancePredictor.isStub
    w.chanceScore =
      chancePredictor.isStub || edicaoSemNotaAdulta(w, w.predictionCategoryScores)
        ? null
        : Math.round(chanceScores[i] * 100) / 100
  })

  // ---------- 5c) Obra mixed: a previsão da OUTRA edição ----------
  // As colunas de sempre têm a edição padrão de quem recebe a nota; a outra sai do MESMO preditor
  // (treino intacto, no legado) com o mapa DELA — `expected_by_edition` guarda as duas. Edição sem
  // `adult_content` fica sem Nota Prevista (o mesmo gate dos 9 atributos) e sem Chance
  // (`edicaoSemNotaAdulta`), nunca com as da outra.
  for (const w of works) {
    if (!w.editionMaps || !w.predictionEdition) continue
    const daPadrao: EditionPrediction = {
      expected_score: w.expectedScore,
      expected_baseline: w.expectedBaseline,
      expected_quality_adj: w.expectedQualityAdj,
      expected_is_stub: w.expectedIsStub,
      chance_score: w.chanceScore,
      chance_is_stub: w.chanceIsStub,
    }
    const porEdicao = {} as PredictionByEdition
    const explicacaoPorEdicao: Record<MixedEdition, ExpectedExplanationPayload | null> = { normal: null, r18: null }
    for (const ed of MIXED_EDITIONS) {
      if (ed === w.predictionEdition) {
        porEdicao[ed] = daPadrao
        // Aqui ainda é a justificativa do laço principal (a nota das colunas), sem edições.
        const principal = w.expectedExplanation
        explicacaoPorEdicao[ed] = principal && "base" in principal ? principal : null
        continue
      }
      const maps = w.editionMaps[ed]
      const chance = levelMode
        ? null // calculada abaixo, da Prevista DESTA edição
        : chancePredictor.isStub || edicaoSemNotaAdulta(w, maps.raw)
          ? null
          : Math.round(chancePredictor.predictScore([buildChanceInput(w, maps.raw)])[0] * 100) / 100
      const temOsNove = levelMode
        ? w.hasLevels && Object.keys(maps.raw).length > 0
        : missingScoringAttributes(maps.raw).length === 0
      if (!temOsNove) {
        porEdicao[ed] = {
          expected_score: null,
          expected_baseline: null,
          expected_quality_adj: null,
          expected_is_stub: expectedPredictor.isStub,
          chance_score: chance,
          chance_is_stub: levelMode ? chanceSigma == null : chancePredictor.isStub,
        }
        continue
      }
      const entradaDaEdicao = levelMode
        ? levelExpectedInput(w, maps.calibrated)
        : {
            ...buildExpectedInput(w),
            categoryScores: maps.calibrated,
            iaEvalNormalized: normalizeGPT(calculateGPT(maps.calibrated, effectiveWeights)),
            criterionFitScore: effectiveProfile
              ? criterionAlignment(maps.calibrated, effectiveProfile.criterion_preferences)
              : null,
          }
      const [p] = expectedPredictor.predict([entradaDaEdicao])
      const notaDaEdicao = applyObsAdjustment(p.expected, w.observationAdjustment)
      explicacaoPorEdicao[ed] = toExplanationPayload(
        expectedPredictor.explain([entradaDaEdicao])[0],
        w.observationAdjustment,
        notaDaEdicao,
      )
      porEdicao[ed] = {
        expected_score: notaDaEdicao,
        expected_baseline: p.expected - p.qualityAdj,
        expected_quality_adj: p.qualityAdj,
        expected_is_stub: expectedPredictor.isStub,
        chance_score: levelMode ? chanceFromExpected(notaDaEdicao, chanceSigma) : chance,
        chance_is_stub: levelMode ? chanceSigma == null : chancePredictor.isStub,
      }
    }
    // Com as MESMAS casas das colunas de sempre (que o banco arredonda ao gravar): sem isto a página
    // (que lê daqui) e a home/hover (que leem a coluna) arredondam a mesma previsão de pontos diferentes.
    w.expectedByEdition = { normal: asPersistedEditionPrediction(porEdicao.normal), r18: asPersistedEditionPrediction(porEdicao.r18) }
    // A justificativa de cada edição vai junto. O topo é o da edição padrão (a mesma nota das
    // colunas); sem nota nela, o topo fica só com as edições — nunca com a justificativa da outra.
    const daPadraoExpl = explicacaoPorEdicao[w.predictionEdition]
    w.expectedExplanation = daPadraoExpl
      ? { ...daPadraoExpl, editions: explicacaoPorEdicao }
      : explicacaoPorEdicao.normal || explicacaoPorEdicao.r18
        ? { v: 1, editions: explicacaoPorEdicao }
        : null
  }

  // ---------- 6) Bulk upsert calculated_scores ----------
  const rows = works.map((w) => ({
    work_id: w.id,
    total_votes: w.totalVotes,
    platform_avg: w.platformAvg,
    // Nota.IA aposentada no modo dos níveis: a chave sai (o upsert não toca a coluna; fica o legado).
    ...(levelMode ? {} : { ia_eval: w.iaEvalRaw, ia_eval_normalized: w.iaEvalNormalized }),
    chapters_normalized: w.chaptersNormalized,
    // `calc_score`, `mae_calc` e `rmse_calc` SAÍRAM da linha de propósito (Nota.Calc aposentada):
    // a chave ausente faz o upsert não tocar a coluna (fica o último valor, como legado) e o
    // espelho per-user (`mirrorOwnerScores`) também a omite. Gravar `null` apagaria o legado sem
    // ganho nenhum — nada lê essas colunas.
    expected_score: w.expectedScore,
    expected_baseline: w.expectedBaseline,
    expected_quality_adj: w.expectedQualityAdj,
    expected_is_stub: w.expectedIsStub,
    // Obra mixed (mig 213): a edição das colunas acima e as previsões das DUAS edições. Quem conhece a
    // edição ativa lê `expected_by_edition` (`predictionForEdition`); NULL nas não-mixed.
    expected_edition: w.predictionEdition,
    expected_by_edition: w.expectedByEdition,
    // A justificativa da Nota Prevista (mig 224). Pessoal: vai também para o espelho per-user.
    expected_explanation: w.expectedExplanation,
    personal_fit: w.personalFit,
    personal_fit_percentile: w.personalFitPercentile,
    chance_score: w.chanceScore,
    chance_is_stub: w.chanceIsStub,
    // Desempate dentro do tier (migration 116). Desde 2026-06-27: overlap líquido
    // por NOME (amado − 1.5×evitado, `netName`) — valida melhor que o net por
    // group::name no bootstrap. NULL quando o perfil não tem loved/avoided.
    tag_overlap_net: w.netName,
    formula_version: config.formula_version,
    calculated_at: new Date().toISOString(),
    // O contrato com que esta linha foi calculada — o banco recusa resultado de scoring sem ele
    // (migration 202). Vai também para o espelho per-user (`mirrorOwnerScores`).
    scoring_contract: levelMode ? LEVEL_SCORING_CONTRACT : SCORING_CONTRACT,
  }))

  // Agregar diagnósticos antes do persist
  const negativeActivationRate: Record<string, number> = {}
  for (const [slug, count] of Object.entries(gptNegativeActivations)) {
    negativeActivationRate[slug] = count / works.length
  }
  const gptClampHitRate = gptClampHits / works.length

  // Headline "Precisão da previsão". Free: nested-CV TRULY honesta (perfil+pesos
  // recomputados por fold — sem o leak do model.cvMAE interno). Pago: MAE CV
  // held-out com qualidade estimada pela IA (não-circular). Ambos caem pro
  // model.cvMAE se o honesto não rodar (treino pequeno/erro). Persistido no
  // config (headline) e no calibration_history (trendline).
  // NOTA: a trendline vai mostrar um degrau pra cima vs. entradas antigas — não
  // é regressão, é o número virando honesto (saiu de ~0.55 vazado pra ~0.59 real).
  const cvMaeExpected: number | null = expectedPredictor.isStub
    ? null
    : includeQuality
      ? (honestCvMae ?? expectedPredictor.model.cvMAE)
      : (honestExpectedCvMae ?? expectedPredictor.model.cvMAE)

  return {
    rows, pseudoVotesNotaM, gptMean, gptClampHits, gptClampHitRate,
    gptNegativeActivations, negativeActivationRate, inferenceSnapshot,
    maeExpected, rmseExpected, maeExpectedBaseline, cvMaeExpected, expectedPredictor,
    cvSig, oofBucketBreakdown,
    /** Modo dos níveis: σ da Chance E e a RMSE honesta (persistida para reuso com a assinatura). */
    chanceSigma, honestExpectedCvRmse,
    trainSize: trainSet.length,
  }
}
