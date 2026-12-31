import { Wrench } from "lucide-react"
import type { HiatusKind } from "@/lib/external/hiatus-kind"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/paginate"
import { Header } from "@/components/layout/header"
import { AiEvaluationPanel } from "@/components/ai-evaluation/ai-evaluation-panel"
import { AiEvaluationFilters } from "@/components/ai-evaluation/ai-evaluation-filters"
import { pickPrimaryCover } from "@/lib/work-derived"
import { MODEL, PROMPT_VERSION, CURRENT_PROMPT_VERSION_NUM, parsePromptVersion } from "@/lib/ai-evaluation/service"
import {
  PUB_STATUS_NAME_TO_ID,
  PERSONAL_STATUS_NAME_TO_ID,
  SOURCES_DEFAULT_PERSONAL_NAMES,
  SOURCES_DEFAULT_PERSONAL_IDS,
  ALL_PERSONAL_NAMES,
  parseStatusList,
  parseSynopsisQualities,
  parsePredictionQualities,
  toParam,
} from "@/lib/ai-evaluation/queue-filters"
import { Suspense } from "react"
import { unstable_cache } from "next/cache"
import type { ReactNode } from "react"
import { EvalTabLink } from "@/components/ai-evaluation/eval-tab-link"
import { TagsReviewsTab } from "@/components/ai-evaluation/tags-reviews-tab"
import { DigestsTab } from "@/components/ai-evaluation/digests-tab"
import { getReviewDigestQueue } from "@/server/queries/review-digest-queue"
import { SourcesTab } from "@/components/ai-evaluation/sources-tab"
import { getSourceGapQueue } from "@/server/queries/works-without-sources"
import { SELECTABLE_EXTERNAL_SOURCES } from "@/lib/external/source-order"
import type { ExternalSourceId } from "@/lib/external/types"
import type { TagsReviewsWork } from "@/components/ai-evaluation/tags-reviews-tab"
import { getWorksWithoutReviews } from "@/server/queries/works-without-reviews"
import { getWorksWithoutTags } from "@/server/queries/works-without-tags"
import { getReviewGrowthNewUseful, getWorkTagReviewCounts } from "@/server/queries/work-card-meta"
import { rankForDisplay, toReviewGrowth } from "@/lib/reviews/review-growth"
import type { ReviewGrowth } from "@/lib/reviews/review-growth"
import { fetchAdultScoreFlags } from "@/server/queries/adult-score-flags"
import { getReadAckSets, getEvalReadSummary } from "@/server/queries/ai-eval-read"
import type { ReadQueue } from "@/server/queries/ai-eval-read"
import { filterWorkIdsByInterest } from "@/server/queries/interest-filter"
import { MarkReadButton } from "@/components/ai-evaluation/mark-read-button"
import { AiEvalSettingsDialog } from "@/components/ai-evaluation/ai-eval-settings-dialog"
import type { FormulaConfig } from "@/types/domain"
import { loadEvalPrep } from "@/server/queries/eval-prep"
import { getCuradoriaBadgeUnreadCount } from "@/server/queries/ai-eval-read"
import type { EvalPrep } from "@/lib/ai-evaluation/eval-readiness"
// O default e a lista de filtros de estado moram num módulo só, lido também pelo painel
// (`ai-evaluation-filters.tsx`) — ver o cabeçalho de `attr-eval-filters.ts`.
import { parseAttrEvalFilters } from "@/lib/ai-evaluation/attr-eval-filters"
import type { AttrEvalFilter } from "@/lib/ai-evaluation/attr-eval-filters"
import { selectReadyToEvaluate } from "@/lib/ai-evaluation/eval-evidence"
import {
  DEFAULT_LOW_CONFIDENCE_THRESHOLD,
  hasFewReviews,
  hasLowConfidence,
  readFewerThanPrevious,
} from "@/lib/ai-evaluation/eval-signals"
import { DECISION_QUEUES, decisionHint } from "@/lib/curation/decision-queues"
import { isMixedEditionState } from "@/lib/editions/mixed-edition"
import { isV32EvaluationBlocked } from "@/lib/attributes/v32-retired"

export type EvaluationFilter = AttrEvalFilter
const parseFilters = parseAttrEvalFilters
// O ponto da aba conta a mesma coisa que o badge da sidebar, e se explica com a mesma frase.
const CURADORIA_DECISION_QUEUE = DECISION_QUEUES.find((q) => q.key === "curadoria")!

interface EligibleWork {
  id: string
  title: string
  publication_status: string
  publication_status_id: number | null
  personal_status: string
  personal_status_id: number | null
  synopsis_quality: string | null
  cover_url?: string | null
  expected_score: number | null
  /** Conteúdo adulto (18+) efetivo — works.is_adult. Renderiza o chip 🔞 no card. */
  is_adult?: boolean
  /** Obra `mixed` (versão normal + R18) — decide o selo junto com `is_adult` (`workContentBadge`). */
  is_mixed?: boolean
  /** Sua nota (user_score) do DONO (via works_owner) — mostra "Real" ao lado da Prevista. */
  user_score?: number | null
  /** Hidratados só na aba ativa (cards) — ausentes no caminho do cache de contagens. */
  tagCount?: number | null
  reviewCount?: number | null
  /**
   * Reviews úteis que entraram depois da avaliação vigente (e quantas havia antes). Hidratado só
   * na aba ativa; `null` quando a obra não tem avaliação concluída.
   */
  reviewGrowth?: ReviewGrowth | null
  /** Razões pelas quais a obra apareceu (intersecção com os filtros ativos). */
  matchedFilters: EvaluationFilter[]
  /**
   * O que falta preparar antes de avaliar (`classifyEvalPrep`). Hidratado só na aba
   * ativa; ausente no caminho do cache de contagens, onde ninguém desenha card.
   */
  prep?: EvalPrep | null
  evaluation: {
    confidence: number | null
    modelName: string | null
    promptVersion: string | null
    evaluatedAt: string | null
  } | null
}

/**
 * Roda uma query Supabase em chunks de IDs e concatena. Necessário porque
 * `.in("id", [...500+ uuids])` estoura o limite de URL do PostgREST (~16KB)
 * e a request fica pendurada até dar timeout.
 */
async function chunkedInQuery<T>(
  ids: string[],
  chunkSize: number,
  query: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  if (ids.length === 0) return { data: [], error: null }
  const out: T[] = []
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize)
    const { data, error } = await query(chunk)
    if (error) return { data: out, error }
    if (data) out.push(...data)
  }
  return { data: out, error: null }
}

interface LatestEvalRow {
  work_id: string
  confidence: number | null
  model_name: string | null
  prompt_version: string | null
  updated_at: string | null
  created_at: string | null
  /** Reviews úteis que esta avaliação leu (migration 232). `null` = contexto não gravado. */
  useful_reviews_read: number | null
  /** As mesmas, da avaliação concluída ANTERIOR — só no mapa completo (`loadLatestEvalsMap`). */
  previous_useful_reviews_read?: number | null
}

