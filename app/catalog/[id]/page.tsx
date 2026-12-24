import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Archive, BarChart3, Ban, ChevronDown, Compass, Heart, LayoutDashboard, Lightbulb, Tags as TagsIcon, User, BrainCircuit, FileText, Calculator, Globe, Sliders, Hash, ExternalLink } from "lucide-react"
import { ArchivedBanner } from "@/components/titles/archived-banner"
import {
  CurationRequestActions,
  IncompleteWorkBanner,
} from "@/components/titles/curation-request-panel"
import { ApprovalBadge, ApprovalActions } from "@/components/titles/approval-controls"
import { getMyOpenRequestsForWork } from "@/server/queries/curation-requests"
import { formatTimeAgo, formatProvenanceWhen } from "@/lib/date-utils"
import { AdultGate } from "@/components/titles/adult-gate"
import { EditionSelector } from "@/components/titles/edition-selector"
import {
  adultContentFor,
  EDITION_LABEL,
  editionScoreProvenance,
  isMixedEditionState,
  parseMixedEdition,
  predictionForEdition,
  resolveMixedEdition,
  workContentBadge,
} from "@/lib/editions/mixed-edition"
import type { EditionScoreRow } from "@/lib/editions/mixed-edition"
import { mentionsExplicitSexualContent, tagsForEdition, warningsForEdition } from "@/lib/editions/edition-content"
import { reviewsForEdition } from "@/lib/editions/edition-reviews"
import { getAgeRatingForWork } from "@/server/queries/age-rating"
import { ageRatingExplanation, ageRatingFor } from "@/lib/age-rating/age-rating"
import { AgeRatingBadge } from "@/components/titles/age-rating-badge"
import { fetchTagEditionFlags, getEditionScoresForWork, getMixedEditionSettings, getR18ExtrasWorkIds, withTagFlags } from "@/server/queries/edition-scores"
import type { TagEditionFlags } from "@/server/queries/edition-scores"
import { AiEvaluationButton } from "@/components/titles/ai-evaluation-button"
import { ComixResolutionWatcher } from "@/components/titles/comix-resolution-watcher"
import { UpdateProgressWatcher } from "@/components/titles/update-progress-watcher"
import { DeepDiveButton } from "@/components/titles/deep-dive-button"
import { RerankAiRkButton } from "@/components/titles/rerank-ai-rk-button"
import { SynopsisQualitySuggestion } from "@/components/titles/synopsis-quality-suggestion"
import { QuickStatusCell, QuickChaptersCell, QuickInterestCell } from "@/components/titles/quick-personal-controls"
import { WorkStatusGateProvider } from "@/components/titles/work-status-gate"
import { GenerateAllBanner } from "@/components/titles/generate-all-banner"
import { estimateCascadeUsd } from "@/lib/generate-all/cost"
import type { GenerateAllWorkState } from "@/lib/generate-all/work-pieces"
import { getWorkTagReviewCounts } from "@/server/queries/work-card-meta"
import { WORK_ACTION_LABELS } from "@/lib/ui/work-action-labels"
import type { CascadeStatus } from "@/lib/generate-all/types"
import { PostReadingFlow } from "@/components/titles/post-reading-flow"
import { getTasteCriteria, getTasteScoresForWork } from "@/server/queries/pilot-taste"
import { TagsExpandAll } from "@/components/titles/tags-expand-all"
import { getWorkWithAiEvaluations, getWorkBySlug, getWorkTitleByIdOrSlug, getWorkExternalIds, getArchivedCovers } from "@/server/queries/works"
import { comixWorkUrl } from "@/lib/external/comix"
import { getAllTags } from "@/server/queries/tags"
import { getDeclaredTagPreferences } from "@/server/queries/tag-preferences"
import { loadCurrentTasteProfile } from "@/lib/ai-recommendation/taste-profile"
import { buildTagStanceLookup, resolveTagStance, segmentTags, lowercasedNameSet } from "@/lib/tags/segment"
import type { TagStance, TagStanceInfo } from "@/lib/tags/segment"
import { TagStanceMark, tagStanceTitle } from "@/components/ui/tag-stance-mark"
import { CopyButton } from "@/components/ui/copy-button"
import {
  getLatestAiEvaluationAttributes,
  getExistingPostReadingAssessment,
} from "@/server/queries/post-attribute-assessment"
import {
  getSessionUserId,
  canConsumeAi,
  getHideAdultContent,
  ensureSignedIn,
  ensurePermission,
  ensureAdmin,
  getOwnerUserId,
} from "@/server/queries/current-user"
import { LABELS } from "@/lib/constants/ui-labels"
import { getScoreColorThresholds } from "@/server/queries/score-thresholds"
import { getWorkReviews } from "@/server/queries/work-reviews"
import { getLastDeepDive } from "@/server/queries/deep-dive"
import { getOpeningStructure } from "@/server/queries/opening-structure"
import { OpeningStructureCard } from "@/components/titles/opening-structure-card"
import { ArtEstimateCard } from "@/components/titles/art-estimate-card"
import { getArtEvidenceForWork } from "@/server/queries/art-evidence"
import { getCalibrationProvenanceForWork } from "@/server/queries/calibration"
import { getSynopsisPredictionForWork } from "@/server/queries/synopsis-quality"
import { getGenerationReadinessMany } from "@/server/queries/generation-readiness"
import { getWorkAiCost, getFromScratchBaselineCost } from "@/server/queries/ai-usage"
import {
  getWorkAiProvenance,
  getAlignmentRunModel,
  getWorkEmbeddingProvenance,
} from "@/server/queries/ai-provenance"
import { WorkReviewsCard } from "@/components/titles/work-reviews-card"
import { ContentWarningsSummary } from "@/components/titles/content-warnings"
import { displayableContentWarnings } from "@/lib/reviews/digest-view"
import { RegenerateSynopsisAction } from "@/components/works/regenerate-actions"
import { readManualExternalReviewsForDisplay } from "@/server/queries/external-manual-reviews"
import { isLocalExternalReviewEditorAllowed } from "@/lib/synopsis-interest/local-external-review-gate"
import { ScoreBadge, getScoreTextColor, pickCriterionTierByRange, criterionTierPillClass } from "@/components/ui/score-badge"
import type { CriterionTier } from "@/components/ui/score-badge"
import { ForceMeters } from "@/components/ranking/force-meters"
import { computeWorkForces } from "@/lib/calculations/forces"
import { sumVotes } from "@/lib/calculations/platform"
import { balanceScoreCardColumns } from "@/lib/ui/score-card-columns"
import { PublicationStatusBadge } from "@/components/ui/status-badge"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { AiProvenanceSeal } from "@/components/ui/ai-provenance"
import type { AiProvenanceSealProps } from "@/components/ui/ai-provenance"
import { SimilarWorksCard } from "@/components/titles/similar-works-card"
import { getSimilarWorks } from "@/server/queries/similar-works"
import { getFavoriteFolderMenu } from "@/server/queries/lists"
import { getExpectedExplanation } from "@/server/queries/user-scores"
import { explanationForEdition } from "@/lib/calculations/expected-explanation"
import { ExpectedExplanation } from "@/components/titles/expected-explanation"
import {
  FavoriteToggleButton,
  MoreActionsMenu,
  StatusActionButton,
  UpdateDataActionButton,
} from "@/components/titles/work-detail-actions"
import { BatchCreatedNavigator } from "@/components/titles/batch-created-navigator"
import { DevWorkAiCost } from "@/components/titles/dev-work-ai-cost"
import { WorkCoverGallery } from "@/components/titles/work-cover-gallery"
import { WorkStatePanel } from "@/components/titles/work-state-panel"
import { ExpectedBlockersPanel } from "@/components/titles/expected-blockers-panel"
import { getExpectedDiagnosisView } from "@/server/queries/expected-diagnosis"
import { SynopsesViewer } from "@/components/titles/synopses-viewer"
import { BackButton } from "@/components/titles/back-button"
import { AltTitlesChips } from "@/components/titles/alt-titles-chips"
import { CriterionTitleTooltip } from "@/components/titles/criterion-title-tooltip"
import { AlignmentTooltipContent, VerdictTooltipContent } from "@/components/ranking/score-tooltip-content"
import { Badge } from "@/components/ui/badge"
import { EditionNoteBadge } from "@/components/ui/edition-note-badge"
import { TagRowAction } from "@/components/ai-evaluation/tag-actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { GlossaryLink } from "@/components/guide/glossary-link"
import { CriteriaGrid } from "@/components/titles/criteria-grid"
import type { CriterioItem } from "@/components/titles/criteria-grid"
import { CriterionIcon } from "@/components/titles/criterion-icon"
import { CriterionBandChip } from "@/components/titles/criterion-band-chip"
import { CriterionFitBar } from "@/components/titles/criterion-fit-bar"
import { parseJustification, bandForScore, bandBarBounds, rubricForBand, rubricTitle, RUBRIC_BANDS } from "@/lib/criteria/justification"
import { Tabs, TabsContent, TabsExtraContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CRITERIA_INFO, PLATFORM_LABELS } from "@/lib/constants/criteria"
import {
  getPublicationStatusNameById,
  getPersonalStatusNameById,
  isTerminalPersonalStatus,
} from "@/lib/constants/status-lookups"
import type { WorkStatusValues } from "@/lib/validations/work.schema"
import type { PersonalStatus, SynopsisQuality } from "@/types/domain"
import { pickPrimarySynopsis, pickPrimaryCover } from "@/lib/work-derived"
import { TAG_GROUP_IDS, TAG_GROUP_LABELS, type TagGroupSlug } from "@/lib/constants/tag-groups"
import { TAG_GROUP_ID_TO_NORMALIZED_SLUG } from "@/lib/constants/tag-groups-utils"
import { computeAdultContentBounds, clampAdultContentScore } from "@/lib/ai-evaluation/adult-content-rules"
import { autorDaNota } from "@/lib/criteria/nota-autor"
import { isFollowingPersonalStatus, personalStatusNameOrDefault } from "@/lib/constants/status-lookups"
import {
  DEFAULT_POST_READING_WEIGHTS,
  POST_READING_WEIGHT_LABELS,
  type PostReadingScoreField,
} from "@/lib/constants/post-reading-criteria"
import { cn, titleToSlug } from "@/lib/utils"
import { STATUS_CHIP_BASE, STATUS_TONE } from "@/lib/ui/status-tone"
import { verdictBandClass } from "@/lib/ui/verdict-band"
import { createAdminClient } from "@/lib/supabase/admin"
import { unstable_cache } from "next/cache"
import { VISIBLE_CRITERION_SLUGS } from "@/lib/criteria/visible"
import { getActiveCriterionCorrections } from "@/server/queries/criterion-corrections"
import { getEvaluationInForce } from "@/server/queries/evaluation-in-force"
import { correctionBlockedReason, scoreToRestore } from "@/lib/criteria/correction"
import { CriterionCorrection } from "@/components/titles/criterion-correction"

interface TitleDetailPageProps {
  params: Promise<{ id: string }>
  /** `?edition=normal|r18` (obra mixed) e `?adult=hide|only` (quando vem de uma lista filtrada). */
  searchParams?: Promise<{ edition?: string; adult?: string }>
}

type DetailTag = {
  key: string
  label: string
  subGroupName?: string
  /** Stance + intensidade (ênfase 2×) + de onde veio. Ausente = tag neutra. */
  stance?: TagStanceInfo
  /** Proveniência: "ai_inferred" = inferida por IA; null/ausente = externa/manual. */
  source?: string | null
  confidence?: number | null
}

type WorkTagForDisplay = {
  id?: string
  slug?: string
  name?: string
  tag_group_id?: string | null
  /** `tags.adult_score_tier` (migration 174) — é ele que decide o piso/teto de `adult_content`. */
  adult_score_tier?: "label" | "explicit" | null
  source?: string | null
  confidence?: number | null
}