/**
 * Carrega a última avaliação completed por work_id, fazendo a dedup em JS em
 * vez de via view `latest_ai_evaluation_per_work`. Evita o DISTINCT ON do
 * Postgres que ficava no limite do statement timeout sob carga.
 *
 * Usa o índice `idx_ai_evaluations_status` (status='completed'), retorna todas
 * as linhas ordenadas e mantém só a primeira por work_id.
 *
 * ⚠️ Varre a tabela inteira (cresce sem teto — ~1.6k linhas e subindo, várias
 * avals por obra). Só é necessário para os filtros `low-confidence`/
 * `outdated-model`, que precisam olhar TODAS as obras. Para apenas hidratar a
 * metadata de avaliação dos cards exibidos, use `loadLatestEvalsForIds`.
 */
async function loadLatestEvalsMap(
  supabase: ReturnType<typeof createAdminClient>,
): Promise<Map<string, LatestEvalRow>> {
  // 🔴 2.460 avaliações concluídas em 2026-08-18, contra o corte de 1000 do PostgREST. E a
  // ordenação é o que dá sentido ao laço abaixo ("a primeira que aparece é a mais nova"):
  // truncado, o mapa perdia obras inteiras e a fila as classificava pela ausência.
  const data = await fetchAllRows<LatestEvalRow>(
    () =>
      supabase
        .from("ai_evaluations")
        .select("work_id, confidence, model_name, prompt_version, created_at, updated_at, useful_reviews_read")
        .eq("status", "completed"),
    {
      // `created_at` não é único: `id` desempata, senão a paginação não é estável.
      orderBy: [
        { column: "created_at", ascending: false },
        { column: "id", ascending: false },
      ],
      label: "curadoria.latestEvals",
    },
  )

  // A primeira de cada obra é a em vigor; a segunda é a anterior, de que o sinal "leu bem menos
  // que a anterior" (`eval-signals.ts`) precisa.
  const latest = new Map<string, LatestEvalRow>()
  const comAnterior = new Set<string>()
  for (const row of data) {
    const atual = latest.get(row.work_id)
    if (!atual) latest.set(row.work_id, { ...row, previous_useful_reviews_read: null })
    else if (!comAnterior.has(row.work_id)) {
      atual.previous_useful_reviews_read = row.useful_reviews_read
      comAnterior.add(row.work_id)
    }
  }
  return latest
}

/**
 * Versão direcionada de `loadLatestEvalsMap`: carrega a última aval completed só
 * para os `ids` informados (os cards que serão exibidos, ≤500). Evita varrer a
 * tabela inteira no caminho padrão (filtro pending), onde a fila
 * tem poucas obras mas a tabela de avaliações é grande.
 *
 * A dedup "primeira por work_id" continua correta mesmo em chunks: cada work_id
 * só aparece dentro do seu próprio chunk (chunks particionam por work_id), então
 * o `order(created_at desc)` por chunk basta.
 */
async function loadLatestEvalsForIds(
  supabase: ReturnType<typeof createAdminClient>,
  ids: string[],
  chunkSize: number,
): Promise<Map<string, LatestEvalRow>> {
  const { data, error } = await chunkedInQuery<LatestEvalRow>(ids, chunkSize, (chunk) =>
    supabase
      .from("ai_evaluations")
      .select("work_id, confidence, model_name, prompt_version, created_at, updated_at, useful_reviews_read")
      .eq("status", "completed")
      .in("work_id", chunk)
      .order("created_at", { ascending: false })
      .then(({ data, error }) => ({ data: (data ?? []) as LatestEvalRow[], error })),
  )
  if (error) throw new Error(String((error as { message?: string }).message ?? error))

  const latest = new Map<string, LatestEvalRow>()
  for (const row of data) {
    if (!latest.has(row.work_id)) latest.set(row.work_id, row)
  }
  return latest
}

async function getEligibleWorks(
  filters: EvaluationFilter[],
  pubStatusIds: number[],
  personalStatusIds: number[],
  synopsisQualities: string[],
  toleranceOverride: number | null,
  /**
   * `rankByReviewGrowth`: só na aba ATIVA. Conta o 💬 e o crescimento de TODAS as obras casadas
   * para ordenar antes do teto de exibição. Fica fora do caminho cacheado das contagens das abas,
   * que não desenha card e não precisa pagar essas duas leituras.
   */
  opts: { rankByReviewGrowth?: boolean } = {},
) {
  const supabase = createAdminClient()

  // Carrega tolerância de versão (compartilhada pelo filtro outdated-model
  // e pela UI dos filtros). Default 0 (qualquer divergência conta).
  const { data: configRow } = await supabase
    .from("formula_config")
    .select("prompt_version_tolerance, low_confidence_threshold")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  const promptVersionTolerance = toleranceOverride != null
    ? Math.max(0, toleranceOverride)
    : Math.max(0, Number(configRow?.prompt_version_tolerance ?? 0))
  const lowConfidenceThreshold = Math.min(
    1,
    Math.max(0, Number(configRow?.low_confidence_threshold ?? DEFAULT_LOW_CONFIDENCE_THRESHOLD))
  )

  // Carrega o mapa de últimas avaliações uma vez se algum filtro precisar dele.
  // Bem mais rápido que 3 chamadas separadas à view.
  const needsLatestEvals =
    filters.includes("low-confidence") || filters.includes("outdated-model") || filters.includes("few-reviews")
  const latestEvalsPromise = needsLatestEvals ? loadLatestEvalsMap(supabase) : null

  // Os filtros baseados na última avaliação (low-confidence / outdated-model)
  // olham só o registro de avaliação, ignorando o ai_eval_status. Sem isto, uma
  // obra "Pulada" (ai_eval_status="skipped") que tenha uma avaliação antiga de
  // baixa confiança ou modelo desatualizado continuaria reaparecendo na fila.
  // Carregamos o conjunto de obras puladas uma vez pra excluí-las desses filtros.
  const skippedIdsPromise = needsLatestEvals
    ? (async () => {
        const data = await fetchAllRows<{ id: string }>(
          () =>
            supabase
              .from("works")
              .select("id")
              .eq("ai_eval_status", "skipped"),
          { orderBy: ["id"], label: "curadoria.skippedIds" },
        )
        return new Set(data.map((w) => w.id))
      })()
    : null

  // Pra cada filtro, descobrimos os work_ids elegíveis e depois unimos.
  // Mais eficiente que um único query com OR complexo (queries simples,
  // índices óbvios). Em paralelo.
  const queries: Promise<{ ids: Set<string>; filter: EvaluationFilter }>[] = []

  // `pending` e `ready` partem do MESMO conjunto (nunca avaliadas): uma leitura só.
  const pendingIdsPromise =
    filters.includes("pending") || filters.includes("ready")
      ? fetchAllRows<{ id: string }>(
          () =>
            supabase
              .from("works")
              .select("id")
              .eq("ai_eval_status", "pending")
              .eq("is_archived", false),
          { orderBy: ["id"], label: "curadoria.pendingIds" },
        ).then((data) => data.map((w) => w.id))
      : null

  if (filters.includes("pending")) {
    queries.push(
      (async () => ({ filter: "pending" as const, ids: new Set(await pendingIdsPromise!) }))()
    )
  }

  if (filters.includes("ready")) {
    queries.push(
      (async () => {
        // Reviews úteis pelo MESMO número do 💬 do card (`work_card_counts`), para o filtro e o
        // card nunca discordarem sobre a mesma obra.
        const pendingIds = await pendingIdsPromise!
        const counts = await getWorkTagReviewCounts(pendingIds)
        const useful = new Map([...counts].map(([id, c]) => [id, c.reviewCount]))
        return { filter: "ready" as const, ids: new Set(selectReadyToEvaluate(pendingIds, useful)) }
      })()
    )
  }

  if (filters.includes("low-confidence")) {
    queries.push(
      (async () => {
        const [latest, skipped] = await Promise.all([latestEvalsPromise!, skippedIdsPromise!])
        const ids = new Set<string>()
        for (const [workId, row] of latest) {
          if (skipped.has(workId)) continue
          if (hasLowConfidence(row.confidence == null ? null : Number(row.confidence), lowConfidenceThreshold)) {
            ids.add(workId)
          }
        }
        return { filter: "low-confidence" as const, ids }
      })()
    )
  }

  if (filters.includes("few-reviews")) {
    queries.push(
      (async () => {
        // "Leu poucas reviews": a avaliação em vigor leu menos de 4 úteis, ou bem menos que a
        // anterior. Mesma régua do sinal na página da obra (`eval-signals.ts`).
        const [latest, skipped] = await Promise.all([latestEvalsPromise!, skippedIdsPromise!])
        const ids = new Set<string>()
        for (const [workId, row] of latest) {
          if (skipped.has(workId)) continue
          const lidas = row.useful_reviews_read == null ? null : Number(row.useful_reviews_read)
          const anterior = row.previous_useful_reviews_read == null ? null : Number(row.previous_useful_reviews_read)
          if (hasFewReviews(lidas) || readFewerThanPrevious(lidas, anterior)) ids.add(workId)
        }
        return { filter: "few-reviews" as const, ids }
      })()
    )
  }

  if (filters.includes("outdated-reviews")) {
    queries.push(
      (async () => {
        // Avaliação concluída cujo pool de reviews mudou depois (flag mantida por
        // saveWorkReviews — migration 120). Query direta, sem o mapa de avaliações.
        const data = await fetchAllRows<{ id: string }>(
          () =>
            supabase
              .from("works")
              .select("id")
              .eq("ai_eval_reviews_stale", true)
              .eq("is_archived", false),
          { orderBy: ["id"], label: "curadoria.reviewsStaleIds" },
        )
        return { filter: "outdated-reviews" as const, ids: new Set(data.map((w) => w.id)) }
      })()
    )
  }

  if (filters.includes("outdated-model")) {
    queries.push(
      (async () => {
        const [latest, skipped] = await Promise.all([latestEvalsPromise!, skippedIdsPromise!])
        const ids = new Set<string>()
        for (const [workId, row] of latest) {
          if (skipped.has(workId)) continue
          const versionNum = parsePromptVersion(row.prompt_version)
          const modelMismatch = row.model_name !== MODEL
          const promptMismatch =
            versionNum == null ||
            CURRENT_PROMPT_VERSION_NUM - versionNum > promptVersionTolerance
          if (modelMismatch || promptMismatch) ids.add(workId)
        }
        return { filter: "outdated-model" as const, ids }
      })()
    )
  }

  const filterResults = await Promise.all(queries)
  const matchedByWork = new Map<string, EvaluationFilter[]>()
  for (const { filter, ids } of filterResults) {
    for (const id of ids) {
      const existing = matchedByWork.get(id) ?? []
      existing.push(filter)
      matchedByWork.set(id, existing)
    }
  }

  if (matchedByWork.size === 0) {
    return {
      works: [] as EligibleWork[],
      totalCount: 0,
      matchedCount: 0,
      truncated: false,
      activeFilters: filters,
      promptVersionTolerance,
      lowConfidenceThreshold,
    }
  }

  const eligibleIds = [...matchedByWork.keys()]

  // Chunk size de 100 IDs por request. PostgREST `?id=in.(...)` codifica cada
  // UUID em ~37 chars; 100 IDs ≈ 3.7KB de URL, confortavelmente abaixo de
  // qualquer limite de proxy/cdn (~16KB). Sem chunk, 500+ IDs ultrapassam o
  // limite e a request fica pendurada.
  const CHUNK_SIZE = 100

  type WorkRow = {
    id: string
    title: string
    publication_status_id: number | null
    personal_status_id: number | null
    synopsis_quality: string | null
    total_chapters: number | null
    user_score: number | null
    hiatus_kind: HiatusKind | null
    hiatus_kind_confidence: "high" | "low" | null
    publication_status_note: string | null
  }
  const worksResult = await chunkedInQuery<WorkRow>(eligibleIds, CHUNK_SIZE, (chunk) => {
    // `works_owner`: a fila de curadoria mostra o status de leitura, o ♥ e a NOTA DO DONO (é a
    // tela de trabalho dele). Vêm do espelho dele via a view — `works` já perdeu essas colunas.
    let q = supabase
      .from("works_owner")
      .select("id, title, publication_status_id, personal_status_id, synopsis_quality, total_chapters, user_score, hiatus_kind, hiatus_kind_confidence, publication_status_note")
      .in("id", chunk)
      .eq("is_archived", false)
    if (pubStatusIds.length > 0) q = q.in("publication_status_id", pubStatusIds)
    if (personalStatusIds.length > 0) q = q.in("personal_status_id", personalStatusIds)
    if (synopsisQualities.length > 0) q = q.in("synopsis_quality", synopsisQualities)
    return q.then(({ data, error }) => ({ data: (data ?? []) as WorkRow[], error }))
  })
  if (worksResult.error) throw new Error(String((worksResult.error as { message?: string }).message ?? worksResult.error))

  // Ordena e limita aos 500 que serão exibidos — nesta ordem, SEMPRE (`rankForDisplay`).
  //
  // ⚠️ O corte é REAL e morde em uso normal: com `outdated-reviews` no default a fila passou de
  // 556 para 770 obras na nuvem (11/11) contra o teto de 500. Antes, o `totalCount` saía DEPOIS do
  // slice e a tela dizia "500" com o resto sumindo sem nada acusar; hoje o tamanho real vai junto
  // (`matchedCount`) e a UI o imprime.
  //
  // 🔴 Na aba ativa as que ganharam reviews depois da avaliação vêm PRIMEIRO (proporção N ÷ M) e
  // só então o corte: cortando por título, as que mais cresceram podiam ficar de fora — e são
  // justamente as que a fila existe para mostrar. Sem a opção, a ordem segue por título.
  const MAX_DISPLAYED = 500
  const matchedIds = worksResult.data.map((w) => w.id)
  const [countsById, newUsefulById] = opts.rankByReviewGrowth
    ? await Promise.all([getWorkTagReviewCounts(matchedIds), getReviewGrowthNewUseful(matchedIds)])
    : [null, null]
  const growthById = new Map<string, ReviewGrowth | null>()
  if (countsById && newUsefulById) {
    for (const id of matchedIds) {
      growthById.set(id, toReviewGrowth(countsById.get(id)?.reviewCount ?? 0, newUsefulById.get(id)))
    }
  }
  const { displayed: displayedWorks, matchedCount } = rankForDisplay(worksResult.data, growthById, MAX_DISPLAYED)
  const displayedIds = displayedWorks.map((w) => w.id)

  // Hidrata covers + calculated_scores + última aval em chunks, tudo em paralelo
  // sobre os IDs exibidos. No caminho padrão (pending) a aval é
  // carregada direcionada (≤500 IDs) em vez de varrer a tabela inteira; quando os
  // filtros low-confidence/outdated já dispararam o full-load, reusamos o promise.
  type CoverRow = { work_id: string; url: string | null; is_primary: boolean | null; position: number | null }
  type ScoreRow = { work_id: string; expected_score: number | null }
  // `is_adult` é catálogo (não está na view works_owner) — busca direta em `works`.
  type AdultRow = { id: string; is_adult: boolean | null; edition_state: string | null }
  const [coversResult, scoresResult, adultResult, latestEvals] = await Promise.all([
    chunkedInQuery<CoverRow>(displayedIds, CHUNK_SIZE, (chunk) =>
      supabase
        .from("work_covers")
        .select("work_id, url, is_primary, position")
        .in("work_id", chunk)
        .then(({ data, error }) => ({ data: (data ?? []) as CoverRow[], error })),
    ),
    chunkedInQuery<ScoreRow>(displayedIds, CHUNK_SIZE, (chunk) =>
      supabase
        .from("calculated_scores")
        .select("work_id, expected_score")
        .in("work_id", chunk)
        .then(({ data, error }) => ({ data: (data ?? []) as ScoreRow[], error })),
    ),
    chunkedInQuery<AdultRow>(displayedIds, CHUNK_SIZE, (chunk) =>
      supabase
        .from("works")
        .select("id, is_adult, edition_state")
        .in("id", chunk)
        .then(({ data, error }) => ({ data: (data ?? []) as AdultRow[], error })),
    ),
    loadLatestEvalsForIds(supabase, displayedIds, CHUNK_SIZE),
  ])

  const coversByWork = new Map<string, CoverRow[]>()
  for (const c of coversResult.data) {
    const list = coversByWork.get(c.work_id) ?? []
    list.push(c)
    coversByWork.set(c.work_id, list)
  }
  const scoreByWork = new Map<string, ScoreRow>()
  for (const s of scoresResult.data) {
    scoreByWork.set(s.work_id, s)
  }
  const adultByWork = new Map<string, boolean>()
  const mixedByWork = new Map<string, boolean>()
  for (const a of adultResult.data) {
    adultByWork.set(a.id, Boolean(a.is_adult))
    mixedByWork.set(a.id, isMixedEditionState(a.edition_state))
  }

  const eligibleIdSet = new Set(eligibleIds)
  const evalByWork = new Map(
    [...latestEvals.entries()]
      .filter(([workId]) => eligibleIdSet.has(workId))
      .map(([workId, e]) => [
        workId,
        {
          confidence: e.confidence == null ? null : Number(e.confidence),
          modelName: e.model_name ?? null,
          promptVersion: e.prompt_version ?? null,
          // updated_at reflete a última mudança da avaliação (substituição, edição
          // de scores, etc.). Fallback pra created_at se updated_at faltar.
          evaluatedAt: e.updated_at ?? e.created_at ?? null,
        },
      ])
  )

  const works: EligibleWork[] = displayedWorks.map((w) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row = w as any
    return {
      id: row.id,
      title: row.title,
      publication_status: "",
      publication_status_id: row.publication_status_id ?? null,
      hiatusKind: row.hiatus_kind ?? null,
      hiatusKindConfidence: row.hiatus_kind_confidence ?? null,
      publicationStatusNote: row.publication_status_note ?? null,
      personal_status: "",
      personal_status_id: row.personal_status_id ?? null,
      synopsis_quality: row.synopsis_quality ?? null,
      total_chapters: row.total_chapters,
      cover_url: pickPrimaryCover(coversByWork.get(row.id) ?? []),
      expected_score: scoreByWork.get(row.id)?.expected_score ?? null,
      is_adult: adultByWork.get(row.id) ?? false,
      is_mixed: mixedByWork.get(row.id) ?? false,
      user_score: row.user_score ?? null,
      matchedFilters: matchedByWork.get(row.id) ?? [],
      evaluation: evalByWork.get(row.id) ?? null,
      ...(countsById
        ? {
            tagCount: countsById.get(row.id)?.tagCount ?? 0,
            reviewCount: countsById.get(row.id)?.reviewCount ?? 0,
            reviewGrowth: growthById.get(row.id) ?? null,
          }
        : {}),
    } as EligibleWork
  })

  return {
    works,
    totalCount: works.length,
    /** Quantas obras casaram os filtros ANTES do teto de exibição. */
    matchedCount,
    truncated: matchedCount > works.length,
    activeFilters: filters,
    promptVersionTolerance,
    lowConfidenceThreshold,
  }
}