function normalizePlatformName(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

function formatRating(score: number) {
  return Number.isInteger(score)
    ? String(score)
    : score.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
}

function formatVotes(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`
  return String(count)
}

function getTagGroupLabel(tagGroupId: string | null | undefined) {
  if (!tagGroupId) return "Sem grupo"
  const entry = Object.entries(TAG_GROUP_IDS).find(([, id]) => id === tagGroupId)
  if (!entry) return "Sem grupo"
  return TAG_GROUP_LABELS[entry[0] as TagGroupSlug] ?? entry[0]
}

/** Cor do badge conforme a stance declarada (amo=verde, evito=vermelho). */
function tagStanceClass(stance?: TagStance): string {
  if (stance === "love")
    return "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
  if (stance === "avoid")
    return "border-rose-500/50 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 hover:text-rose-800 dark:text-rose-300 dark:hover:text-rose-200"
  return ""
}

/** Rótulo do tooltip de uma tag inferida por IA (null quando externa/manual). */
function tagProvenanceLabel(tag: DetailTag): string | null {
  if (tag.source !== "ai_inferred") return null
  const conf = typeof tag.confidence === "number" ? tag.confidence : null
  // Sonnet verifica as de confiança "média" e grava 0,7; Haiku "alta" grava 0,9.
  const engine = conf != null && conf <= 0.75 ? "Sonnet verificou" : "Haiku"
  const confStr = conf != null ? ` · confiança ${conf.toFixed(2).replace(".", ",")}` : ""
  return `Inferida por IA · ${engine}${confStr}`
}

/**
 * Badge de tag com proveniência: contorno tracejado + ponto violeta quando a tag
 * foi inferida por IA (source="ai_inferred"), com tooltip de fonte/confiança. A
 * cor de stance (amada/evitada) manda no corpo; o marcador de IA só se soma.
 *
 * ⚠️ São TRÊS marcas independentes no mesmo chip e elas não podem se confundir:
 * a COR diz a stance, o ♥/⊘ à esquerda diz que a declaração tem ênfase 2×, e o
 * tracejado + ponto violeta à direita dizem que a tag veio de IA. Uma tag pode
 * ter as três (medido: existem amadas fortes inferidas por IA).
 */
function TagBadge({ tag }: { tag: DetailTag }) {
  const isAi = tag.source === "ai_inferred"
  const badge = (
    <Badge
      variant="outline"
      className={cn(
        "rounded-full px-2.5 py-0.5 text-xs font-normal transition-colors",
        tag.stance ? tagStanceClass(tag.stance.stance) : "hover:bg-accent hover:text-accent-foreground",
        tag.stance?.strong && "font-medium",
        isAi && "border-dashed",
      )}
    >
      {tag.stance?.strong && <TagStanceMark stance={tag.stance.stance} className="mr-1 -ml-0.5 inline-block align-[-0.05em]" />}
      {tag.label}
      {isAi && <span aria-hidden className="ml-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" />}
    </Badge>
  )
  // Uma linha por marca presente — juntar num parágrafo só faz o tooltip da tag
  // forte inferida por IA virar uma frase que não se lê.
  const lines = [tag.stance ? tagStanceTitle(tag.stance) : null, tagProvenanceLabel(tag)].filter(
    (l): l is string => l != null,
  )
  if (lines.length === 0) return badge
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          {badge}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {lines.map((l) => (
          <p key={l}>{l}</p>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * Extrai a contagem de reviews da avaliação IA a partir do `raw_response`
 * persistido (sem migration — o dado já está lá). `used` = reviews que a IA
 * citou (reviewAudit.usedReviewIds); `provided` = reviews fornecidas no prompt
 * após dedup (evaluationContext). Retorna null quando nenhuma review foi
 * incluída no prompt (obras sem fonte externa).
 *
 * `used` só é preenchido em avaliações antigas: do v21 em diante o prompt trata
 * as reviews como CONSENSO e PROÍBE citar IDs (R1/R2), e o campo `review_usage`
 * saiu da tool. Por isso `used` é sempre 0 nas avaliações novas — ver
 * `reviewUsageLabel`, que nesse caso mostra "N no contexto" em vez de um
 * "0 de N" que sugeriria, falsamente, que a IA ignorou as reviews.
 */
function extractReviewUsage(rawResponse: unknown): { used: number; provided: number } | null {
  if (!rawResponse || typeof rawResponse !== "object") return null
  const raw = rawResponse as Record<string, unknown>

  const audit = raw.reviewAudit as { usedReviewIds?: unknown } | undefined
  const ctx = raw.evaluationContext as
    | {
        reviewsIncludedInPrompt?: unknown
        sourcedReviewsAfterDedup?: unknown
        legacyReviewsAfterDedup?: unknown
      }
    | undefined

  if (ctx?.reviewsIncludedInPrompt === false) return null

  const used = Array.isArray(audit?.usedReviewIds) ? audit.usedReviewIds.length : 0
  const provided =
    (typeof ctx?.sourcedReviewsAfterDedup === "number" ? ctx.sourcedReviewsAfterDedup : 0) +
    (typeof ctx?.legacyReviewsAfterDedup === "number" ? ctx.legacyReviewsAfterDedup : 0)

  if (provided === 0 && used === 0) return null
  return { used, provided }
}

/** Rótulo + tooltip da pill "Reviews" do card de avaliação IA. */
function reviewUsageLabel(usage: { used: number; provided: number }): {
  text: string
  title: string
} {
  if (usage.used > 0) {
    return {
      text: `${usage.used} de ${usage.provided}`,
      title: "Reviews externas citadas pela IA / fornecidas no prompt",
    }
  }
  return {
    text: `${usage.provided} no contexto`,
    title:
      "Reviews externas fornecidas no prompt. A IA as lê como consenso e não cita reviews individuais.",
  }
}

const getSourceRows = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data } = await supabase
      .from("source")
      .select("name, order")
      .order("order", { ascending: true, nullsFirst: false })
      .order("name", { ascending: true })
    return data ?? []
  },
  ["source-order-rows"],
  { revalidate: 300 }
)

/**
 * Baseline "criar uma obra do zero" do badge DEV de custo. É a MESMA resposta pra
 * todas as obras (mediana do catálogo inteiro) e varre ~2,7 mil linhas de
 * `ai_api_calls` — cachear é o que a torna aceitável numa página de detalhe. 30 min:
 * o número só se move quando novas obras são geradas.
 */
const getCachedFromScratchBaseline = unstable_cache(
  async () => getFromScratchBaselineCost(),
  ["from-scratch-baseline"],
  { revalidate: 1800 }
)

const POST_READING_SCORE_FIELDS = Object.keys(DEFAULT_POST_READING_WEIGHTS) as PostReadingScoreField[]

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function generateMetadata({ params }: TitleDetailPageProps): Promise<Metadata> {
  const { id } = await params
  const title = await getWorkTitleByIdOrSlug(id)
  // Sem título resolvido, devolver `{}` deixa o `title.default` do layout raiz valer ("SatorIA").
  // Escrever "SatorIA" aqui passaria pelo template e sairia "SatorIA · SatorIA".
  if (!title) return {}
  /**
   * 🔴 O `canonical` é o que SUBSTITUI o `redirect()` que morava no corpo da página — não é
   * enfeite de SEO. Ver o comentário do componente abaixo: aquele redirect derrubava a
   * página em 9 de cada 10 aberturas por UUID. A obra passa a ser SERVIDA nas duas URLs, e
   * quem diz qual é a de verdade é esta linha, que não custa navegação nenhuma.
   *
   * ⚠️ Deriva do TÍTULO pelo mesmo `titleToSlug` que gera os links — uma segunda régua aqui
   * apontaria o canonical para uma URL que não existe.
   */
  const slug = titleToSlug(title)
  return slug ? { title, alternates: { canonical: `/catalog/${slug}` } } : { title }
}

export default async function TitleDetailPage({ params, searchParams }: TitleDetailPageProps) {
  const { id } = await params
  const sp = (await searchParams) ?? {}

  /**
   * 🔴 AQUI NÃO SE REDIRECIONA — a obra é servida na URL em que foi pedida (UUID, slug
   * canônico ou slug antigo), e quem declara a URL de verdade é o `alternates.canonical` do
   * `generateMetadata` acima.
   *
   * `redirect()` num server component NÃO devolve 3xx: o layout já começou a streamar, o
   * Next responde **200** e manda o cliente navegar — e o Router estoura com "Rendered more
   * hooks than during the previous render" (React #310 minificado). Conhecido desde
   * 2026-08-08; era um erro de console e a página funcionava, então virou resíduo aceito
   * ("sobra bookmark e link colado por UUID"). Em 19/08 a grade compacta dos 9 critérios
   * aumentou a árvore hidratada e o erro deixou de ser recuperável.
   *
   * Medido em produção em 2026-08-20, 10 aberturas por UUID e 5 por slug:
   *
   * | abertura DIRETA | quebrou | erro no console |
   * |---|---|---|
   * | por UUID (com o redirect) | **9 de 10** | 10 de 10 |
   * | por slug (sem redirect)   | 0 de 5 | 0 de 5 |
   *
   * ⚠️ Navegação por CLIQUE nunca quebrou (0 erros) — o gatilho é load direto: bookmark,
   * link colado, aba nova, refresh. Foi isso que manteve o defeito invisível.
   *
   * ⚠️ O que se PERDE: a barra de endereço não troca mais o UUID pelo slug sozinha, e a obra
   * responde em mais de uma URL. É o preço declarado, e o canonical é quem o paga junto aos
   * buscadores. Trocar por um `router.replace` no cliente devolveria a troca de URL — e o
   * risco de dessincronizar o Router de novo, pela mesma porta.
   *
   * ⚠️ A checagem `slugMatches.length === 1` que existia aqui protegia contra slug
   * DUPLICADO levar à obra errada. Ela sai porque deixa de ser necessária, não por descuido:
   * sem redirect, o UUID renderiza a obra dele. O `db:health` segue vigiando duplicata pelo
   * caminho inverso (link por slug).
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let work: any = null
  if (UUID_RE.test(id)) {
    work = await getWorkWithAiEvaluations(id)
  } else {
    // Resolve slug canônico E antigo (`previous_slugs`, migration 162) — URL velha continua
    // abrindo a obra em vez de 404, agora sem passar por navegação.
    work = await getWorkBySlug(id)
  }

  if (!work) notFound()

  // Obra `mixed` (fase 2): UMA obra com DUAS edições. Só ela tem seletor e nota por edição.
  const isMixedWork = isMixedEditionState(work.edition_state)
  const [editionRows, editionSettings, r18ExtrasWorkIds, tagEditionFlags, ageRatingRows, criterionCorrections] = await Promise.all([
    isMixedWork ? getEditionScoresForWork(work.id as string) : Promise.resolve([] as EditionScoreRow[]),
    isMixedWork ? getMixedEditionSettings() : Promise.resolve(null),
    isMixedWork ? getR18ExtrasWorkIds() : Promise.resolve(null),
    // As flags que decidem a edição de cada tag — só para obra mixed (fora do select compartilhado).
    isMixedWork
      ? fetchTagEditionFlags(
          createAdminClient(),
          ((work.tags ?? []) as Array<{ id?: unknown }>).map((t) => (typeof t?.id === "string" ? t.id : "")),
        )
      : Promise.resolve(new Map<string, TagEditionFlags>()),
    getAgeRatingForWork(work.id as string),
    // Correções da curadoria por critério (migration 230): no painel, o motivo substitui a
    // justificativa da IA, que argumenta por outro número.
    getActiveCriterionCorrections(work.id as string),
  ])

  const configClient = createAdminClient()
  const [scoreThresholds, reviewsSnapshot, similarWorks, lastDeepDive, openingStructure, sources, canAi, allTagsCatalog, synopsisPrediction, declaredTagPrefs, tasteProfileRow, externalIdMap, tasteCriteria, tasteScoresData, hideAdultContent, archivedCovers, favoriteFolderMenu, aiProvenance, alignmentModel, embeddingProvenance, expectedExplanationRead] = await Promise.all([
    getScoreColorThresholds(),
    getWorkReviews(work.id as string),
    getSimilarWorks(work.id as string, 8),
    getLastDeepDive(work.id as string),
    getOpeningStructure(work.id as string),
    getSourceRows(),
    canConsumeAi(),
    getAllTags(),
    getSynopsisPredictionForWork(work.id as string),
    getDeclaredTagPreferences(configClient),
    loadCurrentTasteProfile(),
    getWorkExternalIds(work.id as string),
    getTasteCriteria(),
    getTasteScoresForWork(work.id as string),
    getHideAdultContent(),
    getArchivedCovers(work.id as string),
    getFavoriteFolderMenu(work.id as string),
    // Proveniência dos artefatos de IA que não têm coluna de modelo própria
    // (sinopse consolidada, síntese/resumo das reviews) + a run do Veredito e o
    // embedding. Entram AQUI, no mesmo Promise.all, pra não somar round-trip:
    // três queries pequenas em paralelo com as 16 que a página já fazia.
    getWorkAiProvenance(work.id as string),
    getAlignmentRunModel(work.calculated_scores?.alignment_run_id as string | null | undefined),
    getWorkEmbeddingProvenance(work.id as string),
    // A justificativa da Nota Prevista de quem olha (mig 224). Fora do `calculated_scores(*)` para
    // quem não é o dono — o overlay a zera, como os demais campos pessoais.
    getExpectedExplanation(work.id as string),
  ])
  // Capas que você apagou na edição (migration 163): o "Atualizar dados" não as
  // traz de volta sozinho, mas as lista numa seção "Arquivadas (N)" de onde podem
  // ser restauradas. `getArchivedCovers` já devolve {url, source}.
  // "Ler no Comix": só pra obras que você acompanha (Reading/Started) e que têm
  // hid aceito. `pending` = capítulos não lidos (total − lidos), sinal persistido
  // e refrescado pela checagem manual do /reading.
  const personalStatusName = getPersonalStatusNameById(work.personal_status_id)
  const isFollowing = isFollowingPersonalStatus(personalStatusName)
  const comixHid = externalIdMap.comix ?? null
  const comixReadUrl = isFollowing && comixHid ? comixWorkUrl(comixHid) : null
  const comixPending =
    work.total_chapters != null
      ? Math.max(0, Number(work.total_chapters) - Number(work.chapters_read ?? 0))
      : null
  const subGroupBySlug = new Map<string, string>()
  for (const t of allTagsCatalog) {
    if (t.subGroupName) subGroupBySlug.set(t.slug, t.subGroupName)
  }
  // Stance (amada/evitada) por tag: preferências declaradas (por slug) ∪ perfil
  // de gosto (loved_tags/avoided_tags, por nome).
  const tagStanceLookup = buildTagStanceLookup(
    declaredTagPrefs.map((p) => ({ slug: p.slug, stance: p.stance, weight: p.weight })),
    tasteProfileRow?.profile.loved_tags ?? [],
    tasteProfileRow?.profile.avoided_tags ?? [],
  )
  const isPaidPlan = canAi

  // Prontidão dos geradores (motor de orquestração → UI). Só no plano Pago, que é
  // quando as ações IA aparecem. UM snapshot pra os dois (Interesse + Veredito).
  const genReadiness = isPaidPlan
    ? await getGenerationReadinessMany(work.id as string, ["predict_interest_potential", "run_alignment"])
    : null
  const interestReadiness = genReadiness?.["predict_interest_potential"] ?? null
  const alignmentReadiness = genReadiness?.["run_alignment"] ?? null

  // Pedidos de curadoria em aberto DESTA pessoa sobre ESTA obra (migration 177). Vazio sem
  // sessão — `getMyOpenRequestsForWork` sai por `getSessionUserId()`, então anônimo não vê
  // pedido de ninguém. O rótulo de tempo é formatado AQUI, no servidor: calculá-lo no cliente
  // faria o HTML do SSR discordar do primeiro render e quebrar a hidratação.
  const meusPedidos = (await getMyOpenRequestsForWork(work.id as string)).map((p) => ({
    id: p.id,
    kind: p.kind,
    quando: formatTimeAgo(p.createdAt),
    // O texto volta pra quem escreveu: sem ele, "você reportou um erro" não diz QUAL, e a
    // pessoa não tem como saber se o que ela viu já foi contado.
    note: p.note,
  }))
  const fichaIncompleta = work.ai_eval_status === "pending"
  // ⚠️ `!== false` e não `=== true`: obra gravada antes da migration 178, ou por um caminho que
  // não seta a coluna, vem `undefined` aqui — e tratar isso como "não aprovada" encheria a tela
  // de selo em obra que ninguém questionou. O default do BANCO é quem decide (false para linha
  // nova); este operador só cobre a ausência da coluna no payload.
  const aprovada = (work as { approved?: boolean }).approved !== false

  // Canal ÚNICO de review manual (externas) — para o diálogo "Avaliar" e o card de exibição.
  // Só editável com o gate local aberto (as Server Actions reexecutam o gate).
  const externalEditorEnabled = await isLocalExternalReviewEditorAllowed()
  const externalManualReviews = externalEditorEnabled
    ? await readManualExternalReviewsForDisplay(work.id as string)
    : []

  // Custo de IA acumulado desta obra + o baseline "criar do zero" — só em dev; em
  // produção nenhuma das duas queries roda.
  const [devAiCost, devFromScratchBaseline] =
    process.env.NODE_ENV !== "production"
      ? await Promise.all([
          getWorkAiCost(work.id as string),
          getCachedFromScratchBaseline(),
        ])
      : [null, null]

  const scoreMap: Record<string, number> = {}
  /** `source` por critério — já vem no `category_scores(*)`, custo zero. É ele que diz se
   *  quem escreveu o número foi a avaliação ou a auditoria de calibração. */
  const scoreSourceMap: Record<string, string> = {}
  for (const cs of work.category_scores ?? []) {
    scoreMap[cs.criterion_slug] = cs.score
    if (cs.source) scoreSourceMap[cs.criterion_slug] = cs.source
  }
  /**
   * 🔴 EDIÇÃO ATIVA (obra mixed, fase 2). A precedência é a de `resolveMixedEdition`: ocultar 18+
   * força a normal (a R18 só abre com `?edition=r18` e confirmação), `?adult=only` força a R18, depois
   * a URL; sem nada disso, conta logada ⇒ R18, anônimo ⇒ normal (R18 só nos extras não muda isso). O
   * `adult_content` de `category_scores` é a nota MISTURADA das duas edições — na página ele é TROCADO pela nota da edição ativa, ou some
   * ("não avaliado para esta edição"). Nunca a da outra edição.
   */
  const editionResolution = isMixedWork
    ? resolveMixedEdition({
        hideAdult: editionSettings?.hideAdult ?? false,
        signedIn: editionSettings?.signedIn ?? false,
        adultFilter: sp.adult === "hide" || sp.adult === "only" ? sp.adult : null,
        urlEdition: parseMixedEdition(sp.edition),
      })
    : null
  const activeEdition = editionResolution?.edition ?? null
  const adultResolution = adultContentFor(
    { isMixed: isMixedWork, legacyScore: scoreMap.adult_content, editionRows },
    activeEdition,
  )
  const editionProvenance = editionScoreProvenance(adultResolution)
  if (isMixedWork) {
    if (adultResolution.kind === "edition") scoreMap.adult_content = adultResolution.score
    else delete scoreMap.adult_content
    // O crédito de autor de `category_scores` (calibrada, editada, limite) é da nota MISTURADA.
    delete scoreSourceMap.adult_content
  }
  /** Texto que cita conteúdo sexual explícito não é mostrado na versão NORMAL como se a descrevesse. */
  const hideOnNormal = (text: string | null | undefined): boolean =>
    activeEdition === "normal" && mentionsExplicitSexualContent(text)
  /**
   * Nota Prevista / Chance de obra mixed: as DA EDIÇÃO ATIVA (`expected_by_edition`, mig 213). Linha
   * sem a previsão da edição — ou gravada antes da fase 2, sobre a nota misturada — vira "não
   * calculada para esta edição". Nunca a da outra edição. Dono: `predictionForEdition`.
   */
  /** A linha de notas COMO LIDA — o diagnóstico da curadoria olha as duas versões, não só a ativa. */
  const scoresRowAsRead = work.calculated_scores ?? null
  const editionPrediction = predictionForEdition(work.calculated_scores, isMixedWork, activeEdition)
  work.calculated_scores = editionPrediction.row
  /** A justificativa da MESMA nota exibida: em obra mixed, a da edição ativa — nunca a da outra. */
  const expectedExplanation = explanationForEdition(
    expectedExplanationRead?.column,
    isMixedWork ? (activeEdition ?? "normal") : null,
    expectedExplanationRead?.columnEdition ?? null,
  )
  // "Não calculada para esta edição": a linha não tem a previsão da edição, ou a edição não tem nota
  // de conteúdo adulto (o gate dos 9 atributos zera a previsão). Falta de OUTRO atributo não entra
  // aqui — aí a mensagem de sempre ("após avaliação IA") é a verdadeira.
  const predictionHiddenForEdition =
    editionPrediction.view === "absent" || (editionPrediction.view === "edition" && adultResolution.kind === "absent")
  /**
   * Tem NOTA de critério? Dono único da pergunta — o botão de avaliar e o card de
   * "Notas por critério" a fazem, e duas cópias divergiriam no primeiro critério novo.
   *
   * 🔴 A régua é "existe nota", NUNCA "existe avaliação de IA": nota pode vir de import
   * ou de edição manual, e um card que sumisse por falta de `ai_evaluations` esconderia
   * número que a obra tem. Pelo mesmo motivo não é `CRITERION_SLUGS.length` — avaliação
   * parcial mostra o que tem.
   */
  const hasCriteriaScores = Object.keys(scoreMap).length > 0
  // Só busca a procedência da calibração se ALGUMA nota veio dela — na esmagadora maioria
  // das obras (37 notas em 8.811, medido) isto não chega a virar consulta.
  const calibrationProvenance = Object.values(scoreSourceMap).includes("ai_calibrated")
    ? await getCalibrationProvenanceForWork(work.id as string)
    : null
  // 18+ oficial = works.is_adult (COALESCE(adult_override, adult_auto), migração
  // 161) — alimentado pelas 59 tags curadas do content_indicator + override humano,
  // NÃO pela nota da IA. Fallback pra nota enquanto a coluna não existe (pré-migração).
  const adultScore = scoreMap["adult_content"]
  const isAdult =
    typeof work.is_adult === "boolean"
      ? work.is_adult
      : adultScore != null && adultScore >= 7
  const gateAdult = isAdult && hideAdultContent
  /** Quem oculta 18+ e abriu a R18 de uma mixed: mostra só depois de confirmar (preferência intacta). */
  const gateR18Edition = editionResolution?.requiresConfirmation === true
  // Faixas ideais do perfil (criterion_preferences): a cor e a barra medem o FIT (distância da sua
  // faixa), não a altura no catálogo. Sem entrada pro slug → tier neutro, sem zona ideal na barra.
  const criterionPrefs = (tasteProfileRow?.profile.criterion_preferences ?? {}) as Partial<
    Record<string, { ideal_min: number; ideal_max: number; weight: number }>
  >

  const aiEvaluations: Array<{
    id: string
    status: string
    model_name: string | null
    prompt_version: string | null
    summary: string | null
    confidence: number | null
    created_at: string
    raw_response?: unknown
    ai_evaluation_scores?: Array<{
      criterion_slug: string
      suggested_score: number | null
      justification: string | null
      accepted_score: number | null
    }>
  }> = work.ai_evaluations ?? []

  const latestAiEval = aiEvaluations
    .filter((e) => e.status === "completed")
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0]
  const latestAiScoreMap = new Map(
    (latestAiEval?.ai_evaluation_scores ?? []).map((score) => [score.criterion_slug, score])
  )
  const reviewUsage = extractReviewUsage(latestAiEval?.raw_response)

  // Proveniência da avaliação IA: UMA fonte pros DOIS selos que a exibem — o do
  // "Resumo da última avaliação IA" (aba Geral) e o de "Notas por critério" (aba
  // Notas). Antes as duas faixas eram escritas em separado, e nada garantia que
  // dissessem a mesma coisa sobre a MESMA avaliação.
  const aiEvalProvenance: AiProvenanceSealProps | null = latestAiEval
    ? {
        title: "Avaliação por IA",
        model: latestAiEval.model_name,
        promptVersion: latestAiEval.prompt_version,
        at: latestAiEval.created_at,
        extra: [
          {
            label: "Confiança",
            value:
              latestAiEval.confidence != null
                ? `${(latestAiEval.confidence * 100).toFixed(0)}%`
                : null,
          },
          ...(reviewUsage
            ? [{ label: "Reviews", value: reviewUsageLabel(reviewUsage).text }]
            : []),
        ],
        note: reviewUsage ? reviewUsageLabel(reviewUsage).title : undefined,
      }
    : null

  const genres = Array.isArray(work.genres) ? work.genres.filter(Boolean) : []
  // Na versão NORMAL de uma mixed, saem as tags da R18 E as adultas de edição desconhecida (régua de 3
  // classes pelas flags do banco); as compartilhadas ficam. Ver lib/editions/edition-content.ts.
  const rawTags = (Array.isArray(work.tags) ? work.tags.filter(Boolean) : []) as Array<WorkTagForDisplay | string>
  const tags: Array<WorkTagForDisplay | string> =
    isMixedWork && activeEdition === "normal"
      ? (() => {
          const objetos = rawTags.filter((t): t is WorkTagForDisplay => typeof t !== "string")
          const visiveis = new Set(tagsForEdition(withTagFlags(objetos, tagEditionFlags), "normal").map((t) => t.id))
          // Tag sem id não tem flag a consultar: oculta na normal (lado seguro).
          return objetos.filter((t) => typeof t.id === "string" && visiveis.has(t.id))
        })()
      : rawTags
  // Os dois selos de conteúdo saem de UMA decisão, pela estrutura editorial — não pela versão aberta.
  const contentBadge = workContentBadge({ isMixed: isMixedWork, isAdult })
  // Classificação etária da versão aberta (`ageRatingFor`). Obra 18+ sem versão leve já tem o selo
  // "🔞 18+", que É a classificação dela — o selo de idade só aparece fora desse caso.
  const ageRating = ageRatingFor({ isMixed: isMixedWork, isAdult, activeEdition, rows: ageRatingRows })
  // Avisos de conteúdo do digest de reviews — o MESMO dado e a MESMA régua do card de reviews
  // (`displayableContentWarnings`). Zero query: `getWorkReviews` já trouxe o digest acima.
  // Na versão normal, sai o aviso que descreve só a R18 (sexo explícito); violência sexual, violência
  // e temas gerais ficam — são da história, que é a mesma nas duas edições.
  const contentWarnings = warningsForEdition(displayableContentWarnings(reviewsSnapshot.digest), activeEdition, (w) =>
    typeof w === "string" ? w : JSON.stringify(w),
  )
  const editionReviews = reviewsForEdition(reviewsSnapshot, activeEdition)
  const contentWarningsProvenance: AiProvenanceSealProps = {
    title: "Avisos resumidos por IA",
    model: aiProvenance.review_digest?.model ?? null,
    promptVersion: aiProvenance.review_digest?.promptVersion ?? null,
    at: reviewsSnapshot.digestAt,
    extra:
      reviewsSnapshot.digestN != null
        ? [{ label: "Base", value: `${reviewsSnapshot.digestN} reviews de leitores` }]
        : undefined,
  }
  const primaryCover = pickPrimaryCover(work.work_covers)
  const primarySynopsis = pickPrimarySynopsis(work.work_synopses)
  // Quantas sinopses de fonte alimentaram a consolidação (só as com texto — a mesma
  // regra do SynopsesViewer, senão o selo prometeria uma fonte que a tela não lista).
  const synopsisSourceCount = ((work.work_synopses ?? []) as Array<{ text?: string | null }>).filter(
    (s) => (s.text ?? "").trim().length > 0,
  ).length
  // Normaliza cada tag com nome/slug/grupo + stance (perfil ∪ preferências).
  type NormTag = DetailTag & { name: string; slug?: string; groupLabel: string }
  const normalizedTags: NormTag[] = []
  for (const tag of tags as Array<WorkTagForDisplay | string>) {
    const label = typeof tag === "string" ? tag : tag.name
    if (!label) continue
    const slug = typeof tag === "string" ? undefined : tag.slug
    const groupLabel = typeof tag === "string" ? "Sem grupo" : getTagGroupLabel(tag.tag_group_id)
    normalizedTags.push({
      key: typeof tag === "string" ? tag : tag.id ?? tag.slug ?? label,
      label,
      name: label,
      slug,
      groupLabel,
      subGroupName: slug ? subGroupBySlug.get(slug) : undefined,
      stance: resolveTagStance({ slug, name: label }, tagStanceLookup) ?? undefined,
      source: typeof tag === "string" ? null : tag.source ?? null,
      confidence: typeof tag === "string" ? null : tag.confidence ?? null,
    })
  }

  /**
   * Piso/teto de `adult_content` pelas tags de HOJE — é o que permite creditar a nota que o
   * LIMITE definiu, em vez de deixá-la sem autor.
   *
   * 🔴 A régua desta base é "nota trocada diz QUEM trocou", e ela tinha um buraco: a página
   * creditava `ai_edited` ("Ajustada por você") e `ai_calibrated` ("Ajustada pela auditoria"),
   * mas a nota movida pelo limite fica com `source: ai_accepted` e não dizia nada. Medido na
   * nuvem em 2026-08-20: **85 obras** com a nota movida e o limite explicando exatamente o
   * valor — 83 delas sem nenhum outro crédito possível.
   *
   * ⚠️ Calculado AO VIVO, não lido do texto. A justificativa carrega a razão histórica (o
   * backfill de 20/08 a escreveu em 83 fichas); esta linha reflete as tags de agora. Quando
   * uma tag muda de tier, é este crédito que acompanha — e é por isso que ele não deriva da
   * prosa.
   *
   * ⚠️ Sem `contentRatings` (eles vivem nas fontes externas e a página não os carrega), então
   * obra cujo limite venha SÓ da classificação externa não ganha crédito. Falso negativo é o
   * lado seguro: não creditar é o estado de antes; creditar errado seria afirmar procedência.
   */
  const adultContentBounds = computeAdultContentBounds({
    tags: (tags as Array<WorkTagForDisplay | string>).map((t) =>
      typeof t === "string"
        ? { name: t, group: null, scoreTier: null }
        : {
            name: t.name ?? "",
            group: TAG_GROUP_ID_TO_NORMALIZED_SLUG[t.tag_group_id ?? ""] ?? null,
            scoreTier: t.adult_score_tier ?? null,
          },
    ),
    genres: (work.genres ?? []) as string[],
  })

  // Cobertura de proveniência (rodapé do card de tags): quantas vieram de IA.
  const aiTagCount = normalizedTags.filter((t) => t.source === "ai_inferred").length
  const externalTagCount = normalizedTags.length - aiTagCount
  const tagsInferredAt = work.tags_inferred_at ?? null
  // "Passou pela inferência" = flag setada OU já tem tag de IA (histórico pré-flag).
  const tagsInferenceRan = tagsInferredAt != null || aiTagCount > 0

  // Segmenta: Categorias (gêneros, card próprio) › Amadas › Evitadas › Resto.
  // Tags com nome de gênero saem da segmentação (já aparecem em Categorias).
  const byTagLabel = (a: DetailTag, b: DetailTag) => a.label.localeCompare(b.label)
  // Nas Amadas/Evitadas: ênfase 2× primeiro, depois externas antes das inferidas
  // por IA (cada bloco alfabético). O tracejado+ponto já distingue; a ordem agrupa.
  // ⚠️ `strong` precisa ser a 1ª chave: este comparador RESSORTA o que o
  // `segmentTags` já tinha posto em ordem, então omiti-lo desfaz a partição em
  // silêncio — os dois níveis voltam a se intercalar.
  const byProvenanceThenLabel = (a: DetailTag, b: DetailTag) => {
    const strongRank = (t: DetailTag) => (t.stance?.strong ? 0 : 1)
    const aiRank = (t: DetailTag) => (t.source === "ai_inferred" ? 1 : 0)
    return strongRank(a) - strongRank(b) || aiRank(a) - aiRank(b) || a.label.localeCompare(b.label)
  }
  const genreNameSet = lowercasedNameSet(genres)
  const segmented = segmentTags(normalizedTags, (t) => t.stance ?? null, genreNameSet)
  const lovedTags = [...segmented.loved].sort(byProvenanceThenLabel)
  const avoidedTags = [...segmented.avoided].sort(byProvenanceThenLabel)

  // Agrupamento por grupo → sub-grupo. As amadas/evitadas seguem em destaque no
  // topo E reaparecem dentro dos seus grupos (duplicadas, com a cor da stance) —
  // por isso agrupamos TODAS as tags segmentadas, não só o "resto". (Gêneros já
  // saíram na segmentação.)
  const groupableTags = [...segmented.loved, ...segmented.avoided, ...segmented.rest]
  const tagGroupMap = new Map<string, DetailTag[]>()
  for (const t of groupableTags) {
    const groupTags = tagGroupMap.get(t.groupLabel) ?? []
    groupTags.push(t)
    tagGroupMap.set(t.groupLabel, groupTags)
  }
  const tagGroups = Array.from(tagGroupMap.entries())
    .map(([groupName, groupTags]) => {
      // When the group has applied sub-groups, split into collapsible sections.
      let subGroups: Array<{ name: string; tags: DetailTag[] }> | null = null
      if (groupTags.some((t) => t.subGroupName)) {
        const bySub = new Map<string, DetailTag[]>()
        const ungrouped: DetailTag[] = []
        for (const t of groupTags) {
          if (t.subGroupName) {
            const arr = bySub.get(t.subGroupName) ?? []
            arr.push(t)
            bySub.set(t.subGroupName, arr)
          } else ungrouped.push(t)
        }
        subGroups = [...bySub.entries()]
          .map(([name, tgs]) => ({ name, tags: tgs.sort(byTagLabel) }))
          .sort((a, b) => a.name.localeCompare(b.name))
        if (ungrouped.length) subGroups.push({ name: "Outras", tags: ungrouped.sort(byTagLabel) })
      }
      return {
        groupName,
        tags: groupTags.sort(byTagLabel),
        subGroups,
      }
    })
    .sort((a, b) => a.groupName.localeCompare(b.groupName))
  const postReadingScores = POST_READING_SCORE_FIELDS.map((field) => ({
    field,
    label: POST_READING_WEIGHT_LABELS[field],
    score: work[field] == null ? null : Number(work[field]),
  })).filter((item) => item.score != null && Number.isFinite(item.score))
  const hasPostReadingScores = postReadingScores.length > 0

  // Células de veredito em "Notas calculadas": Alinhamento (personal_fit),
  // Veredito IA (alignment_score) e Deep Dive (match_score da última análise).
  // Pessoal (user_score) sempre ocupa a linha toda.
  const fitPresent = work.calculated_scores?.personal_fit != null
  const alignPresent = work.calculated_scores?.alignment_score != null
  const deepDivePresent = lastDeepDive?.match_score != null
  const verdictCount = (fitPresent ? 1 : 0) + (alignPresent ? 1 : 0) + (deepDivePresent ? 1 : 0)
  // No grid de 2 colunas, a ÚLTIMA célula de veredito ocupa a linha toda quando
  // o total é ímpar, pra não deixar uma coluna vazia ao lado.
  const lastVerdict = deepDivePresent ? "deep" : alignPresent ? "align" : fitPresent ? "fit" : null
  const spanLastVerdict = verdictCount % 2 === 1
  // Quantos cards aparecem em "Notas calculadas".
  const calcCardCount = verdictCount + (work.user_score != null ? 1 : 0)

  const sourceOrder = new Map(
    sources.map((source, index) => [normalizePlatformName(source.name), index])
  )
  const platformRatings = ([...(work.platform_ratings ?? [])] as Array<{
    platform: string
    rating: number | null
    vote_count: number
  }>).sort((a, b) => {
    const aOrder = sourceOrder.get(normalizePlatformName(a.platform)) ?? 999
    const bOrder = sourceOrder.get(normalizePlatformName(b.platform)) ?? 999
    if (aOrder !== bOrder) return aOrder - bOrder
    return a.platform.localeCompare(b.platform)
  })

  // Os dois cards ficam lado a lado num grid que os estica à mesma altura: quem decide
  // qual deles quebra em 2 colunas é a CONTAGEM dos dois lados, não a largura (essa entra
  // só como guarda na classe). Ver lib/ui/score-card-columns.ts.
  const scoreColumns = balanceScoreCardColumns({
    calcCount: calcCardCount,
    externalCount: platformRatings.length,
  })
  const calcTwoCols = scoreColumns.calc === 2

  // Mesma soma que o comparador e o recálculo usam (`sumVotes`).
  const totalVotes = sumVotes(platformRatings)
  const ratedPlatforms = platformRatings.filter((pr) => pr.rating != null && pr.vote_count > 0)
  const bayesianAvg =
    ratedPlatforms.length > 0
      ? ratedPlatforms.reduce((sum, pr) => sum + Number(pr.rating) * pr.vote_count, 0) /
        ratedPlatforms.reduce((sum, pr) => sum + pr.vote_count, 0)
      : null
  // Interesse na sinopse (♥ a ♥♥♥♥), preenchido manualmente. Quando vazio,
  // mostramos "—" em vez de inventar uma nota — null sinaliza "sem dado ainda".
  const synopsisInterest = work.synopsis_quality?.trim() || null
  // Interesse manual que veio da aplicação da previsão (não definido à mão) → selo ✨.
  const synopsisFromPrediction = work.synopsis_quality_source === "prediction_applied"

  // Afordância dos controles rápidos da faixa (status + ♥). É o MESMO par de checagens do
  // gate das actions (`ensureReadingStateWriter`) — nunca um critério paralelo, senão a UI
  // oferece um clique que o servidor recusa. Visitante anônimo passa no papel (`leitor` tem
  // `own_state`) mas não tem identidade: sem sessão ele escreveria como o DONO.
  const canEditPersonalState =
    (await ensureSignedIn()).ok && (await ensurePermission("own_state")).ok

  // Mesmo gate das actions de curadoria (ensureAdmin) — pela mesma razão do bloco
  // acima: oferecer um botão que o servidor recusa é pior que não ter botão. Vale
  // pro "Regerar" da sinopse e pro "Editar capas" da galeria.
  const isAdmin = (await ensureAdmin()).ok
  /**
   * "O que impede a Nota Prevista" — só a curadoria vê, e só ela paga a leitura. Aparece quando alguma
   * versão está sem nota (as duas versões de uma mixed, não só a da tela). Régua:
   * `lib/calculations/expected-diagnosis.ts`, que lê os mesmos donos do recálculo.
   */
  const expectedDiagnosisView = isAdmin
    ? await getExpectedDiagnosisView(work.id as string, {
        isArchived: Boolean(work.is_archived),
        isMixed: isMixedWork,
        scoresRow: scoresRowAsRead,
        categoryRows: work.category_scores ?? [],
        editionRows,
      })
    : null
  // A avaliação em vigor: "Desfazer esta avaliação" (migration 231) e os sinais dela (PR 3b). Só a
  // curadoria vê, então só ela paga a leitura.
  const evaluationInForce = isAdmin ? await getEvaluationInForce(work.id as string) : null

  // Piloto da estimativa de arte: só para quem cura. A estimativa é treinada nos rótulos DELA
  // — servi-la a outra pessoa seria o gosto do dono com cara de fato do catálogo.
  const artEvidence = isAdmin
    ? await getArtEvidenceForWork(work.id as string, await getOwnerUserId())
    : null

  // O que o "Gerar tudo" encontraria nesta obra (lib/generate-all/work-pieces.ts). Só pra
  // quem cura — o botão não existe para o leitor —, e o único dado novo é a contagem de
  // reviews úteis, a MESMA do 💬 e da pergunta da criação (`work_card_counts`).
  const generateAllState: GenerateAllWorkState | null = isAdmin
    ? {
        pieces: {
          synopsis: Boolean(work.canonical_synopsis),
          summary: reviewsSnapshot.summary != null,
          digest: reviewsSnapshot.digest != null,
          tags: tagsInferenceRan,
          scores: hasCriteriaScores,
          interest: synopsisPrediction != null,
          verdict: alignPresent,
          embedding: embeddingProvenance != null,
        },
        usefulReviews: (await getWorkTagReviewCounts([work.id as string])).get(work.id as string)?.reviewCount ?? null,
        estimatedUsd: estimateCascadeUsd(),
      }
    : null

  const statusInitial: WorkStatusValues = {
    personal_status:
      personalStatusNameOrDefault(work.personal_status_id) as PersonalStatus,
    personal_status_id: work.personal_status_id ?? null,
    synopsis_quality: work.synopsis_quality ?? null,
    observation_adjustment: work.observation_adjustment ?? 0,
    observations: work.observations ?? null,
    chapters_read: work.chapters_read != null ? Number(work.chapters_read) : null,
    last_read_at: work.last_read_at ?? null,
    user_score: work.user_score ?? null,
    post_story_score: work.post_story_score ?? null,
    post_fl_score: work.post_fl_score ?? null,
    post_ml_score: work.post_ml_score ?? null,
    post_character_development_score: work.post_character_development_score ?? null,
    post_pacing_score: work.post_pacing_score ?? null,
    post_art_visual_score: work.post_art_visual_score ?? null,
    post_impact_immersion_score: work.post_impact_immersion_score ?? null,
    post_originality_score: work.post_originality_score ?? null,
  }

  // Questionário pós-leitura (atributos): carrega notas da IA + avaliação salva.
  // Sempre carregado pra que o fluxo client-side (PostReadingFlow) possa revelar
  // a seção de atributos na hora em que o status vira terminal — sem reload.
  // 🔴 `getSessionUserId()`, nunca `getCurrentUserId()`: este último devolve o DONO sem sessão,
  // e a avaliação de atributos DELE ia parar no payload servido a visitante anônimo
  // (`"existingAssessment":{"action_adventure":5,…}`, medido em 2026-08-03). Não aparecia na
  // tela — o gate de leitura esconde a seção —, mas viajava no HTML. Sem sessão não há
  // avaliação a carregar: a query nem roda.
  const postAttrUserId = await getSessionUserId()
  const [postAttrAi, postAttrExisting] = await Promise.all([
    getLatestAiEvaluationAttributes(work.id as string, configClient),
    postAttrUserId
      ? getExistingPostReadingAssessment(work.id as string, postAttrUserId, configClient)
      : Promise.resolve(null),
  ])

  const categoriesCount = genres.length + tags.length

  // ⚠️ `dataRefreshedDate`/`lastAiEvalDate` saíram junto com a caixa de datas da coluna da
  // capa: as duas datas agora vão CRUAS (ISO) pro `WorkStatePanel`, que as formata pela
  // régua dos selos ✨ ("Ontem às 22:40"). Formatar aqui devolveria a segunda cópia.

  const tabsListClass =
    "h-auto w-full flex flex-wrap justify-start gap-2 bg-transparent rounded-none p-0"

  const tabTriggerClass =
    "flex-1 min-w-[120px] cursor-pointer gap-2.5 rounded-md border border-border bg-card px-4 py-5 text-base font-semibold tracking-normal text-foreground shadow-md transition-all duration-200 hover:bg-primary/5 hover:border-primary/40 hover:text-primary hover:-translate-y-0.5 hover:shadow-lg data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:shadow-[0_0_32px_-2px_hsl(var(--primary)/0.6),0_8px_22px_-6px_hsl(var(--primary)/0.65)] dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground [&_svg]:h-5 [&_svg]:w-5"

  const totalChaptersNum = work.total_chapters != null ? Number(work.total_chapters) : null

  return (
    <WorkStatusGateProvider
      workId={work.id}
      totalChapters={totalChaptersNum}
      publicationStatusId={work.publication_status_id ?? null}
      canEditCatalog={isAdmin}
      initialValues={statusInitial}
      latestAiEvaluation={postAttrAi}
      existingAssessment={postAttrExisting}
      tasteCriteria={tasteCriteria}
      tasteScores={tasteScoresData.scores}
    >
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <div className="flex items-center justify-between gap-3">
        <BackButton />
        <div className="flex flex-wrap items-center gap-2">
          {comixReadUrl && (
            <Button
              asChild
              variant="outline"
              size="default"
              className="border-emerald-500/45 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/60 hover:bg-emerald-500/20 hover:text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/12 dark:text-emerald-300 dark:hover:bg-emerald-500/20 dark:hover:text-emerald-200"
            >
              <a
                href={comixReadUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={
                  comixPending != null && comixPending > 0
                    ? `Abre no Comix — ${comixPending} capítulos não lidos`
                    : "Abre no Comix em nova aba"
                }
              >
                <ExternalLink className="h-4 w-4" />
                Ler no Comix
                {comixPending != null && comixPending > 0 && (
                  <span className="ml-1 rounded-full bg-emerald-500/90 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-emerald-950">
                    {comixPending}
                  </span>
                )}
              </a>
            </Button>
          )}
          <FavoriteToggleButton
            workId={work.id}
            isFavorite={work.is_favorite}
            folders={favoriteFolderMenu.folders}
            memberOf={favoriteFolderMenu.memberOf}
          />
          <StatusActionButton label="Status" size="default" />
          <MoreActionsMenu
            workId={work.id}
            workSlug={id}
            isArchived={work.is_archived}
            isAdult={isAdult}
            adultOverride={work.adult_override ?? null}
            iconOnly
          />
        </div>
      </div>

      {/* Título (alt titles ficam na aba Visão Geral) */}
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-3">
          {/* O botão é IRMÃO do h1, nunca filho: dentro dele o rótulo da ação entraria
              no nome acessível do título da página. E o gap próprio (1) o cola no
              título, em vez do gap-3 que separa os selos. */}
          <div className="flex min-w-0 items-center gap-1">
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-foreground md:text-4xl">
              {work.title}
            </h1>
            <CopyButton value={work.title} label="Copiar o nome da obra" copiedLabel="Nome copiado!" />
          </div>
          {work.is_archived && (
            <span className="inline-flex items-center gap-2 rounded-full border bg-red-50 px-3.5 py-1.5 text-base font-bold text-red-900 dark:bg-red-950/40 dark:text-red-200">
              <Archive className="h-4 w-4" />
              Arquivada
            </span>
          )}
          {!aprovada && <ApprovalBadge />}
          {/* Obra mixed: só "Versão R19 disponível", em qualquer versão aberta; "18+" fica para a obra
              adulta sem versão mais leve. */}
          {contentBadge === "adult" && (
            <span
              className="inline-flex items-center gap-2 rounded-full border border-red-500/40 bg-red-50 px-3.5 py-1.5 text-base font-bold text-red-800 dark:bg-red-950/40 dark:text-red-200"
              title={ageRatingExplanation(ageRating)}
            >
              🔞 18+
            </span>
          )}
          {contentBadge === "r19_edition" && <EditionNoteBadge className="px-3.5 py-1.5 text-base font-bold" />}
          {contentBadge !== "adult" && <AgeRatingBadge view={ageRating} />}
        </div>
      </header>

      {work.is_archived && <ArchivedBanner workId={work.id} />}
      {fichaIncompleta && <IncompleteWorkBanner />}
      {/* Os botões ficam junto do selo, não no menu "Mais": aprovar é a decisão principal
          numa obra que chega assim, e item escondido em dropdown vira item não usado. */}
      {!aprovada && <ApprovalActions workId={work.id} />}

      <ComixResolutionWatcher workId={work.id} createdAt={work.created_at} />
      <UpdateProgressWatcher workId={work.id} />

      {/* Obra mixed: UMA obra, DUAS edições. O seletor fica antes das abas porque vale para a página
          inteira (nota, tags, avisos, reviews, Nota Prevista). Só mixed — single, r18_only e unknown
          têm uma edição só. */}
      {editionResolution && (
        <EditionSelector
          basePath={`/catalog/${id}`}
          resolution={editionResolution}
          r18OnlyInExtras={r18ExtrasWorkIds?.has(work.id as string) ?? false}
        />
      )}

      <Tabs defaultValue="overview" className="w-full">
        {/* Tabs navbar (full width, 5 abas com wrap responsivo) */}
        <TabsList className={tabsListClass}>
          <TabsTrigger value="overview" className={tabTriggerClass}>
            <LayoutDashboard />
            <span className="hidden sm:inline">Visão Geral</span>
            <span className="sm:hidden">Geral</span>
          </TabsTrigger>
          <TabsTrigger value="ai" className={tabTriggerClass}>
            <BrainCircuit />
            <span className="hidden sm:inline">Análise da IA</span>
            <span className="sm:hidden">IA</span>
          </TabsTrigger>
          <TabsTrigger value="scores" className={tabTriggerClass}>
            <BarChart3 />
            <span className="hidden sm:inline">Notas & Avaliações</span>
            <span className="sm:hidden">Notas</span>
          </TabsTrigger>
          <TabsTrigger value="status" className={tabTriggerClass}>
            <User />
            <span className="hidden sm:inline">Meu Status</span>
            <span className="sm:hidden">Status</span>
          </TabsTrigger>
          <TabsTrigger value="recommendations" className={tabTriggerClass}>
            {/* Lightbulb e não ✨: a aba é NAVEGAÇÃO. O ✨ é a marca de "um modelo escreveu
                isto" (e, em botão, de "esta ação chama um modelo") — numa aba ele não abre
                proveniência nenhuma e gasta a marca. */}
            <Lightbulb />
            <span className="hidden sm:inline">Recomendações</span>
            <span className="sm:hidden">Recom.</span>
          </TabsTrigger>
          <TabsTrigger value="tags" className={tabTriggerClass}>
            <TagsIcon />
            <span className="hidden sm:inline">Gêneros e Tags</span>
            <span className="sm:hidden">Tags</span>
            {categoriesCount > 0 && (
              <span className="ml-1 rounded-full bg-current/20 px-1.5 py-0.5 text-[11px] font-bold leading-none">
                {categoriesCount}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        {/* Stat strip persistente — dividido discretamente em Geral | Pessoal */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {/* Geral: ano, capítulos, publicação */}
          <div className="flex divide-x divide-border/40 rounded-lg border border-border/40 bg-card/20 overflow-hidden">
            {work.year != null && (
              <div className="flex flex-1 flex-col items-center justify-center gap-0.5 px-3 py-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Ano
                </span>
                <span className="text-sm font-mono font-semibold text-foreground">
                  {work.year}
                </span>
              </div>
            )}
            <QuickChaptersCell
              workId={work.id}
              totalChapters={totalChaptersNum}
              chaptersRead={work.chapters_read != null ? Number(work.chapters_read) : null}
              publicationStatusId={work.publication_status_id ?? null}
              personalStatusId={work.personal_status_id ?? null}
              canEdit={canEditPersonalState}
            />
            <div className="flex flex-1 flex-col items-center justify-center gap-0.5 px-3 py-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Publicação
              </span>
              <PublicationStatusBadge
                statusId={work.publication_status_id}
                hiatusKind={work.hiatus_kind ?? null}
                hiatusKindConfidence={work.hiatus_kind_confidence ?? null}
                publicationStatusNote={work.publication_status_note ?? null}
              />
            </div>
          </div>

          {/* Pessoal: status pessoal, interesse, nota esperada.
              As duas primeiras células são EDITÁVEIS in-loco (menu de status / corações ♥), assim
              como "Capítulos" no card Geral acima — a faixa fica fora do <TabsContent>, então os
              atalhos valem nas 5 abas. Status terminal (Finished/Dropped) ou capítulos cruzando
              20% do total abrem "Meu Status" sozinhos (WorkStatusGateProvider). */}
          <div className="flex divide-x divide-border/40 rounded-lg border border-border/40 bg-card/20 overflow-hidden">
            <QuickStatusCell
              workId={work.id}
              statusId={work.personal_status_id ?? null}
              publicationStatusId={work.publication_status_id ?? null}
              chaptersRead={work.chapters_read != null ? Number(work.chapters_read) : null}
              totalChapters={totalChaptersNum}
              canEdit={canEditPersonalState}
            />
            <QuickInterestCell
              workId={work.id}
              value={synopsisInterest}
              fromPrediction={synopsisFromPrediction}
              canEdit={canEditPersonalState}
            />
            {work.calculated_scores?.expected_score != null ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-0.5 px-3 py-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {work.user_score != null ? "Prevista / Real" : LABELS.expected_score.full}
                </span>
                {work.user_score != null ? (
                  <div className="flex items-center gap-1.5">
                    <ScoreBadge
                      score={work.calculated_scores.expected_score}
                      size="md"
                      showStub={work.calculated_scores?.expected_is_stub ?? false}
                      thresholds={scoreThresholds?.expected}
                    />
                    <span className="font-mono text-sm text-muted-foreground/50">/</span>
                    <ScoreBadge
                      score={work.user_score}
                      size="md"
                      thresholds={scoreThresholds?.expected}
                    />
                  </div>
                ) : (
                  <ScoreBadge
                    score={work.calculated_scores.expected_score}
                    size="md"
                    showStub={work.calculated_scores?.expected_is_stub ?? false}
                    thresholds={scoreThresholds?.expected}
                  />
                )}
              </div>
            ) : (
              // Sem os 9 atributos IA → expected_score é null (não existe nota
              // "parcial"). Mostra "—" no mesmo slot em vez de sumir, espelhando o
              // fallback do Interesse ao lado.
              <div className="flex flex-1 flex-col items-center justify-center gap-0.5 px-3 py-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {LABELS.expected_score.full}
                </span>
                <span
                  title={
                    predictionHiddenForEdition
                      ? `Nota Prevista não calculada para a ${activeEdition === "r18" ? "versão R18" : "versão normal"}`
                      : "Aparece após a avaliação IA dos atributos da obra"
                  }
                >
                  <ScoreBadge score={null} size="md" />
                </span>
              </div>
            )}
          </div>
        </div>

        {/* O que impede a Nota Prevista — só a curadoria (o view só existe com isAdmin). Fora do
            <TabsContent>, como a faixa acima: o "–" dela aparece nas seis abas. */}
        {expectedDiagnosisView && (
          <div className="mt-3">
            <ExpectedBlockersPanel view={expectedDiagnosisView} />
          </div>
        )}

        {/* Avisos de conteúdo — temas sensíveis relatados nas reviews. Só na Visão Geral e FORA
            do AdultGate: o portão desfoca tudo que está abaixo, e o aviso é justamente o que
            ajuda a decidir se vale revelar. Aviso NÃO é 18+ (quem decide o 18+ é is_adult).
            ⚠️ É um conteúdo EXTRA da aba (`TabsExtraContent`) porque o painel das abas mora
            DENTRO do portão — e extra, não um 2º tabpanel: o gatilho segue apontando só para
            o painel principal. */}
        {contentWarnings.length > 0 && (
          <TabsExtraContent value="overview" className="mt-3">
            <ContentWarningsSummary warnings={contentWarnings} provenance={contentWarningsProvenance} />
          </TabsExtraContent>
        )}

        {/* Layout principal: sidebar (capa + ações) | conteúdo da aba.
            Envolto no AdultGate: se a obra é 18+ E o usuário optou por ocultar,
            capa + conteúdo saem desfocados atrás de um portão de revelar. */}
        <AdultGate
          gated={gateAdult || gateR18Edition}
          variant={gateR18Edition && !gateAdult ? "r18-edition" : "work"}
          normalHref={`/catalog/${id}?edition=normal`}
        >
        <div className="mt-5 grid gap-6 md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)]">
          {/* Sidebar persistente — visível em todas as abas */}
          <aside className="space-y-4">
            <div className="w-full max-w-[260px] justify-self-center md:justify-self-start">
              <WorkCoverGallery
                title={work.title}
                fallbackUrl={primaryCover}
                covers={work.work_covers ?? []}
                editHref={isAdmin ? `/catalog/${id}/edit?covers=advanced` : null}
              />
            </div>

            {/* ⚠️ As datas ("Última avaliação em / Atualizada em") e os chips de fonte
                saíram daqui em 2026-08-13: viraram as colunas Frescor e Matéria-prima do
                painel "Estado da obra", no topo da Visão Geral. Estavam na coluna da capa
                por proximidade com a ficha, mas respondiam a mesma pergunta que o número
                de reviews da avaliação (enterrado num tooltip) e o Veredito desatualizado
                (visível só dentro da aba de Notas) — três lugares pra uma pergunta só. */}
          </aside>

          {/* Coluna do conteúdo das abas */}
          <div className="min-w-0">
            <TabsContent value="overview" className="mt-0 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {/* O espelho do leitor para os botões do curador desta mesma faixa: quem não
                    pode raspar fonte externa em produção enfileira o pedido aqui, no lugar
                    onde o curador tem "Atualizar dados". Some para o curador. */}
                <CurationRequestActions
                  workId={work.id}
                  pedidosAbertos={meusPedidos}
                  fichaIncompleta={fichaIncompleta}
                />
                <UpdateDataActionButton
                  workId={work.id}
                  currentWork={{
                    title: work.title,
                    originalTitle: work.original_title,
                    synopsis: primarySynopsis,
                    coverUrl: primaryCover,
                    publicationStatus: getPublicationStatusNameById(work.publication_status_id) ?? "Unknown",
                    totalChapters: work.total_chapters != null ? Number(work.total_chapters) : null,
                    observations: work.observations,
                  }}
                  currentCovers={(work.work_covers ?? []).map(
                    (c: { url: string; source?: string | null; is_primary?: boolean }) => ({
                      url: c.url,
                      source: c.source,
                      isPrimary: c.is_primary,
                    })
                  )}
                  archivedCovers={archivedCovers}
                  currentSynopses={(work.work_synopses ?? []).map(
                    (s: { source?: string | null; text: string; is_primary?: boolean }) => ({
                      source: s.source ?? "manual",
                      text: s.text,
                      isPrimary: Boolean(s.is_primary),
                    })
                  )}
                />
                <GenerateAllBanner
                  compact
                  workId={work.id}
                  workTitle={work.title}
                  initialStatus={(work as { cascade_status?: CascadeStatus }).cascade_status ?? "idle"}
                  workState={generateAllState}
                  currentWork={{
                    title: work.title,
                    originalTitle: work.original_title,
                    synopsis: primarySynopsis,
                    coverUrl: primaryCover,
                    publicationStatus: getPublicationStatusNameById(work.publication_status_id) ?? "Unknown",
                    totalChapters: work.total_chapters != null ? Number(work.total_chapters) : null,
                    observations: work.observations,
                  }}
                  currentCovers={(work.work_covers ?? []).map(
                    (c: { url: string; source?: string | null; is_primary?: boolean }) => ({
                      url: c.url,
                      source: c.source,
                      isPrimary: c.is_primary,
                    })
                  )}
                  archivedCovers={archivedCovers}
                  currentSynopses={(work.work_synopses ?? []).map(
                    (s: { source?: string | null; text: string; is_primary?: boolean }) => ({
                      source: s.source ?? "manual",
                      text: s.text,
                      isPrimary: Boolean(s.is_primary),
                    })
                  )}
                />
                {devAiCost && (
                  <div className="ml-auto">
                    <DevWorkAiCost summary={devAiCost} baseline={devFromScratchBaseline} />
                  </div>
                )}
              </div>
              <AltTitlesChips
                title={work.title}
                originalTitle={work.original_title}
                alternativeTitles={work.alternative_titles}
              />
              {/* "Em que pé está esta obra?" — matéria-prima, frescor e pendências num lugar
                  só. Antes eram três: duas caixinhas embaixo da capa (que saíram), o tooltip
                  do selo ✨ (quantas reviews foram ao prompt) e um chip que só existia dentro
                  da aba de Notas (o Veredito desatualizado). */}
              <WorkStatePanel
                reviews={{
                  total: reviewsSnapshot.total + reviewsSnapshot.manual.length,
                  sources: new Set([
                    ...reviewsSnapshot.bySource.map((s) => s.source),
                    ...reviewsSnapshot.manual.map((r) => r.source),
                  ]).size,
                  digestN: reviewsSnapshot.digestN,
                  evalLabel: reviewUsage ? reviewUsageLabel(reviewUsage).text : null,
                  newSinceEval: Boolean(
                    (work as { ai_eval_reviews_stale?: boolean | null }).ai_eval_reviews_stale,
                  ),
                }}
                dates={{
                  created: (work as { created_at?: string | null }).created_at ?? null,
                  refreshed: (work as { data_refreshed_at?: string | null }).data_refreshed_at ?? null,
                  evaluated: latestAiEval?.created_at ?? null,
                  reviews: reviewsSnapshot.fetchedAt,
                  tags: tagsInferredAt,
                  lastRead: (work as { last_read_at?: string | null }).last_read_at ?? null,
                }}
                // `work_tags` inteiro — a matéria-prima do Alinhamento. NÃO somar
                // `genres`: são tabelas diferentes e o recalc só lê `work_tags`.
                tagCount={tags.length}
                externalIds={externalIdMap}
                pending={{
                  verdictStale: Boolean(work.calculated_scores?.alignment_stale),
                  neverEvaluated: work.ai_eval_status === "pending",
                  noDigest: reviewsSnapshot.digest == null,
                }}
              />
              <Card className="gap-2 py-4 bg-card/50">
                <CardHeader className="px-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4.5 w-4.5 text-muted-foreground" />
                      <CardTitle className="text-base font-bold text-foreground">Sinopses</CardTitle>
                      {/* ⚠️ Só quando existe sinopse canônica. Sem ela o card mostra as
                          originais das fontes, que NÃO são de IA — o selo ali afirmaria
                          uma coisa falsa sobre texto de terceiro. */}
                      {work.canonical_synopsis && (
                        <AiProvenanceSeal
                          title="Sinopse consolidada por IA"
                          model={aiProvenance.synopsis_consolidator?.model}
                          promptVersion={aiProvenance.synopsis_consolidator?.promptVersion}
                          // A data sai da COLUNA da obra, não do log: ela existe pra toda obra
                          // com sinopse canônica, enquanto o log só cobre de 03/07/2026 pra cá.
                          at={
                            (work as { canonical_synopsis_at?: string | null }).canonical_synopsis_at ??
                            aiProvenance.synopsis_consolidator?.at
                          }
                          extra={[
                            {
                              label: "Fontes",
                              value: synopsisSourceCount > 0 ? `${synopsisSourceCount} sinopses` : null,
                            },
                          ]}
                          note="O texto acima é escrito por um modelo a partir das sinopses das fontes."
                        />
                      )}
                    </div>
                    {isAdmin && <RegenerateSynopsisAction workId={work.id as string} />}
                  </div>
                </CardHeader>
                <CardContent className="px-4">
                  <SynopsesViewer
                    synopses={work.work_synopses}
                    canonical={work.canonical_synopsis as string | null | undefined}
                    maxLines={20}
                    className="text-sm leading-6 text-foreground/85"
                  />
                  <SynopsisQualitySuggestion
                    workId={work.id as string}
                    manualValue={(work.synopsis_quality as SynopsisQuality | null) ?? null}
                    manualFromPrediction={synopsisFromPrediction}
                    canEditManual={canEditPersonalState}
                    hasCanonicalSynopsis={Boolean(work.canonical_synopsis)}
                    readiness={interestReadiness}
                    isPaid={isPaidPlan}
                    prediction={
                      synopsisPrediction
                        ? {
                            predictedQuality: synopsisPrediction.predictedQuality,
                            justification: synopsisPrediction.justification,
                            confidence: synopsisPrediction.confidence,
                            stale: synopsisPrediction.stale,
                            predictedAt: synopsisPrediction.predictedAt,
                            modelName: synopsisPrediction.modelName,
                          }
                        : null
                    }
                  />
                </CardContent>
              </Card>
              {/* Estrutura de abertura — flashforward ou início cronológico.
                  Fica na VISÃO GERAL, junto da sinopse, e não em "Notas & Avaliações": é fato
                  narrativo sobre a obra, não nota. E fica na coluna principal, não na sidebar,
                  porque a CITAÇÃO que sustenta o veredito precisa caber na tela — numa faixa de
                  240px ela viraria tooltip, e a régua do selo ✨ é o contrário: procedência no
                  tooltip, prova e estado à vista. */}
              <OpeningStructureCard
                workId={work.id as string}
                row={openingStructure}
                canOverride={isAdmin}
                canRunAi={canAi}
              />
              <BatchCreatedNavigator currentId={work.id} />
            </TabsContent>

            <TabsContent value="ai" className="mt-0 space-y-6">
      {/* Aba ANÁLISE DA IA (2026-08-13). A régua das abas não é procedência, é o que se
          faz com o conteúdo: aqui mora a LEITURA da obra pela IA (atributos com
          justificativa, síntese das reviews, estimativa de arte, deep dive); a comparação
          com o catálogo — Nota Prevista, Alinhamento, Veredito — fica em
          "Notas & Avaliações"; e o que descreve a obra pra decidir a leitura fica na Visão
          Geral. Se a régua fosse procedência, a sinopse consolidada (escrita por modelo)
          teria que vir pra cá e o Veredito sairia de perto dos números comparáveis.

          Os botões seguem a régua da página: a ação mora onde o resultado aparece. Por
          isso "Avaliar com IA" e o Deep Dive vivem aqui, e o "Gerar tudo" — que não
          pertence a nenhum resultado, porque cria todos — segue no topo da Visão Geral. */}
      <AiEvaluationButton
        workId={work.id}
        workTitle={work.title}
        hasCriteriaScores={hasCriteriaScores}
        coverUrl={primaryCover}
        evaluationInForce={evaluationInForce}
        externalEditorEnabled={externalEditorEnabled}
        externalReviews={externalManualReviews}
      />
      {/* Notas por critério.
          🔴 SEM nota nenhuma o bloco não some por estética — ele MENTE: a grade desenha as 9
          linhas com "–", cada uma com a barra de faixa vazia, e o painel lateral abre no
          primeiro critério mostrando só o ícone e o nome. Uma tela inteira afirmando que a
          obra foi analisada e não pontuou, quando o que houve é que ninguém avaliou ainda —
          e é o estado por onde TODA obra nova passa.
          ⚠️ O preço, medido em 20/08/2026 na nuvem: 3 obras ativas estão sem nota (as três
          `skipped`) e em 2 delas existe um `summary` de avaliação que deixa de aparecer.
          Aceito — avaliação que não virou nota não é o estado da obra, e um card chamado
          "Notas por critério" sem uma única nota erra no próprio título. */}
      {hasCriteriaScores && (
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="h-4.5 w-4.5 text-muted-foreground" />
            <CardTitle className="text-base font-bold text-foreground">Notas por critério</CardTitle>
            {/* Mesmo objeto de proveniência do "Resumo da última avaliação IA": as
                9 notas e o resumo saem da MESMA avaliação. */}
            {aiEvalProvenance && <AiProvenanceSeal {...aiEvalProvenance} />}
            {/* A porta do dicionário mora AQUI, e não no chip de faixa: quem está olhando as
                9 notas de uma obra é exatamente quem quer saber o que elas significam. */}
            <GlossaryLink href="/guide/attributes">O que cada nota quer dizer</GlossaryLink>
          </div>
        </CardHeader>
        <CardContent>
          {/* O resumo da avaliação abre o bloco, em vez de ser um card próprio na Visão
              Geral. Medido em 400 obras (13/08/2026): ele sobrepõe só 4,4% do vocabulário
              da sinopse — não é redundante com ela —, mas 46% do das justificativas logo
              abaixo (p90 61,5%). Ou seja: ele NÃO conta o enredo, ele caracteriza tom e
              tipo, que é exatamente o contexto que as nove notas pedem. Empilhado sob a
              sinopse eram dois parágrafos cinzas disputando o mesmo olhar. */}
          {latestAiEval?.summary && !hideOnNormal(latestAiEval.summary) && (
            <p className="mb-4 border-b border-border/50 pb-3.5 whitespace-pre-line text-sm leading-6 text-foreground/85">
              {latestAiEval.summary}
            </p>
          )}
          {latestAiEval?.summary && hideOnNormal(latestAiEval.summary) && (
            <p className="mb-4 border-b border-border/50 pb-3.5 text-sm leading-6 text-muted-foreground">
              O resumo da avaliação cita conteúdo sexual explícito, que é da versão R18 — ele não é mostrado
              como se descrevesse a versão normal.
            </p>
          )}
          {/* 🔴 GRADE COMPACTA (2026-08-19): a lista mostra nome, nota e faixa; a
              justificativa de UM critério abre por vez. Antes eram 9 cards com a prosa toda
              aberta, e a altura do bloco era refém do quanto o modelo escreveu — medido:
              1.687px no desktop (63% da aba) e 4.244px no iPhone SE (70%, 6,4 telas).
              O cálculo por critério continua AQUI, no servidor; o cliente só arruma e abre. */}
          {(() => {
            const itens: CriterioItem[] = []
            const detalhes: React.ReactNode[] = []
            // Leitura: o legado misto sai da grade (ver lib/criteria/visible.ts). Ele continua
            // no cálculo e na curadoria — só não é mais afirmado ao leitor.
            for (const slug of VISIBLE_CRITERION_SLUGS) {
              const info = CRITERIA_INFO[slug]
              const score = scoreMap[slug]
              const aiScore = latestAiScoreMap.get(slug)
              const pref = criterionPrefs[slug]
              const hasIdeal = !!pref && pref.weight >= 0.05
              // Cor/tier pela faixa ideal do perfil; sem pref → neutro (não pinta como se fosse fit).
              const tier: CriterionTier =
                score == null ? "neutral" : pref ? pickCriterionTierByRange(score, pref) : "neutral"
              // A faixa é DERIVADA da nota vigente, nunca da prosa da IA — ver `bandForScore`
              // para os três jeitos silenciosos de a faixa citada apodrecer.
              // 🔴 A prosa tem que seguir o NÚMERO. Quando a auditoria reescreveu a nota, a
              // justificativa da avaliação fala de outro valor (medido: 28 das 37 notas
              // calibradas, a 1,79 ponto de distância) — então quem explica é a sugestão que de
              // fato moveu o número, e o rótulo diz de onde ela veio.
              const calibrated = calibrationProvenance?.get(slug) ?? null
              // ⚠️ `!!calibrated` continua exigido: o crédito imprime a nota ANTERIOR e a data,
              // que vêm da proveniência. Sem ela, o rótulo prometeria um "antes" que não tem.
              const isCalibratedSource = scoreSourceMap[slug] === "ai_calibrated" && !!calibrated
              // 🔴 Nota que VOCÊ editou também precisa dizer isso: medido em 2026-08-17, das 20
              // justificativas que contradizem a nota exibida, 19 são exatamente isto e só 1 é o
              // modelo se contradizendo. Não é erro, é troca de autor sem crédito.
              const iaSuggested = aiScore?.suggested_score ?? null
              /**
               * 🔴 QUEM decidiu a nota sai de um dono único (`autorDaNota`), compartilhado com
               * `scripts/coherence-audit.ts --tela`. Com a régua escrita nos dois lados, a
               * auditoria aprovaria exatamente as fichas que a tela deixa sem crédito — o
               * instrumento confirmando o defeito que ele existe para pegar.
               */
              const autor = autorDaNota({
                source: scoreSourceMap[slug],
                exibida: score,
                proposta: iaSuggested,
                // Só `adult_content` tem clamp; nos outros oito o limite não existe.
                limiteExplica:
                  slug === "adult_content" &&
                  score != null &&
                  iaSuggested != null &&
                  clampAdultContentScore(iaSuggested, adultContentBounds) === score,
              })
              /**
               * 🔴 Correção da curadoria (migration 230): a nota é a da correção, com MOTIVO. Vale
               * pela presença da correção, não pela distância à sugestão — depois de uma reavaliação
               * a IA pode concordar com a correção, e ela continua sendo quem decidiu.
               */
              const correcao =
                scoreSourceMap[slug] === "curator_corrected" ? (criterionCorrections.get(slug) ?? null) : null
              const isUserEdited = autor === "curadoria" && correcao == null && !(isMixedWork && slug === "adult_content")
              /**
               * Quarto autor (migration 197): a nota é HERDADA do critério misto — cópia do
               * `fantasy_nobility` da obra, com `source: legacy_split_copy`. Nenhum modelo a
               * produziu para este critério, e por isso ela não tem justificativa própria.
               */
              const isHerdado = autor === "legado"
              /**
               * 🔴 Terceiro autor possível: o LIMITE de `adult_content`. Ele move a nota e
               * deixa `source: ai_accepted`, então até 2026-08-20 essa nota era a única sem
               * crédito nenhum — medido: 85 obras, 83 delas sem outro autor possível.
               *
               * ⚠️ A precedência é HUMANO → auditoria → limite, e não é arbitrária: quando a
               * curadora escolhe o mesmo número que o limite imporia (aconteceu em 2 obras),
               * nenhum dado distingue quem decidiu, e creditar a máquina por uma decisão dela
               * é o erro mais caro dos dois.
               *
               * ⚠️ A régua é `clamp(sugerida) === exibida` — o limite tem que explicar
               * EXATAMENTE o valor. "A nota subiu e existe um piso" não basta: outras 4 notas
               * do catálogo estão movidas por caminhos que este crédito não deve reivindicar.
               */
              const isBoundLimited = autor === "limite" && !(isMixedWork && slug === "adult_content")
              const isCalibrated = isCalibratedSource
              /**
               * 🔴 Obra mixed, `adult_content`: a nota é a da EDIÇÃO ativa e quem fala por ela é a
               * procedência da edição — não a justificativa da avaliação, que leu as DUAS edições
               * misturadas. Exceção: a nota reaproveitada (`reused_existing`) É a da avaliação, e a
               * justificativa dela é a prova da atribuição.
               */
              const isEditionScore = isMixedWork && slug === "adult_content"
              const editionUsesEval = isEditionScore && adultResolution.kind === "edition" && adultResolution.row.source === "reused_existing"
              const rawSourceText = isCalibrated ? calibrated.justification : aiScore?.justification
              const sourceText = isEditionScore && !editionUsesEval ? null : rawSourceText
              const textHiddenOnNormal = !isEditionScore && hideOnNormal(sourceText)
              const parsed = sourceText && !textHiddenOnNormal ? parseJustification(sourceText) : null
              const band = score != null ? bandForScore(score) : null
              const [bandLo, bandHi] = band ? bandBarBounds(band) : [null, null]

              itens.push({
                slug,
                nome: info.name,
                notaTexto: score != null ? score.toFixed(1) : null,
                // A ORDEM das faixas sai da rubrica, não de uma lista escrita aqui.
                faixaIndex: band ? RUBRIC_BANDS.indexOf(band as (typeof RUBRIC_BANDS)[number]) : -1,
                faixaLabel: band,
                pillClass: criterionTierPillClass(tier),
              })

              detalhes.push(
                <div key={slug} className="flex flex-col gap-2.5">
                  {/* No card ESTREITO este cabeçalho é redundante: a linha que acabou de ser
                      tocada já diz o nome e a nota, a 40px daqui. Ele existe para o painel
                      LATERAL, que não tem linha vizinha. */}
                  <div className="hidden items-center gap-2.5 @2xl:flex">
                    <span className="grid h-[52px] w-[52px] shrink-0 place-items-center">
                      <CriterionIcon slug={slug} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <CriterionTitleTooltip name={info.name} description={info.description} multiline />
                    </div>
                    {score != null && (
                      <div
                        className={cn(
                          "grid h-9 min-w-[52px] shrink-0 place-items-center rounded-md px-2 font-mono text-lg font-bold leading-none",
                          criterionTierPillClass(tier),
                        )}
                      >
                        {score.toFixed(1)}
                      </div>
                    )}
                  </div>
                  {band && (
                    <CriterionBandChip
                      band={band}
                      label={rubricTitle(slug, band)}
                      rubric={rubricForBand(slug, band)}
                    />
                  )}
                  {isUserEdited && (
                    <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                      Ajustada por você · a IA sugeria {iaSuggested!.toFixed(1)}
                    </p>
                  )}
                  {correcao && (
                    /* Procedência, sem cor de estado, como os outros créditos. O motivo é o texto
                       que explica ESTE número; a justificativa da IA fica recolhida logo abaixo. */
                    <div className="space-y-1">
                      <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                        Corrigida pela curadoria
                        {iaSuggested != null ? ` · a IA sugeria ${Number(iaSuggested).toFixed(1)}` : ""}
                      </p>
                      <p className="text-xs leading-relaxed text-foreground/90">{correcao.reason}</p>
                    </div>
                  )}
                  {isBoundLimited && (
                    /* Mesmo vocabulário do realinhamento que a prosa usa ("definida pelo limite
                       obrigatório"): duas superfícies falando do mesmo fato precisam falar
                       igual, senão viram dois nomes pra mesma coisa a dois centímetros. */
                    <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                      Definida pelo limite obrigatório · a IA sugeria {iaSuggested!.toFixed(1)}
                    </p>
                  )}
                  {isHerdado && (
                    /* Procedência, não estado — mesma régua dos outros três créditos: sem cor,
                       porque âmbar aqui significaria "desatualizado" (ver STATUS_TONE), e a nota
                       herdada não está desatualizada: ela nunca foi avaliada separadamente.
                       ⚠️ Marca DISCRETA de propósito: no dia do seed ela vale para ~99,7% das
                       fichas, e um chip visível em toda obra é o alarme que ninguém lê. */
                    <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                      Herdada do critério combinado · ainda não avaliada separadamente
                    </p>
                  )}
                  {isCalibrated && (
                    /* Procedência, não estado: o selo ✨ do card credita a avaliação, e esta nota
                       não veio dela. Sem cor de estado — âmbar aqui significaria "desatualizado",
                       que é outra coisa (ver STATUS_TONE). */
                    <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                      Ajustada pela auditoria
                      {calibrated.appliedAt ? ` · ${formatProvenanceWhen(calibrated.appliedAt)}` : ""}
                      {` · antes ${calibrated.previousScore.toFixed(1)}`}
                    </p>
                  )}
                  {isEditionScore && editionProvenance && activeEdition && (
                    /* Procedência da nota DA EDIÇÃO — sem cor de estado, como os outros créditos. O
                       baseline diz que NÃO é avaliação: é o que impede o 5,0 de ser lido como "a IA leu". */
                    <div className="space-y-1">
                      <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                        {EDITION_LABEL[activeEdition]} · {editionProvenance.label}
                      </p>
                      <p className="text-xs leading-relaxed text-muted-foreground">{editionProvenance.detail}</p>
                    </div>
                  )}
                  {textHiddenOnNormal && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      A justificativa cita conteúdo sexual explícito, que é da versão R18.
                    </p>
                  )}
                  {parsed?.detail &&
                    (correcao ? (
                      /* A justificativa da IA argumenta pela nota que ela sugeriu, não pela
                         corrigida: fica acessível, mas recolhida, para não contradizer o número. */
                      <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer select-none">Ver a justificativa da IA</summary>
                        <p className="mt-1 leading-relaxed">{parsed.detail}</p>
                      </details>
                    ) : (
                      <p className="text-xs leading-relaxed text-muted-foreground">{parsed.detail}</p>
                    ))}
                  {score != null && (
                    <div className="pt-1">
                      <CriterionFitBar
                        score={score}
                        tier={tier}
                        idealMin={pref?.ideal_min ?? 0}
                        idealMax={pref?.ideal_max ?? 0}
                        hasIdeal={hasIdeal}
                        bandLo={bandLo}
                        bandHi={bandHi}
                        bandLabel={band}
                      />
                    </div>
                  )}
                  {isAdmin && (
                    <CriterionCorrection
                      workId={work.id as string}
                      slug={slug}
                      aiSuggested={iaSuggested == null ? null : Number(iaSuggested)}
                      currentScore={score ?? null}
                      corrected={correcao != null}
                      restoreTo={
                        iaSuggested == null
                          ? null
                          : scoreToRestore({ slug, aiSuggested: Number(iaSuggested), bounds: adultContentBounds })
                      }
                      blockedReason={correctionBlockedReason({
                        slug,
                        isMixedWork,
                        aiSuggested: iaSuggested == null ? null : Number(iaSuggested),
                      })}
                    />
                  )}
                </div>,
              )
            }
            return <CriteriaGrid items={itens} detalhes={detalhes} />
          })()}
        </CardContent>
      </Card>
      )}
      {/* Reviews externas — apoiam visualmente os scores da IA. "Buscar reviews" vive no header do card. */}
      {/* A síntese estruturada e o resumo em prosa são gerações SEPARADAS, com
          modelos e datas próprios — por isso as duas descem no mesmo objeto. */}
      <WorkReviewsCard
        snapshot={editionReviews.snapshot}
        editionView={
          activeEdition === "normal"
            ? { synthesisHidden: editionReviews.synthesisHidden, reviewsHidden: editionReviews.reviewsHidden }
            : null
        }
        workId={work.id as string}
        provenance={{
          digestModel: aiProvenance.review_digest?.model ?? null,
          digestPromptVersion: aiProvenance.review_digest?.promptVersion ?? null,
          summaryModel: aiProvenance.review_summarizer?.model ?? null,
        }}
      />
              {/* Estimativa de arte (piloto) — fica na VISÃO GERAL, e depois das sinopses, porque
                  é EVIDÊNCIA sobre a obra e não nota: as notas moram na aba "Notas & Avaliações",
                  e pôr um número de 0–10 lá dentro convidaria a comparar com os 9 atributos, numa
                  escala comprimida a ~0,49× que não é comparável. Coluna principal, não sidebar,
                  pelo mesmo motivo do card abaixo: as frases dos leitores são a prova, e em 240px
                  elas virariam tooltip. */}
              {artEvidence && <ArtEstimateCard data={artEvidence} />}

      {/* Consultor IA — Deep Dive (entre as notas e o detalhamento por critério).
          Em obra de leitura ENCERRADA não cabe rodar NOVA análise, mas se já existe uma
          salva o card aparece em modo só-leitura ("Ver análise"). Quais status são
          "terminais" vem do banco (`personal_status.is_terminal`) — antes estava escrito
          "Completed" aqui, e o rename para "Finished" o deixou sempre falso. */}
      {(() => {
        const isTerminalStatus = isTerminalPersonalStatus(statusInitial.personal_status)
        if (isTerminalStatus && lastDeepDive == null) return null
        return (
          <DeepDiveButton
            workId={work.id}
            workTitle={work.title}
            lastDive={lastDeepDive}
            isPaid={isPaidPlan}
            allowNew={!isTerminalStatus}
          />
        )
      })()}
            </TabsContent>


            <TabsContent value="status" className="mt-0 space-y-5">
              <PostReadingFlow
                workId={work.id as string}
                totalChapters={work.total_chapters != null ? Number(work.total_chapters) : null}
                publicationStatusId={work.publication_status_id ?? null}
                canEditCatalog={isAdmin}
                statusInitial={statusInitial}
                latestAiEvaluation={postAttrAi}
                existingAssessment={postAttrExisting}
                tasteCriteria={tasteCriteria}
                tasteScores={tasteScoresData.scores}
                edition={
                  isMixedWork && activeEdition
                    ? { active: activeEdition, evaluation: work.read_edition ?? null }
                    : undefined
                }
              />
            </TabsContent>

            <TabsContent value="recommendations" className="mt-0 space-y-5">
              <SimilarWorksCard works={similarWorks} embedding={embeddingProvenance} workId={work.id} />
            </TabsContent>

            <TabsContent value="scores" className="mt-0 space-y-6">
      {/* O aviso de drift de modelo/prompt (Guard 1) é um sinal GLOBAL da
          biblioteca — não desta obra. Vive em /curation/settings/calibração →
          "Calibração de atributos" (PredictionHealthCard). */}
      {/* "Atualizar avaliação IA" sozinho numa linha. O Consultor IA (Deep Dive)
          fica logo abaixo das notas calculadas/externas, antes das "Notas por critério".
          O "Gerar tudo" mudou pra linha de ações da aba Geral (ao lado de Revalidar/Atualizar). */}
      {/* Bússola de leitura — 3 forças de decisão (ver PLANO-BUSSOLA-3-FORCAS.md) */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            <Compass className="h-4.5 w-4.5 text-muted-foreground" />
            <CardTitle className="text-base font-bold text-foreground">Bússola de leitura</CardTitle>
          </div>
          <p className="text-xs text-muted-foreground">
            Três forças pra decidir: o quanto você tende a gostar, quão bem avaliada é, e quão popular.
          </p>
        </CardHeader>
        <CardContent>
          <ForceMeters
            forces={computeWorkForces({
              chanceScore: work.calculated_scores?.chance_score ?? null,
              platformAvg: work.calculated_scores?.platform_avg ?? null,
              totalVotes: work.calculated_scores?.total_votes ?? null,
            })}
          />
        </CardContent>
      </Card>
      {/* Notas e Avaliações Externas side-by-side */}
      <div className={cn(platformRatings.length > 0 && "grid grid-cols-1 lg:grid-cols-2 gap-5")}>
        {/* Notas */}
        <Card className={cn(platformRatings.length === 0 && "max-w-3xl")}>
          <CardHeader className="pb-1.5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2">
                <Calculator className="h-4.5 w-4.5 text-muted-foreground" />
                <CardTitle className="text-base font-bold text-foreground">Notas calculadas</CardTitle>
              </div>
              {work.calculated_scores?.expected_score != null ? (
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div className="text-right shrink-0 cursor-help">
                        <p className="text-xs font-medium text-muted-foreground underline-offset-4 decoration-dotted hover:underline">
                          {LABELS.expected_score.full}
                        </p>
                        <p className={cn(
                          "text-3xl font-black font-mono leading-none",
                          getScoreTextColor(work.calculated_scores.expected_score, scoreThresholds?.expected),
                        )}>
                          {work.calculated_scores.expected_score.toFixed(2)}
                        </p>
                        <p className="text-xs text-muted-foreground">estimativa principal</p>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-xs whitespace-pre-line text-left leading-relaxed">
                      {`A previsão vem do Perfil (encaixe com seu tipo de obra): ${work.calculated_scores.expected_score.toFixed(2)}. As 9 notas por critério (que alimentam o Perfil) vêm da avaliação da IA. As 8 dimensões pós-leitura que você preenche NÃO entram na previsão — alimentam seu user_score e o ajuste de bias das notas-IA.`}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : (
                // Sem os 9 atributos IA não há Nota Prevista real (ver expected.ts /
                // gate no recalc). Estado explícito no lugar do número oculto.
                <div
                  className="text-right shrink-0"
                  title={
                    predictionHiddenForEdition
                      ? "A Nota Prevista desta obra foi calculada para a outra versão (ou antes da separação por versão)."
                      : "Aparece após a avaliação IA dos atributos da obra"
                  }
                >
                  <p className="text-xs font-medium text-muted-foreground">{LABELS.expected_score.full}</p>
                  <p className="text-3xl font-black font-mono leading-none text-muted-foreground">—</p>
                  <p className="text-xs text-muted-foreground">
                    {predictionHiddenForEdition ? "não calculada para esta versão" : "após avaliação IA"}
                  </p>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="@container pt-0">
            <ExpectedExplanation
              payload={expectedExplanation}
              shownScore={work.calculated_scores?.expected_score}
            />
            {/* QUANDO abrir em 2 colunas é decisão de contagem (`scoreColumns`, pra
                equilibrar a altura com "Avaliações externas"); o `@md` (card ≥ 448px) é só
                a GUARDA de largura. Container query, não `sm:`: a largura que importa é a
                REAL do card, que varia com o grid externo — com `sm:` o grid abria 2
                colunas com o card a ~350px e cada célula ficava estreita demais pro próprio
                conteúdo (selos não encolhem → sobreposição). Aqui a guarda é mais alta que
                a das fontes externas porque a célula carrega descrição longa + selo w-14 —
                a 179px (o que sobraria lado a lado) "Posição no catálogo pelo seu perfil
                (percentil)" quebra em 4 linhas e a coluna dupla não economiza altura
                nenhuma. Na prática, então, este `@md` só dispara quando NÃO há avaliações
                externas e o card fica sozinho em `max-w-3xl`. */}
            <div className={cn("grid grid-cols-1 gap-4", calcTwoCols && "@md:grid-cols-2")}>
              {work.calculated_scores?.personal_fit != null && (
                <div className={cn(
                  // min-w-0: sem isso o item do grid tem min-width:auto e transborda a
                  // trilha em vez de encolher. gap-3: o badge encostava no texto.
                  // ⚠️ Todo `col-span-2` daqui pra baixo tem que usar a MESMA condição e o
                  // MESMO breakpoint do grid acima (`calcTwoCols` + `@md`): num grid de 1
                  // coluna, `col-span-2` cria uma segunda coluna IMPLÍCITA e estoura o card.
                  "flex min-w-0 items-center justify-between gap-3 p-4 rounded-xl border border-border/80 bg-card/30 hover:bg-card/50 hover:border-border transition-all duration-200 shadow-sm",
                  // Última célula de veredito numa contagem ímpar → ocupa a linha toda.
                  calcTwoCols && spanLastVerdict && lastVerdict === "fit" && "@md:col-span-2",
                )}>
                  <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                    <span className="text-xs font-medium text-muted-foreground">Alinhamento</span>
                    <span className="text-[11px] text-muted-foreground">Posição no catálogo pelo seu perfil (percentil)</span>
                  </div>
                  {(() => {
                    // Mostra o PERCENTIL (mesma métrica que o ranking/filtro usam:
                    // personalFitPercentile ?? personal_fit*100). Antes mostrava o
                    // personal_fit cru ×100, divergindo do número do ranking.
                    const pf = work.calculated_scores.personal_fit as number
                    const pctRaw = work.calculated_scores.personal_fit_percentile as number | null
                    const shown = pctRaw != null ? pctRaw : pf * 100
                    const cls =
                      shown >= 75 ? "bg-emerald-500/15 text-emerald-700 border-emerald-500/40 dark:text-emerald-300"
                      : shown >= 50 ? "bg-sky-500/15 text-sky-700 border-sky-500/40 dark:text-sky-300"
                      : shown >= 30 ? "bg-amber-500/15 text-amber-700 border-amber-500/40 dark:text-amber-300"
                      : "bg-slate-500/15 text-slate-700 border-slate-500/40 dark:text-slate-300"
                    return (
                      <TooltipProvider delayDuration={150}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className={cn("flex h-10 w-14 items-center justify-center rounded-md border font-mono text-lg font-bold shrink-0 cursor-help", cls)}>
                              {Math.round(shown)}%
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="left" className="max-w-[280px] space-y-1">
                            <AlignmentTooltipContent
                              value={pf}
                              percentile={pctRaw}
                              tagCount={tags.length}
                            />
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )
                  })()}
                </div>
              )}

              {work.calculated_scores?.alignment_score != null && (() => {
                const rk = work.calculated_scores.alignment_score
                const stale = work.calculated_scores.alignment_stale ?? false
                const alignAt = work.calculated_scores.alignment_at
                const alignConfidence =
                  (work.calculated_scores.alignment_payload as { confidence?: number } | null)
                    ?.confidence ?? null
                // Mesmo número da coluna "Ver." do /ranking ⇒ MESMA rampa, vinda do dono.
                const cls = verdictBandClass(rk)
                return (
                  <div className={cn(
                    // flex-col: a linha de cima é sempre [rótulo+selo | nota] e as ações do
                    // stale ganham linha PRÓPRIA embaixo. A versão anterior punha botão+selo
                    // na mesma linha flex da coluna de texto (flex-1 = basis 0): a linha nunca
                    // quebrava, a coluna era esmagada e o selo "Desatualizado" (que não
                    // encolhe) vazava por cima do botão/nota.
                    "flex min-w-0 flex-col gap-3 p-4 rounded-xl border bg-card/30 hover:bg-card/50 transition-all duration-200 shadow-sm",
                    stale
                      ? "border-amber-500/55 hover:border-amber-500/70"
                      : "border-border/80 hover:border-border",
                    calcTwoCols && spanLastVerdict && lastVerdict === "align" && "@md:col-span-2",
                  )}>
                    <div className="flex min-w-0 items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                        <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                          {LABELS.alignment_score.full}
                          {/* Com a data no selo, a linha de baixo volta a dizer o que o número
                              É — que é a pergunta de quem vê "87" pela primeira vez. */}
                          <AiProvenanceSeal
                            title="Veredito por IA"
                            model={alignmentModel}
                            at={alignAt}
                            extra={[
                              {
                                label: "Confiança",
                                value:
                                  alignConfidence != null
                                    ? `${(alignConfidence * 100).toFixed(0)}%`
                                    : null,
                              },
                            ]}
                            note={
                              stale
                                ? "Desatualizado: seu perfil de gosto ou os dados da obra mudaram desde o cálculo."
                                : undefined
                            }
                          />
                        </span>
                        {stale ? (
                          <span className={cn(STATUS_CHIP_BASE, STATUS_TONE.stale.chip)}>
                            Desatualizado
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            Veredito do consultor IA (0–100)
                          </span>
                        )}
                      </div>
                      <TooltipProvider delayDuration={150}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className={cn(
                              "flex h-10 w-14 items-center justify-center rounded-md border font-mono text-lg font-bold shrink-0 cursor-help",
                              cls,
                              // !important: o reset global `* { border-color }` (globals.css,
                              // sem @layer) vence utilities no Tailwind v4; sem o ! a borda fica cinza.
                              stale && STATUS_TONE.stale.outline,
                            )}>
                              {Math.round(rk)}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="left" className="max-w-[400px] space-y-1.5">
                            <VerdictTooltipContent
                              score={rk}
                              justification={work.calculated_scores.alignment_justification}
                              payload={work.calculated_scores.alignment_payload}
                            />
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </div>
                    {/* Recalcular aparece SÓ quando desatualizado, atrelado ao Veredito. */}
                    {stale && <RerankAiRkButton workId={work.id} hasScore isPaid={isPaidPlan} icon="rotate" readiness={alignmentReadiness} />}
                  </div>
                )
              })()}

              {deepDivePresent && (
                <div className={cn(
                  "flex min-w-0 items-center justify-between gap-3 p-4 rounded-xl border border-border/80 bg-card/30 hover:bg-card/50 hover:border-border transition-all duration-200 shadow-sm",
                  calcTwoCols && spanLastVerdict && lastVerdict === "deep" && "@md:col-span-2",
                )}>
                  <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                    <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                      Deep Dive
                      <AiProvenanceSeal
                        title="Análise por IA"
                        model={lastDeepDive!.model_name}
                        promptVersion={lastDeepDive!.prompt_version}
                        at={lastDeepDive!.created_at}
                        extra={[
                          {
                            label: "Confiança",
                            value:
                              lastDeepDive!.confidence != null
                                ? `${(lastDeepDive!.confidence * 100).toFixed(0)}%`
                                : null,
                          },
                        ]}
                      />
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Análise do consultor IA (0–100)
                    </span>
                  </div>
                  {(() => {
                    const ms = lastDeepDive!.match_score as number
                    // Outro NÚMERO (match_score do Deep Dive), mesma escala 0–100 do consultor
                    // e mesma linguagem visual — então a rampa é a mesma, e vem do dono.
                    const cls = verdictBandClass(ms)
                    const oneLiner = lastDeepDive!.one_liner?.trim() || null
                    const badge = (
                      <span className={cn("flex h-10 w-14 items-center justify-center rounded-md border font-mono text-lg font-bold shrink-0", cls, oneLiner && "cursor-help")}>
                        {Math.round(ms)}
                      </span>
                    )
                    if (!oneLiner) return badge
                    return (
                      <TooltipProvider delayDuration={150}>
                        <Tooltip>
                          <TooltipTrigger asChild>{badge}</TooltipTrigger>
                          <TooltipContent side="left" className="max-w-xs whitespace-pre-line text-left leading-relaxed">
                            {`“${oneLiner}”`}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )
                  })()}
                </div>
              )}

              {work.user_score != null && (
                hasPostReadingScores ? (
                  <details className={cn(
                    "group rounded-xl border border-border/80 bg-card/30 hover:bg-card/50 hover:border-border transition-all duration-200 shadow-sm overflow-hidden",
                    calcTwoCols && "@md:col-span-2",
                  )}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 [&::-webkit-details-marker]:hidden">
                      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-muted-foreground">Pessoal</span>
                          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground transition-transform group-open:rotate-180" />
                        </div>
                        <span className="text-[11px] text-muted-foreground">Sua nota pós-leitura</span>
                      </div>
                      <ScoreBadge score={work.user_score ?? null} size="lg" className="h-10 w-14 text-lg font-bold shrink-0" />
                    </summary>
                    <div className="border-t border-border/40 px-4 pb-4 pt-3 bg-muted/10">
                      <div className="grid gap-2">
                        {postReadingScores.map((item) => (
                          <div key={item.field} className="flex items-center justify-between gap-3">
                            <span className="min-w-0 truncate text-xs text-muted-foreground">
                              {item.label}
                            </span>
                            <ScoreBadge score={item.score} size="sm" variant="soft" />
                          </div>
                        ))}
                      </div>
                    </div>
                  </details>
                ) : (
                  <div className={cn(
                    "flex min-w-0 items-center justify-between gap-3 p-4 rounded-xl border border-border/80 bg-card/30 hover:bg-card/50 hover:border-border transition-all duration-200 shadow-sm",
                    calcTwoCols && "@md:col-span-2",
                  )}>
                    <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                      <span className="text-xs font-medium text-muted-foreground">Pessoal</span>
                      <span className="text-[11px] text-muted-foreground">Sua nota pós-leitura</span>
                    </div>
                    <ScoreBadge score={work.user_score ?? null} size="lg" className="h-10 w-14 text-lg font-bold shrink-0" />
                  </div>
                )
              )}
            </div>
            {/* Veredito ainda não calculado: única forma de disparar o "Calcular"
                inicial (não há badge pra atrelar). Some assim que o Veredito existe —
                daí em diante o recálculo vive na linha do Veredito, só quando stale. */}
            {work.calculated_scores?.alignment_score == null && (
              // flex-wrap + ml-auto: com o card estreito, o bloco botão+selo desce pra
              // linha de baixo (alinhado à direita) em vez de esmagar o texto.
              <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border/40 pt-3">
                <span className="min-w-0 text-xs text-muted-foreground">Veredito IA ainda não calculado</span>
                <div className="ml-auto">
                  <RerankAiRkButton workId={work.id} hasScore={false} isPaid={isPaidPlan} readiness={alignmentReadiness} />
                </div>
              </div>
            )}
          {/* 🔴 A porta deste card NÃO cabe no cabeçalho: medido em 2026-08-19, o topo tem
              374px e o bloco da Nota Prevista ocupa a direita — com o link ali o título
              "Notas calculadas" QUEBRA em duas linhas (86x48). No rodapé ela tem a largura
              toda, e fica logo abaixo dos números que explica. */}
          <div className="mt-4 flex justify-end border-t border-border/40 pt-3">
            <GlossaryLink href="/guide/scores">De onde vem cada número</GlossaryLink>
          </div>
          </CardContent>
        </Card>

        {/* Avaliações externas */}
        {platformRatings.length > 0 && (
          <Card>
            <CardHeader className="pb-1.5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-2">
                  <Globe className="h-4.5 w-4.5 text-muted-foreground" />
                  <CardTitle className="text-base font-bold text-foreground">Avaliações externas</CardTitle>
                </div>
                {bayesianAvg != null && (
                  <div className="text-right shrink-0">
                    <p className="text-xs font-medium text-muted-foreground">Média externa</p>
                    <p className="text-3xl font-black font-mono leading-none text-foreground">{bayesianAvg.toFixed(2)}</p>
                    <p className="text-xs text-muted-foreground">{formatVotes(totalVotes)} votos</p>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="@container pt-0">
              {/* Duas colunas SÓ quando há bem mais fontes do que notas calculadas
                  (`scoreColumns`) — senão a lista desce em coluna única e as alturas dos
                  dois cards ficam parecidas.
                  🔴 A guarda é `@min-[22rem]` (352px), NÃO `@md`: a página é `max-w-6xl` com
                  trilha de abas de 260px, então lado a lado o card empaca em 424px e o
                  conteúdo em 374px — MEDIDO. O `@md:grid-cols-2` (448px) que estava aqui era
                  letra morta no desktop (só disparava com os cards empilhados, abaixo de
                  `lg`), e era por isso que 9 fontes desciam em coluna única ao lado de 2
                  notas. O 352 também é medido: abaixo de ~345px de conteúdo a célula fica
                  com menos de 167px e "MyAnimeList"/"Manga Updates" passam a truncar. Ao
                  mexer no max-width da página ou no nome das fontes, remeça. */}
              <div className={cn("grid grid-cols-1 gap-3", scoreColumns.external === 2 && "@min-[22rem]:grid-cols-2")}>
                {platformRatings.map((pr) => (
                  <div key={pr.platform} className="flex items-center justify-between p-3 rounded-xl border border-border/80 bg-card/30 hover:bg-card/50 hover:border-border transition-all duration-200 shadow-sm">
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {PLATFORM_LABELS[pr.platform] ?? pr.platform}
                      </span>
                      <span className="text-[11px] text-muted-foreground mt-0.5">
                        {formatVotes(pr.vote_count)} votos
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 pl-2 shrink-0">
                      {pr.rating != null ? (
                        <span className="inline-flex items-center justify-center rounded-md font-mono font-bold px-2 py-1 text-sm bg-muted/50 text-foreground ring-1 ring-inset ring-foreground/10 min-w-[2.25rem]">
                          {formatRating(Number(pr.rating))}
                        </span>
                      ) : (
                        <span className="inline-flex items-center justify-center rounded-md font-mono font-bold px-2 py-1 text-sm bg-muted/30 text-muted-foreground min-w-[2.25rem]">—</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>



        </TabsContent>

            <TabsContent value="tags" className="mt-0 space-y-6">
      {(genres.length > 0 || tags.length > 0) ? (
        <div className="space-y-6">
          {genres.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <TagsIcon className="h-4.5 w-4.5 text-muted-foreground" />
                    <CardTitle className="text-base font-bold text-foreground">Gêneros</CardTitle>
                  </div>
                  <span className="text-xs font-medium text-muted-foreground">
                    {genres.length} {genres.length === 1 ? "gênero" : "gêneros"}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="flex flex-wrap gap-2">
                  {genres.map((genre: string) => (
                    <Badge
                      key={genre}
                      variant="secondary"
                      className="rounded-full px-3 py-1 text-sm font-medium"
                    >
                      {genre}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {tags.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Hash className="h-4.5 w-4.5 text-muted-foreground" />
                    <CardTitle className="text-base font-bold text-foreground">Tags</CardTitle>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-muted-foreground">
                      {tags.length} {tags.length === 1 ? "tag" : "tags"}
                    </span>
                    {(lovedTags.length > 0 || avoidedTags.length > 0 || tagGroups.some((g) => g.subGroups)) && (
                      <TagsExpandAll targetId="work-tags-region" />
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <TooltipProvider delayDuration={150}>
                <div id="work-tags-region">
                {lovedTags.length > 0 && (
                  <details open className="group mb-5">
                    <summary className="flex cursor-pointer list-none items-center gap-2 border-b-2 border-emerald-500/40 pb-1">
                      <ChevronDown className="h-3 w-3 shrink-0 text-emerald-600/80 transition-transform group-open:rotate-180 dark:text-emerald-400/80" />
                      <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.14em] text-emerald-700 dark:text-emerald-300">
                        <Heart className="h-3 w-3" /> Amadas
                      </h3>
                      <span className="text-[11px] font-semibold text-muted-foreground/70">{lovedTags.length}</span>
                    </summary>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {lovedTags.map((tag) => (
                        <TagBadge key={tag.key} tag={tag} />
                      ))}
                    </div>
                  </details>
                )}
                {avoidedTags.length > 0 && (
                  <details open className="group mb-5">
                    <summary className="flex cursor-pointer list-none items-center gap-2 border-b-2 border-rose-500/40 pb-1">
                      <ChevronDown className="h-3 w-3 shrink-0 text-rose-600/80 transition-transform group-open:rotate-180 dark:text-rose-400/80" />
                      <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.14em] text-rose-700 dark:text-rose-300">
                        <Ban className="h-3 w-3" /> Evitadas
                      </h3>
                      <span className="text-[11px] font-semibold text-muted-foreground/70">{avoidedTags.length}</span>
                    </summary>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {avoidedTags.map((tag) => (
                        <TagBadge key={tag.key} tag={tag} />
                      ))}
                    </div>
                  </details>
                )}
                {tagGroups.length > 0 && (
                <div id="work-tags-masonry" className="gap-x-6 sm:columns-2 [&>section]:mb-5 [&>section]:break-inside-avoid">
                  {tagGroups.map((group) => (
                    <section key={group.groupName} className="space-y-2">
                      <div className="flex items-baseline gap-2 border-b-2 border-border/50 pb-1">
                        <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-foreground">
                          {group.groupName}
                        </h3>
                        <span className="text-[11px] font-semibold text-muted-foreground/70">
                          {group.tags.length}
                        </span>
                      </div>
                      {group.subGroups ? (
                        <div className="ml-1 space-y-1 border-l border-border/30 pl-2">
                          {group.subGroups.map((sg) => (
                            <details key={sg.name} className="group rounded-md bg-muted/20 transition-colors hover:bg-muted/30">
                              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 text-[13px] font-medium text-muted-foreground">
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform group-open:rotate-180" />
                                <span className="text-foreground/80">{sg.name}</span>
                                <span className="text-[11px] text-muted-foreground/60">{sg.tags.length}</span>
                              </summary>
                              <div className="flex flex-wrap gap-1.5 px-2 pb-2 pl-6">
                                {sg.tags.map((tag) => (
                                  <TagBadge key={tag.key} tag={tag} />
                                ))}
                              </div>
                            </details>
                          ))}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {group.tags.map((tag) => (
                            <TagBadge key={tag.key} tag={tag} />
                          ))}
                        </div>
                      )}
                    </section>
                  ))}
                </div>
                )}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-dashed border-border/60 pt-3 text-[11px] text-muted-foreground">
                  {aiTagCount > 0 && (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-full border border-border" /> Fonte externa / manual
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-flex h-2.5 w-2.5 items-center justify-center rounded-full border border-dashed border-violet-400">
                          <span className="h-1 w-1 rounded-full bg-violet-500" />
                        </span>
                        Inferida por IA
                      </span>
                    </>
                  )}
                  <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 tabular-nums">
                    {aiTagCount > 0 && (
                      <span>cobertura: <b className="font-semibold text-foreground/80">{aiTagCount}</b> por IA · {externalTagCount} externas</span>
                    )}
                    {tagsInferenceRan ? (
                      // Selo COM rótulo: este rodapé tem 4 itens, e um ✨ solto no meio
                      // deles não diz a que se refere.
                      // 🔴 O modelo aqui é o único que não existe em lugar NENHUM: as 587
                      // chamadas de `tag_inference` medidas gravam `nCandidates`/`withReviews`
                      // no metadata e nenhuma grava `work_id` — não há como ligá-las à obra.
                      // Ver server/queries/ai-provenance.ts.
                      <AiProvenanceSeal
                        title="Inferência de tags"
                        label="inferência"
                        at={tagsInferredAt}
                        extra={[
                          { label: "Inferidas", value: aiTagCount > 0 ? `${aiTagCount} tags` : null },
                        ]}
                        note={
                          tagsInferredAt
                            ? "Cada tag tem a própria confiança no tooltip do chip."
                            : "Backfill anterior à migration 119: tem tag de IA, mas nunca registrou quando."
                        }
                        side="top"
                        align="end"
                      />
                    ) : (
                      // "Nunca rodou" é PENDÊNCIA, não resultado velho — e o ✨ aqui marcava
                      // uma geração que não existe. Chip da régua (lib/ui/status-tone.ts).
                      <span className={cn(STATUS_CHIP_BASE, STATUS_TONE.pending.chip)}>
                        inferência de tags: nunca rodou
                      </span>
                    )}
                    {tagsInferenceRan ? (
                      <TagRowAction workId={work.id} variant="ghost" label="Re-inferir" className="h-6 gap-1 px-2 text-[11px]" />
                    ) : (
                      <TagRowAction workId={work.id} label={WORK_ACTION_LABELS.inferTags} className="h-6 gap-1 px-2 text-[11px]" />
                    )}
                  </div>
                </div>
                </TooltipProvider>
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Nenhum gênero ou tag cadastrado para esta obra.
          </CardContent>
        </Card>
      )}
            </TabsContent>
          </div>
        </div>
        </AdultGate>
      </Tabs>
    </div>
    </WorkStatusGateProvider>
  )
}