/**
 * Aba "IA atributos" — fila de avaliação/revisão das 9 notas por critério.
 * Componente apresentacional: a fila já vem buscada pelo pai (a contagem
 * alimenta o título da aba, então precisa rodar independente da aba ativa).
 */
function IaAttributesTab({
  works,
  readIds,
  activeFilters,
  promptVersionTolerance,
  lowConfidenceThreshold,
  pubStatusNames,
  personalStatusNames,
  synopsisQualities,
  predictionQualities,
  hiddenByCap,
}: {
  works: EligibleWork[]
  readIds: string[]
  activeFilters: EvaluationFilter[]
  promptVersionTolerance: number
  lowConfidenceThreshold: number
  pubStatusNames: string[]
  personalStatusNames: string[]
  synopsisQualities: string[]
  predictionQualities: string[]
  /** Obras que casaram os filtros e NÃO couberam no teto de exibição. */
  hiddenByCap: number
}) {
  return (
    <div className="space-y-4">
      <AiEvaluationFilters
        activeFilters={activeFilters}
        currentModel={MODEL}
        currentPromptVersion={PROMPT_VERSION}
        currentPromptVersionNum={CURRENT_PROMPT_VERSION_NUM}
        promptVersionTolerance={promptVersionTolerance}
        lowConfidenceThreshold={lowConfidenceThreshold}
        activePubStatuses={pubStatusNames}
        activePersonalStatuses={personalStatusNames}
        activeSynopsisQualities={synopsisQualities}
        activePredictionQualities={predictionQualities}
      />
      {/* ⚠️ O teto de 500 é payload, não escolha de curadoria — mas silencioso ele vira
          "a fila acabou". Com `outdated-reviews` no default a fila tem 556 na nuvem, então
          isto imprime em uso normal, não em caso de borda. */}
      {hiddenByCap > 0 && (
        <p className="text-xs text-muted-foreground">
          Mostrando as {works.length} primeiras (as que mais ganharam reviews desde a avaliação, depois por
          título) — <strong>{hiddenByCap}</strong>{" "}
          {hiddenByCap === 1 ? "obra casa os filtros e não coube" : "obras casam os filtros e não couberam"}
          . Processe estas e recarregue.
        </p>
      )}
      {/* Modo dos níveis (mig 233): a fila desta aba avaliava com a v32, que está aposentada. A avaliação
          em níveis roda pelo avaliador B (fora desta fila); aqui fica só o aviso. */}
      {isV32EvaluationBlocked() ? (
        <div className="rounded-lg border border-border/70 bg-card/50 px-4 py-3 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">A avaliação por notas (v32) foi aposentada.</p>
          <p className="mt-1">
            Os atributos agora são avaliados em níveis (configuração B). Esta fila não dispara mais avaliação —
            nada aqui é cobrado. Obras sem a avaliação nova aparecem como &ldquo;avaliação pendente&rdquo; na ficha e
            nas listas.
          </p>
        </div>
      ) : (
        <AiEvaluationPanel pendingWorks={works} readIds={readIds} />
      )}
    </div>
  )
}

interface TabHrefs {
  attr: string
  tagsReviews: string
  digests: string
  sources: string
}

/** Barra de abas. `counts=null` (fallback do Suspense) mostra "(…)" enquanto os
 *  contadores carregam — não bloqueia o render do conteúdo da aba ativa. */
function EvalTabBar({
  activeTab,
  hrefs,
  counts,
}: {
  activeTab: string
  hrefs: TabHrefs
  counts: TabCounts | null
}) {
  const n = (v: number | undefined) => (counts ? ` (${v ?? 0})` : " (…)")
  return (
    <div className="flex items-center gap-1 border-b border-border/60">
      <EvalTabLink
        href={hrefs.attr}
        active={activeTab === "atributos"}
        dot={(counts?.attrDot ?? 0) > 0}
        dotLabel={counts ? decisionHint(CURADORIA_DECISION_QUEUE, counts.attrDot) : undefined}
      >
        IA Atributos{n(counts?.attr)}
      </EvalTabLink>
      <EvalTabLink href={hrefs.tagsReviews} active={activeTab === "tags-reviews"}>Tags &amp; Reviews{n(counts?.tagsReviews)}</EvalTabLink>
      {/* Sem `dot`: o digest é backfill pago e opt-in, então NÃO soma no badge da
          barra superior — um contador de 100+ ali faria o badge viver cheio e parar
          de significar "decisão esperando". O número da aba basta. */}
      <EvalTabLink href={hrefs.digests} active={activeTab === "digests"}>Digests{n(counts?.digests)}</EvalTabLink>
      {/* Sem `dot` pelo mesmo motivo do Digests, e aqui o número o justifica sozinho:
          629 das 978 obras têm ≥1 lacuna (medido em 2026-08-15). Um ponto aceso em 64%
          do catálogo faria o badge da barra superior viver cheio e parar de significar
          "decisão esperando". */}
      <EvalTabLink href={hrefs.sources} active={activeTab === "fontes"}>Fontes{n(counts?.sources)}</EvalTabLink>
    </div>
  )
}

interface CountArgs {
  activeFilters: EvaluationFilter[]
  pubStatusIds: number[]
  personalStatusIds: number[]
  synopsisQualities: string[]
  toleranceOverride: number | null
  predictionQualities: string[]
  minReviews: number
  maxReviews: number
  minTags: number
  maxTags: number
}

interface TabCounts {
  attr: number
  /**
   * Quantas obras da fila de atributos são DECISÃO esperando — nunca avaliadas ou
   * aguardando revisão, não-lidas.
   *
   * 🔴 Separado de `attr` porque o default da aba passou a incluir `outdated-reviews`
   * (556 obras na nuvem): derivar o ponto do tamanho da lista o deixaria aceso para
   * sempre, e ponto que sempre toca não é lido — a mesma régua que já mantém Digests
   * e Fontes sem `dot`. E ele sai de `getCuradoriaBadgeUnreadCount`, a MESMA função
   * que alimenta o badge da barra superior: dois critérios pro mesmo fato a dois
   * centímetros um do outro é como o ponto da aba acende com o badge apagado.
   */
  attrDot: number
  tagsReviews: number
  /** Só as ELEGÍVEIS (passam no piso de reviews) — é o que dá pra rodar. */
  digests: number
  /** Obras com ≥1 fonte externa nunca avaliada. */
  sources: number
}

/**
 * Contagens das 2 abas de Curadoria da Obra, cacheadas por combinação de
 * filtros (`unstable_cache`). Metade do que era `getAiEvalTabCounts` antes de
 * /curation/works virar duas páginas — a outra metade (Veredito IA, Interesse,
 * Untracked) mora em app/my-ai-scores/page.tsx. Mesma tag de invalidação
 * (`ai-eval-tab-counts`) das duas páginas: uma mutação em qualquer uma invalida
 * as duas — sem problema, é um refetch barato no DB local.
 */
const getCuradoriaTabCounts = unstable_cache(
  async (args: CountArgs): Promise<TabCounts> => {
    const [attr, revC, tagsC, ackSets, digestQueue, sourceQueue, attrDot] = await Promise.all([
      getEligibleWorks(args.activeFilters, args.pubStatusIds, args.personalStatusIds, [], args.toleranceOverride),
      getWorksWithoutReviews({ pubStatusIds: args.pubStatusIds, personalStatusIds: args.personalStatusIds, minReviews: args.minReviews, maxReviews: args.maxReviews }, { countOnly: true }),
      getWorksWithoutTags({ pubStatusIds: args.pubStatusIds, personalStatusIds: args.personalStatusIds, minTags: args.minTags, maxTags: args.maxTags }, { countOnly: true }),
      getReadAckSets(),
      // A fila do digest NÃO responde aos filtros das outras abas (status pessoal,
      // qualidade de sinopse): nenhum deles diz nada sobre digest pendente. Fica
      // fora de `args` de propósito — entrar ali só faria o cache fragmentar por
      // combinação de filtro sem mudar o número.
      getReviewDigestQueue({ countOnly: true }),
      // Fontes: o MESMO padrão de status pessoal que a aba aplica ao abrir (as obras da sua
      // lista). Com `{}` aqui, o "Fontes (N)" visto das outras abas contava também as nunca
      // tocadas e mudava de 695 para 199 ao clicar na aba.
      getSourceGapQueue(
        { personalStatusIds: args.personalStatusIds.length > 0 ? args.personalStatusIds : SOURCES_DEFAULT_PERSONAL_IDS },
        { countOnly: true },
      ),
      // Ver `TabCounts.attrDot`: mesma fonte do badge da barra superior.
      getCuradoriaBadgeUnreadCount(),
    ])
    const ackAttr = ackSets.get("attr")!
    const ackTR = ackSets.get("tags_reviews")!
    const attrIds = attr.works.map((w) => w.id)
    const trIds = [...new Set([...(revC.ids ?? []), ...(tagsC.ids ?? [])])]
    const [keepAttr, keepTR] = await Promise.all([
      filterWorkIdsByInterest(attrIds, args.synopsisQualities, args.predictionQualities),
      filterWorkIdsByInterest(trIds, args.synopsisQualities, args.predictionQualities),
    ])
    return {
      attr: attrIds.filter((id) => keepAttr.has(id) && !ackAttr.has(id)).length,
      attrDot,
      tagsReviews: trIds.filter((id) => keepTR.has(id) && !ackTR.has(id)).length,
      // Só as elegíveis: o contador da aba promete o que dá pra rodar, não o
      // tamanho da lista (que inclui as barradas pelo piso de reviews).
      digests: digestQueue.eligibleCount,
      sources: sourceQueue.withGapsCount,
    }
  },
  ["curadoria-tab-counts-v3"],
  { revalidate: 60, tags: ["ai-eval-tab-counts"] },
)

const ACTIVE_TAB_COUNT_KEY: Record<string, keyof TabCounts> = {
  atributos: "attr",
  "tags-reviews": "tagsReviews",
  digests: "digests",
  fontes: "sources",
}

/**
 * Contadores das 2 abas — async, renderizado dentro de um <Suspense> para NÃO
 * bloquear o conteúdo da aba ativa. `activeCount` é a contagem fresca da aba
 * ATIVA (a fila já foi buscada no corpo da página) — sobrescreve o valor
 * possivelmente cacheado, garantindo que o badge da aba aberta nunca fique
 * stale e bata exatamente com a lista exibida.
 */
async function TabCountsBar({ activeTab, hrefs, args, activeCount }: { activeTab: string; hrefs: TabHrefs; args: CountArgs; activeCount: number }) {
  const counts = await getCuradoriaTabCounts(args)
  // ⚠️ `ACTIVE_TAB_COUNT_KEY` nunca aponta pra `attrDot`: o número da aba ativa é a
  // lista exibida, e o ponto é outra pergunta ("tem decisão esperando?").
  const merged: TabCounts = { ...counts, [ACTIVE_TAB_COUNT_KEY[activeTab] ?? "attr"]: activeCount }
  return <EvalTabBar activeTab={activeTab} hrefs={hrefs} counts={merged} />
}

const CURADORIA_QUEUES: readonly ReadQueue[] = ["attr", "tags_reviews"]

/**
 * Estado do toggle "Marcar tudo como lido" das 2 filas de Curadoria da Obra.
 * Cacheado (60s + tag `ai-eval-tab-counts`, invalidada nas mutações de leitura)
 * pra não re-varrer as filas a cada navegação. Renderiza no slot de ações do Header.
 */
const getEvalReadSummaryCached = unstable_cache(
  async () => getEvalReadSummary(CURADORIA_QUEUES),
  ["ai-eval-read-summary-curadoria-v1"],
  { revalidate: 60, tags: ["ai-eval-tab-counts"] },
)

async function MarkReadControl() {
  const summary = await getEvalReadSummaryCached()
  // Nada pendente nem lido ⇒ nada a fazer: esconde o botão.
  if (!summary.hasAnyRead && summary.totalUnread === 0) return null
  return <MarkReadButton allRead={summary.allRead} queues={CURADORIA_QUEUES} badgeKey="curadoria" />
}

// Config dos filtros da fila de IA Atributos (tolerância de versão + limiar de
// confiança). Busca a config e abre num diálogo ("Definir Thresholds").
async function AiEvalSettingsControl() {
  const supabase = createAdminClient()
  const { data } = await supabase
    .from("formula_config")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(1)
  const config = data?.[0] as FormulaConfig | undefined
  if (!config) return null
  return (
    <AiEvalSettingsDialog
      config={config}
      currentPromptVersion={PROMPT_VERSION}
      currentPromptVersionNum={CURRENT_PROMPT_VERSION_NUM}
    />
  )
}

export const metadata = { title: "Curadoria da Obra" }

export default async function CuradoriaDaObraPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string | string[]
    pub?: string | string[]
    personal?: string | string[]
    synopsis_q?: string | string[]
    tolerance?: string | string[]
    tab?: string | string[]
    pq?: string | string[]
    maxrev?: string | string[]
    maxtags?: string | string[]
    minrev?: string | string[]
    mintags?: string | string[]
    source?: string | string[]
  }>
}) {
  const params = await searchParams
  const tabRaw = Array.isArray(params.tab) ? params.tab[0] : params.tab
  const activeTab: "atributos" | "tags-reviews" | "digests" | "fontes" =
    // "sem-reviews"/"sem-tags" (URLs antigas) redirecionam pra aba unificada.
    tabRaw === "tags-reviews" || tabRaw === "sem-reviews" || tabRaw === "sem-tags" ? "tags-reviews"
    : tabRaw === "digests" ? "digests"
    : tabRaw === "fontes" ? "fontes"
    : "atributos"

  // Fonte do chip do mapa. Validada contra o universo DERIVADO do banco: um `?source=`
  // inventado tem que virar "qualquer uma", não um filtro que não casa com nada e
  // devolve uma lista vazia com cara de "não há trabalho aqui".
  const sourceRaw = Array.isArray(params.source) ? params.source[0] : params.source
  const activeSource: ExternalSourceId | null =
    sourceRaw && (SELECTABLE_EXTERNAL_SOURCES as readonly string[]).includes(sourceRaw)
      ? (sourceRaw as ExternalSourceId)
      : null

  const parseMax = (v: string | string[] | undefined): number => {
    const raw = Array.isArray(v) ? v[0] : v
    const n = raw != null && /^\d+$/.test(raw) ? parseInt(raw, 10) : 0
    return Math.max(0, n)
  }
  const maxReviews = parseMax(params.maxrev)
  const maxTags = parseMax(params.maxtags)
  const minReviews = parseMax(params.minrev)
  const minTags = parseMax(params.mintags)

  // Filtros de Status + interesse compartilhados pelas 2 abas.
  const { names: pubStatusNames, ids: pubStatusIds } = parseStatusList(params.pub, PUB_STATUS_NAME_TO_ID)
  const { names: personalStatusNames, ids: personalStatusIds } = parseStatusList(
    params.personal,
    PERSONAL_STATUS_NAME_TO_ID,
  )
  const synopsisQualities = parseSynopsisQualities(params.synopsis_q)
  const predictionQualities = parsePredictionQualities(params.pq)

  // Filtros específicos da aba de atributos.
  const activeFilters = parseFilters(params.filter)
  const toleranceRaw = Array.isArray(params.tolerance) ? params.tolerance[0] : params.tolerance
  const toleranceOverride = toleranceRaw != null && /^\d+$/.test(toleranceRaw)
    ? parseInt(toleranceRaw, 10)
    : null

  // Obras marcadas como "lidas" por fila (silenciadas). Os cards exibem o selo
  // "Lida" e o activeCount abaixo desconta as lidas (bate com o contador da aba).
  const ackSets = await getReadAckSets()
  const readIdsFor = (queue: ReadQueue, works: { id: string }[]): string[] => {
    const set = ackSets.get(queue)!
    return works.filter((w) => set.has(w.id)).map((w) => w.id)
  }

  // Href da aba Fontes SEM o `source` — é a base a que os chips do mapa acrescentam a
  // fonte. Fica aqui em cima porque o branch abaixo já o consome; os `hrefs` das outras
  // abas continuam montados no fim (nada os usa antes).
  const pubParam = toParam(params.pub)
  const personalParam = toParam(params.personal)
  const synqParam = toParam(params.synopsis_q)
  const pqParam = toParam(params.pq)
  const sourcesBaseParams = new URLSearchParams({ tab: "fontes" })
  if (pubParam) sourcesBaseParams.set("pub", pubParam)
  if (personalParam) sourcesBaseParams.set("personal", personalParam)
  // Os chips de fonte são <Link>: precisam carregar os filtros ativos, senão clicar
  // num deles descarta em silêncio o recorte que a pessoa acabou de aplicar.
  if (synqParam) sourcesBaseParams.set("synopsis_q", synqParam)
  if (pqParam) sourcesBaseParams.set("pq", pqParam)
  const sourcesBaseHref = `/curation/works?${sourcesBaseParams}`

  let activeContent: ReactNode = null
  // Contagem fresca da aba ativa — sobrescreve o valor cacheado no TabCountsBar
  // (badge da aba aberta nunca stale, bate com a lista exibida).
  let activeCount = 0
  if (activeTab === "tags-reviews") {
    // Fusão "Tags & Reviews": roda os dois universos (sem reviews / sem tags) em
    // paralelo e UNE por id, marcando de qual eixo cada obra veio.
    const [revRes, tagRes] = await Promise.all([
      getWorksWithoutReviews({ pubStatusIds, personalStatusIds, minReviews, maxReviews }),
      getWorksWithoutTags({ pubStatusIds, personalStatusIds, minTags, maxTags }),
    ])
    const merged = new Map<string, TagsReviewsWork>()
    const base = (w: { id: string; title: string; coverUrls: string[]; publicationStatusId?: number | null; personalStatusId?: number | null; interest: string | null; canonicalPresent: boolean; inGolden: boolean; expectedScore: number | null; hiatusKind?: HiatusKind | null; hiatusKindConfidence?: "high" | "low" | null; publicationStatusNote?: string | null }) => ({
      id: w.id,
      title: w.title,
      coverUrls: w.coverUrls,
      publicationStatusId: w.publicationStatusId ?? null,
      personalStatusId: w.personalStatusId ?? null,
      interest: w.interest,
      canonicalPresent: w.canonicalPresent,
      inGolden: w.inGolden,
      expectedScore: w.expectedScore,
      hiatusKind: w.hiatusKind ?? null,
      hiatusKindConfidence: w.hiatusKindConfidence ?? null,
      publicationStatusNote: w.publicationStatusNote ?? null,
      tagCount: 0,
      reviewCount: 0,
    })
    for (const w of revRes.works) merged.set(w.id, { ...base(w), reviewGap: true, tagGap: false })
    for (const w of tagRes.works) {
      const ex = merged.get(w.id)
      if (ex) {
        ex.tagGap = true
        ex.readiness = w.readiness
      } else {
        merged.set(w.id, { ...base(w), reviewGap: false, tagGap: true, readiness: w.readiness })
      }
    }
    const mergedAll = [...merged.values()]
    // Filtro de Interesse (manual + Previsão da IA) pós-fetch, uniforme.
    const keep = await filterWorkIdsByInterest(mergedAll.map((w) => w.id), synopsisQualities, predictionQualities)
    const mergedWorks = mergedAll.filter((w) => keep.has(w.id))
    // Reaproveita as contagens JÁ computadas nos scans de getWorksWithout* (mapas de
    // TODAS as obras) — evita re-varrer work_tags/work_reviews aqui (getWorkTagReviewCounts).
    const tagCounts = tagRes.tagCountByWork ?? new Map<string, number>()
    const revCounts = revRes.usefulCountByWork ?? new Map<string, number>()
    const flags = await fetchAdultScoreFlags(mergedWorks.map((w) => w.id))
    for (const w of mergedWorks) {
      w.tagCount = tagCounts.get(w.id) ?? 0
      w.reviewCount = revCounts.get(w.id) ?? 0
      const f = flags.get(w.id)
      w.isAdult = f?.isAdult ?? false
      w.isMixed = f?.isMixed ?? false
      w.userScore = f?.userScore ?? null
    }
    const readIds = readIdsFor("tags_reviews", mergedWorks)
    activeCount = mergedWorks.length - readIds.length
    activeContent = (
      <TagsReviewsTab
        works={mergedWorks}
        readIds={readIds}
        activePubStatuses={pubStatusNames}
        activePersonalStatuses={personalStatusNames}
        activeInterest={synopsisQualities}
        activePredictionQualities={predictionQualities}
        minReviews={minReviews}
        maxReviews={maxReviews}
        minTags={minTags}
        maxTags={maxTags}
      />
    )
  } else if (activeTab === "fontes") {
    // ⚠️ Os MESMOS filtros que o painel desenha. O painel de filtros é compartilhado e
    // exibe Interesse em toda aba — passá-los pela metade produziria um chip aceso que
    // não filtra nada, que é pior do que não oferecer o controle.
    // Sem escolha de status na URL, o padrão desta aba são as obras da sua lista (ver
    // `SOURCES_DEFAULT_PERSONAL_NAMES`). Escolha explícita sobrepõe.
    const sourcesUsesDefault = personalStatusNames.length === 0
    const sourcesPersonalNames = sourcesUsesDefault ? SOURCES_DEFAULT_PERSONAL_NAMES : personalStatusNames
    const sourcesPersonalIds = sourcesUsesDefault ? SOURCES_DEFAULT_PERSONAL_IDS : personalStatusIds
    const queue = await getSourceGapQueue({
      pubStatusIds,
      personalStatusIds: sourcesPersonalIds,
      synopsisQualities,
      predictionQualities,
      source: activeSource,
    })
    // O contador da aba bate com a LISTA EXIBIDA (mesma regra das outras abas), então
    // filtrar por fonte muda o número — é o que se está pedindo pra ver.
    activeCount = queue.works.length
    activeContent = (
      <SourcesTab
        works={queue.works}
        gapsBySource={queue.gapsBySource}
        totalWorks={queue.totalWorks}
        withGapsCount={queue.withGapsCount}
        activeSource={activeSource}
        activePubStatuses={pubStatusNames}
        activePersonalStatuses={sourcesPersonalNames}
        defaultPersonalStatuses={SOURCES_DEFAULT_PERSONAL_NAMES}
        usingDefaultPersonal={sourcesUsesDefault}
        includeUntouchedHref={`${sourcesBaseHref}${sourcesBaseHref.includes("?") ? "&" : "?"}personal=${encodeURIComponent(ALL_PERSONAL_NAMES.join(","))}`}
        activeInterest={synopsisQualities}
        activePredictionQualities={predictionQualities}
        baseHref={sourcesBaseHref}
      />
    )
  } else if (activeTab === "digests") {
    const queue = await getReviewDigestQueue()
    // O contador da aba conta o que dá pra RODAR, não o tamanho da lista — as
    // barradas pelo piso de reviews aparecem na tela mas não são trabalho
    // disponível, e prometê-las no número faria a aba nunca zerar.
    activeCount = queue.eligibleCount
    activeContent = (
      <DigestsTab
        works={queue.works}
        eligibleCount={queue.eligibleCount}
        blockedCount={queue.blockedCount}
        doneCount={queue.doneCount}
      />
    )
  } else {
    // Interesse (manual + Previsão da IA) filtrado uniformemente pós-fetch (não no
    // getEligibleWorks) — cobre ♥/none/unknown + previsão em todas as abas.
    // O 💬, o crescimento de reviews e a ordem já vêm do `getEligibleWorks` (contados ANTES do
    // teto de exibição, sobre todas as casadas) — contar de novo aqui seria uma 2ª régua para
    // o mesmo número.
    const attrResult = await getEligibleWorks(activeFilters, pubStatusIds, personalStatusIds, [], toleranceOverride, {
      rankByReviewGrowth: true,
    })
    const keep = await filterWorkIdsByInterest(attrResult.works.map((w) => w.id), synopsisQualities, predictionQualities)
    const members = attrResult.works.filter((w) => keep.has(w.id))
    const prep = await loadEvalPrep(members.map((w) => w.id))
    const works = members.map((w) => ({
      ...w,
      prep: prep.get(w.id) ?? null,
    }))
    const readIds = readIdsFor("attr", works)
    activeCount = works.length - readIds.length
    activeContent = (
      <IaAttributesTab
        works={works}
        readIds={readIds}
        activeFilters={activeFilters}
        promptVersionTolerance={attrResult.promptVersionTolerance}
        lowConfidenceThreshold={attrResult.lowConfidenceThreshold}
        pubStatusNames={pubStatusNames}
        personalStatusNames={personalStatusNames}
        synopsisQualities={synopsisQualities}
        predictionQualities={predictionQualities}
        hiddenByCap={Math.max(0, attrResult.matchedCount - attrResult.totalCount)}
      />
    )
  }

  // Preserva os filtros ao trocar de aba.
  const filter = toParam(params.filter)
  const pub = pubParam
  const personal = personalParam
  const tolerance = toParam(params.tolerance)
  const synq = toParam(params.synopsis_q)

  const attrParams = new URLSearchParams()
  if (filter) attrParams.set("filter", filter)
  if (pub) attrParams.set("pub", pub)
  if (personal) attrParams.set("personal", personal)
  if (synq) attrParams.set("synopsis_q", synq)
  if (tolerance) attrParams.set("tolerance", tolerance)
  const attrHref = attrParams.toString() ? `/curation/works?${attrParams}` : "/curation/works"

  const tagsReviewsParams = new URLSearchParams({ tab: "tags-reviews" })
  if (pub) tagsReviewsParams.set("pub", pub)
  if (personal) tagsReviewsParams.set("personal", personal)
  if (synq) tagsReviewsParams.set("synopsis_q", synq)
  if (minReviews > 0) tagsReviewsParams.set("minrev", String(minReviews))
  if (maxReviews > 0) tagsReviewsParams.set("maxrev", String(maxReviews))
  if (minTags > 0) tagsReviewsParams.set("mintags", String(minTags))
  if (maxTags > 0) tagsReviewsParams.set("maxtags", String(maxTags))
  const tagsReviewsHref = `/curation/works?${tagsReviewsParams}`

  // A aba de digests não carrega filtro nenhum na URL — ver o comentário no
  // contador: os filtros das outras abas não descrevem digest pendente.
  // A aba de Fontes CARREGA pub/personal (ela filtra por status como as outras), mas
  // não o `source`: a aba é o mapa inteiro; o chip é que recorta.
  const hrefs: TabHrefs = {
    attr: attrHref,
    tagsReviews: tagsReviewsHref,
    digests: "/curation/works?tab=digests",
    sources: sourcesBaseHref,
  }
  const countArgs: CountArgs = {
    activeFilters,
    pubStatusIds,
    personalStatusIds,
    synopsisQualities,
    toleranceOverride,
    predictionQualities,
    minReviews,
    maxReviews,
    minTags,
    maxTags,
  }

  return (
    <div className="space-y-4">
      <Header
        title="Curadoria da Obra"
        description="Notas de IA e dados do catálogo — uma linha por obra, compartilhada por todo mundo. Editar aqui muda o que qualquer leitor vê."
        icon={<Wrench />}
        actions={
          <>
            <Suspense fallback={null}>
              <AiEvalSettingsControl />
            </Suspense>
            <Suspense fallback={null}>
              <MarkReadControl />
            </Suspense>
          </>
        }
      />

      <Suspense fallback={<EvalTabBar activeTab={activeTab} hrefs={hrefs} counts={null} />}>
        <TabCountsBar activeTab={activeTab} hrefs={hrefs} args={countArgs} activeCount={activeCount} />
      </Suspense>

      {activeContent}
    </div>
  )
}
