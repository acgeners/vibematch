import { createAdminClient } from "@/lib/supabase/admin"
import { cache } from "react"
import { HIATUS_SELECT_COLUMNS, hiatusFieldsFromRow } from "@/lib/works/hiatus-display"
import type { HiatusFields } from "@/lib/works/hiatus-display"
import { getInterestReader, getInterestReaderFor } from "@/server/queries/user-interest"
import { fetchAllRows, fetchAllRowsParallel } from "@/lib/supabase/paginate"
import { coverCandidates, pickPrimaryCover, pickPrimarySynopsis, splitSynopsesFromText } from "@/lib/work-derived"
import { PERSONAL_STATUSES_BY_ID } from "@/lib/constants/criteria"
import { TAG_GROUP_ID_TO_NORMALIZED_SLUG } from "@/lib/constants/tag-groups-utils"
import { getCurrentUserId, getSessionUserId } from "@/server/queries/current-user"
import { getPersonalStateReader, getPersonalStateReaderFor, EMPTY_PERSONAL_STATE } from "@/server/queries/user-work-state"
import type { PersonalStateReader } from "@/server/queries/user-work-state"
import { getScoresReader, getScoresReaderFor } from "@/server/queries/user-scores"
import { defaultMixedEdition, isMixedEditionState } from "@/lib/editions/mixed-edition"
import { mentionsExplicitSexualContent } from "@/lib/editions/edition-content"
import { getMixedEditionSettings, loadMixedEditionSettingsFor, visibleTagIdsOnNormal } from "@/server/queries/edition-scores"
import {
  isFullyReadPersonalStatus,
  isUnreadPersonalStatus,
  personalStatusNameOrDefault,
} from "@/lib/constants/status-lookups"
import { topNonCriterionDrivers } from "@/lib/calculations/ridge-feature-labels"
import type { PredictionDriver } from "@/lib/calculations/ridge-feature-labels"
import { loadCurrentLevels } from "@/server/queries/attribute-levels"
import { levelsUsable, trainingAdultEdition } from "@/lib/attributes/levels"
import type { WorkLevels } from "@/lib/attributes/levels"
import { listLevelsFrom } from "@/lib/attributes/level-filters"
import type { ListLevels } from "@/lib/attributes/level-filters"
import { SYNOPSIS_QUALITIES } from "@/types/domain"
import type { CandidateWorkInput, RatedWorkInput, RecommendationMode, ReviewDigest } from "@/lib/ai-recommendation/types"
import { getRanking, type RankingFilters } from "@/server/queries/ranking"
import { loadOwnAssessments, ownAssessmentOf } from "@/server/queries/own-assessment"
import { resolveInterestPromptVersion } from "@/lib/ai-evaluation/compiled-preferences"
import { buildPlan } from "@/lib/orchestration"
import { loadWorkReadinessSnapshots } from "@/lib/orchestration/integrations/readiness-loader"
import { toUiReadiness, type UiReadiness } from "@/lib/orchestration/ui-readiness"

// ── O estado pessoal vem de `user_work_state`, do usuário DA SESSÃO ────────────────────
//
// Desde a mig 154 as colunas pessoais não moram mais em `works` (catálogo compartilhado):
// moram em `user_work_state`, uma linha por (user_id, work_id). Toda query daqui EMBUTE esse
// estado e o filtra por `user_work_state.user_id = getCurrentUserId()`.
//
// ⚠️ NÃO use a view `works_owner` aqui. Ela resolve o join num usuário FIXO (a linha mais
// antiga de `user_settings` = o dono), então serviria as notas e as favoritas DELE a qualquer
// pessoa logada — sem erro, só recomendação errada. Ela existe como ponte de compatibilidade
// para os call sites ainda não religados, não como jeito certo de ler dado pessoal.
//
// Embed sem `!inner` = LEFT JOIN: a obra volta mesmo para quem não tem linha de estado
// (usuário novo), com o array vazio. Com `!inner`, só voltam as obras que têm estado — é o que
// os filtros pessoais (favorita, já avaliada) precisam.
// `!inner`: só as obras já avaliadas pelo usuário entram no perfil de gosto (é o
// conjunto de treino). O filtro por `user_work_state.user_id` mora em cada query.
const RATED_WORK_SELECT = `
  id,
  title,
  updated_at,
  edition_state,
  canonical_synopsis,
  user_work_state!inner(
    user_score,
    personal_status_id,
    read_edition
  ),
  work_tags(tag_id, tags(name, tag_group_id)),
  work_synopses(text, is_primary, position)
`

// Hidratação de candidato: LEFT embed (sem `!inner`) — a obra volta mesmo se o usuário
// nunca a tocou (candidato de descoberta), com o estado vazio.
// ⚠️ `calculated_scores` (expected_score, personal_fit) NÃO tem `user_id` — é uma linha por obra,
// derivada do modelo treinado nas notas do DONO. Enquanto ela não for particionada por usuário
// (Fase 3), o candidato de um não-dono sai com o estado pessoal certo e a Nota Prevista do dono.
const CANDIDATE_WORK_SELECT = `
  id,
  title,
  is_adult,
  edition_state,
  canonical_synopsis,
  review_summary,
  user_work_state(user_score, is_favorite),
  calculated_scores(platform_avg, total_votes, expected_score, personal_fit),
  work_tags(tag_id, tags(name, tag_group_id)),
  work_synopses(text, is_primary, position),
  work_covers(url, is_primary, position)
`

// `!inner` + filtro `is_favorite`: só as favoritas do usuário. Mesmos campos do candidato.
const FAVORITE_WORK_SELECT = `
  id,
  title,
  edition_state,
  canonical_synopsis,
  review_summary,
  user_work_state!inner(user_score, is_favorite),
  calculated_scores(platform_avg, total_votes, expected_score, personal_fit),
  work_tags(tag_id, tags(name, tag_group_id)),
  work_synopses(text, is_primary, position),
  work_covers(url, is_primary, position)
`

/**
 * O estado pessoal embutido chega como ARRAY (de `works`, a relação com `user_work_state` é
 * um-para-muitos: uma linha por usuário). Filtrado por `user_id`, o array tem 0 ou 1 item —
 * 0 quando o usuário nunca tocou na obra.
 */
function pickUserState(row: Record<string, unknown>): Record<string, unknown> | null {
  const rows = row.user_work_state as Record<string, unknown>[] | Record<string, unknown> | null
  if (!rows) return null
  return Array.isArray(rows) ? (rows[0] ?? null) : rows
}

interface RawTagRow {
  tag_id?: string | null
  tags?: { name?: string | null; tag_group_id?: string | null } | null
}

interface RawSynopsisRow {
  text?: string | null
  is_primary?: boolean | null
  position?: number | null
}

interface RawCoverRow {
  url?: string | null
  is_primary?: boolean | null
  position?: number | null
}

function buildTags(rows: RawTagRow[] | null | undefined): Array<{ name: string; group: string | null }> {
  return (rows ?? [])
    .map((wt) => wt.tags)
    .filter((t): t is { name: string; tag_group_id?: string | null } => Boolean(t?.name))
    .map((t) => ({
      name: t.name,
      group: t.tag_group_id ? (TAG_GROUP_ID_TO_NORMALIZED_SLUG[t.tag_group_id] ?? null) : null,
    }))
}

// ── Os atributos que vão aos prompts: os NÍVEIS (mig 233), nunca a v32 ─────────────────────────
//
// Modo dos níveis: perfil de gosto, ranker/Veredito e chat recebem o nível de cada atributo da
// avaliação em vigor, em palavra (`levelsPromptLine`). Obra sem avaliação em vigor — ou com a estrutura
// de versões mudada desde a avaliação (`levelsUsable`) — vai como "avaliação pendente": a v32 não é
// substituta e nenhum nível é presumido. Os atributos sob lacre ficam de fora (`listLevelsFrom`).
//
// ⚠️ O offset per-user (`attribute_bias`) não se aplica: ele é uma correção em PONTOS da escala 0–10
// da v32 e não tem tradução para nível. `categoryScores` segue no tipo, sempre vazio.
//
// Obra mixed: o Conteúdo Adulto muda de versão para versão. No histórico do perfil vale a versão LIDA
// (a régua do treino da Nota Prevista, `trainingAdultEdition`); nos candidatos, a versão padrão de quem
// recebe a recomendação.
type Admin = ReturnType<typeof createAdminClient>

async function promptLevelsFor(
  supabase: Admin,
  rows: readonly Record<string, unknown>[],
  editionOf: (row: Record<string, unknown>, levels: WorkLevels) => "normal" | "r18" | null,
): Promise<Map<string, ListLevels | null>> {
  const out = new Map<string, ListLevels | null>()
  if (rows.length === 0) return out
  const all = await loadCurrentLevels(supabase, { workIds: rows.map((r) => r.id as string) })
  for (const row of rows) {
    const id = row.id as string
    const wl = all.get(id)
    const state = (row.edition_state as string | null | undefined) ?? null
    out.set(id, wl && levelsUsable(wl, state).ok ? listLevelsFrom(wl, wl.twoVersions ? editionOf(row, wl) : null) : null)
  }
  return out
}

/** Os níveis dos CANDIDATOS: obra mixed na versão padrão de quem recebe a recomendação. */
async function candidateLevelsFor(
  supabase: Admin,
  userId: string,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, ListLevels | null>> {
  const anyMixed = rows.some((r) => isMixedEditionState(r.edition_state as string | null | undefined))
  const edition = anyMixed ? defaultMixedEdition(await loadMixedEditionSettingsFor(userId, supabase)) : "normal"
  return promptLevelsFor(supabase, rows, () => edition)
}

/**
 * Sinopse usada nos prompts de recomendação. Prefere `canonical_synopsis`
 * (consolidada via IA). Se não existir, faz fallback split + bloco mais longo
 * em cima da `pickPrimarySynopsis` — evita o problema antigo de truncar no
 * meio da primeira sinopse concatenada.
 */
function pickRecommendationSynopsis(
  canonical: string | null | undefined,
  rawRows: RawSynopsisRow[] | null | undefined,
): string | null {
  if (canonical && canonical.trim()) return canonical.trim()
  const raw = pickPrimarySynopsis(rawRows)
  if (!raw) return null
  const blocks = splitSynopsesFromText(raw)
  if (blocks.length === 0) return raw
  return [...blocks].sort((a, b) => b.length - a.length)[0] ?? raw
}

/**
 * Digest estruturado das reviews (Item C, Passe 2), em lote. Fetch SEPARADO e
 * TOLERANTE (não vai no CANDIDATE_WORK_SELECT): se a migration 103 ainda não foi
 * aplicada, a coluna não existe e o select erraria — aqui a falha cai em mapa
 * vazio (consultor usa o review_summary do Passe 1 como fallback).
 */
export async function fetchReviewDigestsBatch(workIds: string[]): Promise<Map<string, ReviewDigest>> {
  const out = new Map<string, ReviewDigest>()
  if (workIds.length === 0) return out
  const supabase = createAdminClient()
  const { data, error } = await supabase.from("works").select("id, review_digest").in("id", workIds)
  if (error) {
    console.warn("[recommendations] review_digest indisponível (migration 103?):", error.message)
    return out
  }
  for (const row of data ?? []) {
    const r = row as { id: string; review_digest: ReviewDigest | null }
    if (r.review_digest) out.set(r.id, r.review_digest)
  }
  return out
}

export async function getRatedWorksForProfile(
  limit = 200,
  /**
   * DONO das notas. Explícito quando quem chama JÁ resolveu a identidade — sem ele,
   * `getCurrentUserId()` cai no singleton sem sessão e a contagem volta a ser a do
   * dono. Mesmo padrão do `userIdOverride` de `getTagPreferenceRows`.
   */
  userIdOverride?: string,
): Promise<RatedWorkInput[]> {
  const supabase = createAdminClient()
  const userId = userIdOverride ?? (await getCurrentUserId(supabase))
  const { data, error } = await supabase
    .from("works")
    .select(RATED_WORK_SELECT)
    .eq("user_work_state.user_id", userId)
    .not("user_work_state.user_score", "is", null)
    .eq("is_archived", false)
    .order("updated_at", { ascending: false })
    .limit(limit)

  if (error) {
    throw new Error(`Falha lendo obras avaliadas: ${error.message}`)
  }

  // A avaliação pessoal (categorias de gosto; a antiga só como reserva) do MESMO usuário da nota.
  const rows = (data ?? []) as unknown as Record<string, unknown>[]
  const [assessments, levelsById] = await Promise.all([
    loadOwnAssessments(userId, rows.map((w) => w.id as string)),
    // Obra mixed: o Conteúdo Adulto da versão que a pessoa LEU (a régua do treino).
    promptLevelsFor(supabase, rows, (row, wl) => trainingAdultEdition(wl, (pickUserState(row)?.read_edition as string | null | undefined) ?? null)),
  ])
  return rows.map((work) => {
    const state = pickUserState(work) ?? {}
    const synopsis = pickRecommendationSynopsis(
      work.canonical_synopsis as string | null | undefined,
      (work.work_synopses as RawSynopsisRow[] | undefined)?.map((s) => ({
        text: s.text ?? null,
        is_primary: s.is_primary ?? null,
        position: s.position ?? null,
      })),
    )
    const personalStatusId = state.personal_status_id as number | null
    const personalStatus = personalStatusId != null
      ? PERSONAL_STATUSES_BY_ID[personalStatusId]?.status ?? null
      : null

    return {
      id: work.id as string,
      title: work.title as string,
      userScore: state.user_score != null ? Number(state.user_score) : null,
      ownAssessment: ownAssessmentOf(assessments, work.id as string),
      personalStatus,
      synopsis,
      categoryScores: {},
      levels: levelsById.get(work.id as string) ?? null,
      tags: buildTags(work.work_tags as RawTagRow[] | null),
    } satisfies RatedWorkInput
  })
}

export interface FavoriteCandidate extends CandidateWorkInput {
  coverUrls: string[]
  isAlreadyRated: boolean
}

function mapRowToCandidate(
  row: unknown,
  levelsById: ReadonlyMap<string, ListLevels | null>,
  reviewDigest: ReviewDigest | null = null,
): FavoriteCandidate {
  const work = row as Record<string, unknown>
  const state = pickUserState(work)
  const calc = (work.calculated_scores as { platform_avg?: number | null; total_votes?: number | null; expected_score?: number | null; personal_fit?: number | null } | null) ?? null
  const synopsis = pickRecommendationSynopsis(
    work.canonical_synopsis as string | null | undefined,
    (work.work_synopses as RawSynopsisRow[] | undefined)?.map((s) => ({
      text: s.text ?? null,
      is_primary: s.is_primary ?? null,
      position: s.position ?? null,
    })),
  )
  const coverUrls = coverCandidates(
    (work.work_covers as RawCoverRow[] | undefined)?.map((c) => ({
      url: c.url ?? null,
      is_primary: c.is_primary ?? null,
      position: c.position ?? null,
    })),
  )

  return {
    id: work.id as string,
    title: work.title as string,
    isAdult: Boolean(work.is_adult),
    isMixed: isMixedEditionState(work.edition_state as string | null | undefined),
    synopsis,
    categoryScores: {},
    levels: levelsById.get(work.id as string) ?? null,
    tags: buildTags(work.work_tags as RawTagRow[] | null),
    expectedScore: calc?.expected_score != null ? Number(calc.expected_score) : null,
    fitScore: calc?.personal_fit != null ? Number(calc.personal_fit) : null,
    platformAvg: calc?.platform_avg != null ? Number(calc.platform_avg) : null,
    totalVotes: calc?.total_votes != null ? Number(calc.total_votes) : null,
    reviewSummary: (work.review_summary as string | null) ?? null,
    reviewDigest,
    coverUrls,
    isAlreadyRated: state?.user_score != null,
  } satisfies FavoriteCandidate
}

export async function getFavoriteCandidates(
  mode: Extract<RecommendationMode, "next_read" | "full_analysis">,
  limit = 20,
): Promise<FavoriteCandidate[]> {
  const supabase = createAdminClient()
  const userId = await getCurrentUserId(supabase)
  let query = supabase
    .from("works")
    .select(FAVORITE_WORK_SELECT)
    .eq("user_work_state.user_id", userId)
    .eq("user_work_state.is_favorite", true)
    .eq("is_archived", false)

  if (mode === "next_read") {
    query = query.is("user_work_state.user_score", null)
  }

  const { data, error } = await query.order("updated_at", { ascending: false }).limit(limit)

  if (error) {
    throw new Error(`Falha lendo favoritos: ${error.message}`)
  }

  const rows = data ?? []
  const ids = rows.map((r) => (r as { id: string }).id)
  const [digestById, levelsById] = await Promise.all([
    fetchReviewDigestsBatch(ids),
    candidateLevelsFor(supabase, userId, rows as unknown as Record<string, unknown>[]),
  ])
  return rows.map((row) => {
    const id = (row as { id: string }).id
    return mapRowToCandidate(row, levelsById, digestById.get(id) ?? null)
  })
}

/**
 * Candidatos do ranking: usa os filtros aplicados na página /ranking, pega os
 * top-N por `final_score` (a ordenação default de `getRanking`) e hidrata os
 * mesmos campos que `getFavoriteCandidates` retorna. Inclui obras NÃO
 * favoritadas — foco em descoberta.
 */
export async function getRankingCandidates(
  filters: RankingFilters,
  limit = 20,
): Promise<FavoriteCandidate[]> {
  // Pool de candidatos = top-N por Nota Esperada (a previsão de referência),
  // não por final_score legado. Sobrepõe o sort de exibição da página.
  const entries = await getRanking({ ...filters, sortBy: "expected_score", sortDir: "desc", topN: limit })
  if (entries.length === 0) return []
  const ids = entries.map((e) => e.workId)

  const supabase = createAdminClient()
  const userId = await getCurrentUserId(supabase)
  const { data, error } = await supabase
    .from("works")
    .select(CANDIDATE_WORK_SELECT)
    .eq("user_work_state.user_id", userId)
    .in("id", ids)
  if (error) throw new Error(`Falha hidratando candidatos do ranking: ${error.message}`)

  const [digestById, levelsById] = await Promise.all([
    fetchReviewDigestsBatch(ids),
    candidateLevelsFor(supabase, userId, (data ?? []) as unknown as Record<string, unknown>[]),
  ])
  const byId = new Map<string, FavoriteCandidate>()
  for (const row of data ?? []) {
    const id = (row as { id: string }).id
    byId.set(id, mapRowToCandidate(row, levelsById, digestById.get(id) ?? null))
  }
  // Preserva a ordem do ranking original.
  return ids.map((id) => byId.get(id)).filter((c): c is FavoriteCandidate => Boolean(c))
}

/**
 * Hidrata uma obra única como `FavoriteCandidate`. Usado pelo re-rank
 * sob demanda (1 obra) disparado do botão "Rankear" da cell Veredito IA.
 * Filtra obras arquivadas pra evitar consumir LLM call à toa.
 */
export async function getCandidateById(workId: string): Promise<FavoriteCandidate | null> {
  const supabase = createAdminClient()
  const userId = await getCurrentUserId(supabase)
  const { data, error } = await supabase
    .from("works")
    .select(CANDIDATE_WORK_SELECT)
    .eq("user_work_state.user_id", userId)
    .eq("id", workId)
    .eq("is_archived", false)
    .maybeSingle()
  if (error) throw new Error(`Falha hidratando obra ${workId}: ${error.message}`)
  if (!data) return null
  const [digestById, levelsById] = await Promise.all([
    fetchReviewDigestsBatch([workId]),
    candidateLevelsFor(supabase, userId, [data as unknown as Record<string, unknown>]),
  ])
  return mapRowToCandidate(data, levelsById, digestById.get(workId) ?? null)
}

export interface StaleAlignmentWork {
  id: string
  title: string
  coverUrls: string[]
  publicationStatusId: number | null
  personalStatusId: number | null
  alignmentScore: number | null
  alignmentAt: string | null
}

/**
 * Lista obras cujo Veredito IA (alignment_score) ficou desatualizado — têm
 * alignment_score persistido mas alignment_stale=true (a obra foi editada ou
 * re-avaliada depois do último re-rank). Filtra arquivadas e ordena pelo
 * re-rank mais antigo primeiro. Alimenta a fila de re-rank em lote.
 */
export async function getStaleAlignmentWorks(
  limit = 200,
  opts: { pubStatusIds?: number[]; personalStatusIds?: number[] } = {},
): Promise<StaleAlignmentWork[]> {
  const supabase = createAdminClient()
  // Veredito IA é per-usuário (ver getAlignmentQueueWorks) — o filtro de "stale"
  // não pode mais ser feito no SQL contra a linha compartilhada (`!inner` +
  // `.eq()`), senão devolveria o stale de QUALQUER UM, não do usuário atual.
  // LEFT join simples + overlay + filtro em JS, igual à função irmã. Status de
  // leitura é a MESMA história: `works_owner.personal_status_id` é sempre o do
  // DONO — vem de `getPersonalStateReader()` (per usuário) e filtra em JS.
  const [reader, personalReader] = await Promise.all([getScoresReader(), getPersonalStateReader()])
  // Busca ampla — o corte acontece DEPOIS do filtro em JS (um corte pré-filtro sub-contaria
  // candidatos reais, dependendo da ordem física das linhas).
  //
  // 🔴 E era exatamente isso que o `.limit(5000)` daqui NÃO entregava: o PostgREST corta em
  // 1000 de qualquer jeito, anulando em silêncio a intenção que o comentário declarava.
  // Medido em 2026-09-08: 1.010 obras ativas e recorte ESTÁVEL entre execuções — as MESMAS
  // 10 obras nunca podiam entrar no pool de Veredito desatualizado, por mais que o filtro
  // posterior as qualificasse.
  const data = await fetchAllRows<unknown>(
    () => {
      let q = supabase
        .from("works_owner")
        .select(
          "id, title, publication_status_id, work_covers(url, is_primary, position), calculated_scores(alignment_score, alignment_at, alignment_stale)",
        )
        .eq("is_archived", false)
      if (opts.pubStatusIds && opts.pubStatusIds.length > 0) {
        q = q.in("publication_status_id", opts.pubStatusIds)
      }
      return q
    },
    { orderBy: ["id"], label: "getAlignmentQueueWorks.candidates" },
  )

  const candidates = (data ?? [])
    .map((row) => {
      const w = row as Record<string, unknown>
      const calc = reader.overlay(
        w.id as string,
        (w.calculated_scores as {
          alignment_score?: number | null
          alignment_at?: string | null
          alignment_stale?: boolean | null
        } | null) ?? null,
      )
      return {
        id: w.id as string,
        title: w.title as string,
        publicationStatusId: w.publication_status_id != null ? Number(w.publication_status_id) : null,
        personalStatusId: personalReader.get(w.id as string).personalStatusId,
        coverUrls: coverCandidates(
          (w.work_covers as RawCoverRow[] | undefined)?.map((c) => ({
            url: c.url ?? null,
            is_primary: c.is_primary ?? null,
            position: c.position ?? null,
          })),
        ),
        alignmentScore: calc?.alignment_score != null ? Number(calc.alignment_score) : null,
        alignmentStale: Boolean(calc?.alignment_stale),
        alignmentAt: calc?.alignment_at ?? null,
      }
    })
    .filter((w) => w.alignmentScore != null && w.alignmentStale)
    .filter(
      (w) =>
        !opts.personalStatusIds ||
        opts.personalStatusIds.length === 0 ||
        (w.personalStatusId != null && opts.personalStatusIds.includes(w.personalStatusId)),
    )

  // Ordena por re-rank mais antigo primeiro (PostgREST não ordena por coluna
  // embedada de forma confiável — ordena em JS), corta no limite por último.
  candidates.sort((a, b) => {
    const at = a.alignmentAt ? new Date(a.alignmentAt).getTime() : 0
    const bt = b.alignmentAt ? new Date(b.alignmentAt).getTime() : 0
    return at - bt
  })
  return candidates.slice(0, limit).map(
    ({ id, title, publicationStatusId, personalStatusId, coverUrls, alignmentScore, alignmentAt }) =>
      ({ id, title, publicationStatusId, personalStatusId, coverUrls, alignmentScore, alignmentAt }) satisfies StaleAlignmentWork,
  )
}

export interface AlignmentQueueWork {
  id: string
  title: string
  /** Todas as capas (primária primeiro) — pro fallback quando uma falha. */
  coverUrls: string[]
  publicationStatusId: number | null
  personalStatusId: number | null
  synopsisQuality: string | null
  expectedScore: number | null
  alignmentScore: number | null
  alignmentStale: boolean
  alignmentAt?: string | null
  /** Hidratados só na aba ativa (cards) — ausentes no caminho do cache de contagens. */
  tagCount?: number | null
  reviewCount?: number | null
  /** Chip 🔞 (works.is_adult) e badge "Real" (works_owner.user_score) — anexados na page. */
  isAdult?: boolean
  /** Obra `mixed` (versão normal + R18) — decide o selo junto com `isAdult` (`workContentBadge`). */
  isMixed?: boolean
  userScore?: number | null
}

/**
 * Leitor do estado pessoal de uma fila — carregado SÓ quando o resultado depende dele.
 *
 * Nas duas filas (Veredito e Interesse) o estado pessoal entra em dois lugares: o filtro de
 * status pessoal, que só age com `personalStatusIds` preenchido, e os campos exibidos de cada
 * obra, que o modo contagem não monta. Contagem sem filtro pessoal, portanto, não lê
 * `user_work_state`. Medido em 2026-10-04: a action da barra lia a tabela inteira da pessoa
 * DUAS vezes por carga (~54 KB cada), uma por fila — o `cache()` do React não deduplica ali.
 * O leitor neutro devolve o mesmo `EMPTY_PERSONAL_STATE` que o visitante já recebe.
 */
const SEM_ESTADO_PESSOAL: PersonalStateReader = { userId: null, get: () => EMPTY_PERSONAL_STATE }

function leitorPessoalDaFila(opts: { countOnly?: boolean; personalStatusIds?: number[]; userId?: string }): Promise<PersonalStateReader> {
  const dependeDoEstado = !opts.countOnly || (opts.personalStatusIds?.length ?? 0) > 0
  if (!dependeDoEstado) return Promise.resolve(SEM_ESTADO_PESSOAL)
  return opts.userId ? getPersonalStateReaderFor(opts.userId) : getPersonalStateReader()
}

/** As leituras de notas e de Interesse da conta explícita (dentro de cache) ou da sessão. */
const leitorDeNotas = (userId?: string) => (userId ? getScoresReaderFor(userId) : getScoresReader())
const leitorDeInteresse = (userId?: string) => (userId ? getInterestReaderFor(userId) : getInterestReader())

/**
 * Fila de Veredito IA pra aba /my-ai-scores?tab=ia-rk. Dois estados:
 *   - "stale": tem alignment_score mas alignment_stale=true (re-rank velho)
 *   - "unranked": ainda não tem alignment_score (nunca passou pelo re-rank)
 * Filtra por status (publicação/leitura) em SQL e por estado em JS. Sort é no
 * client. Separada de getStaleAlignmentWorks, que segue alimentando só o
 * re-rank em LOTE de desatualizados (re-rankear a biblioteca inteira de uma vez
 * não faria sentido — custo de LLM).
 */
export async function getAlignmentQueueWorks(opts: {
  states?: Array<"stale" | "unranked">
  pubStatusIds?: number[]
  personalStatusIds?: number[]
  synopsisQualities?: string[]
  /** Caminho do badge: pula o join de capas/título — só o suficiente pra filtrar
   *  o estado e contar (evita hidratar covers de ~750 obras à toa no fan-out). */
  countOnly?: boolean
  /** Conta JÁ RESOLVIDA por quem chama de dentro de `unstable_cache`, onde a sessão não pode ser lida. Sem ela, a sessão. */
  userId?: string
}): Promise<AlignmentQueueWork[]> {
  const states: Array<"stale" | "unranked"> = opts.states ?? ["stale", "unranked"]
  const wantStale = states.includes("stale")
  const wantUnranked = states.includes("unranked")
  const supabase = createAdminClient()
  // O Veredito IA é per-usuário (mora em user_calculated_scores pra quem não é o
  // dono — ver server/queries/user-scores.ts). Sem isto, a fila usaria sempre o
  // alignment_score da linha COMPARTILHADA, que só reflete quem rankeou por
  // último — um assinante veria obras que ELE já rankeou como "não avaliadas".
  // Status de leitura é a mesma história: `works_owner.personal_status_id` é
  // sempre o do DONO — vem de `getPersonalStateReader()` e filtra em JS.
  const [reader, personalReader] = await Promise.all([leitorDeNotas(opts.userId), leitorPessoalDaFila(opts)])
  // String não-literal (`: string`) de propósito: um ternário de literais no
  // `.select()` faz o parser de tipos do supabase-js estourar (ParserError). As
  // linhas já são lidas via `Record<string, unknown>` abaixo, então o `any` aqui
  // é inofensivo.
  const selectCols: string = opts.countOnly
    ? "id, calculated_scores(alignment_score, alignment_stale)"
    : "id, title, publication_status_id, synopsis_quality, work_covers(url, is_primary, position), calculated_scores(expected_score, alignment_score, alignment_stale, alignment_at)"
  const build = () => {
    let query = supabase
      .from("works_owner")
      .select(selectCols)
      .eq("is_archived", false)
      .neq("ai_eval_status", "skipped")
    if (opts.pubStatusIds && opts.pubStatusIds.length > 0) {
      query = query.in("publication_status_id", opts.pubStatusIds)
    }
    if (opts.synopsisQualities && opts.synopsisQualities.length > 0) {
      query = query.in("synopsis_quality", opts.synopsisQualities)
    }
    return query
  }
  // 🔴 Paginada. Era `.limit(5000)`, que o PostgREST corta em 1000 sem erro: com 1.085 obras
  // ativas (24/11/2026) a fila e o badge olhavam um recorte arbitrário, e uma obra stale fora dele
  // sumia dos dois. O cap de 500 de antes já tinha causado a divergência aba×badge.
  const data = await fetchAllRows<unknown>(build, {
    orderBy: ["id"],
    label: "Falha listando fila de Veredito IA",
  })

  const rows: AlignmentQueueWork[] = []
  for (const row of data) {
    const w = row as Record<string, unknown>
    const calc = reader.overlay(
      w.id as string,
      (w.calculated_scores as {
        expected_score?: number | null
        alignment_score?: number | null
        alignment_stale?: boolean | null
        alignment_at?: string | null
      } | null) ?? null,
    )
    const alignmentScore = calc?.alignment_score != null ? Number(calc.alignment_score) : null
    const alignmentStale = Boolean(calc?.alignment_stale)
    const isStale = alignmentScore != null && alignmentStale
    const isUnranked = alignmentScore == null
    if (!((wantStale && isStale) || (wantUnranked && isUnranked))) continue
    // Calculado ANTES do early-return do countOnly: o caminho de contagem
    // (countStaleAlignmentWorks/getAllQueueMemberIds) também precisa respeitar
    // o filtro de status pessoal quando ele é passado.
    const personalStatusId = personalReader.get(w.id as string).personalStatusId
    if (
      opts.personalStatusIds &&
      opts.personalStatusIds.length > 0 &&
      (personalStatusId == null || !opts.personalStatusIds.includes(personalStatusId))
    ) {
      continue
    }
    if (opts.countOnly) {
      // Só o comprimento importa pro badge — evita montar covers/campos por obra.
      rows.push({ id: w.id as string } as AlignmentQueueWork)
      continue
    }
    const coverUrls = orderedCoverUrls(w.work_covers as RawCoverRow[] | undefined)
    rows.push({
      id: w.id as string,
      title: w.title as string,
      coverUrls,
      publicationStatusId: w.publication_status_id != null ? Number(w.publication_status_id) : null,
      personalStatusId,
      synopsisQuality: (w.synopsis_quality as string | null) ?? null,
      expectedScore: calc?.expected_score != null ? Number(calc.expected_score) : null,
      alignmentScore,
      alignmentStale,
      alignmentAt: calc?.alignment_at ?? null,
    })
  }
  return rows
}

export interface UntrackedWork extends HiatusFields {
  id: string
  title: string
  coverUrls: string[]
  publicationStatusId: number | null
  personalStatusId: number | null
  synopsisQuality: string | null
  expectedScore: number | null
}

/**
 * Obras com personal_status = "Untracked" (id 10 — sem status de leitura ativo),
 * pra a aba /my-ai-scores?tab=untracked, onde se atribui um status em lote.
 * Filtra por publicação + Interesse na sinopse em SQL (o filtro de Leitura não se
 * aplica: todas são Untracked). Espelha `getAlignmentQueueWorks`.
 */
export async function getUntrackedWorks(opts: {
  pubStatusIds?: number[]
  synopsisQualities?: string[]
  /** Conta JÁ RESOLVIDA por quem chama de dentro de `unstable_cache`, onde a sessão não pode ser lida. Sem ela, a sessão. */
  userId?: string
}): Promise<UntrackedWork[]> {
  const supabase = createAdminClient()
  // "Untracked" (10) é per-usuário — `works_owner.personal_status_id` é sempre o
  // do DONO. Sem linha em `user_work_state` o default é "Want to Read" (id 8,
  // não 10), então não dá pra recortar isso no SQL: uma obra sem linha NUNCA é
  // Untracked por omissão, só quando existe uma linha explícita com status 10.
  // Busca o catálogo (já filtrado por pubStatusIds/synopsisQualities) e filtra
  // Untracked em memória, igual às filas irmãs.
  // expected_score também é per-usuário (Fatia 2b) — `calculated_scores` não tem
  // `user_id`; sem o overlay a Nota Prevista exibida seria sempre a do dono, como
  // as 3 filas irmãs já corrigiram.
  const [personalReader, scoresReader] = await Promise.all([
    opts.userId ? getPersonalStateReaderFor(opts.userId) : getPersonalStateReader(),
    leitorDeNotas(opts.userId),
  ])
  const build = () => {
    let query = supabase
      .from("works_owner")
      .select(
        `id, title, publication_status_id, synopsis_quality, ${HIATUS_SELECT_COLUMNS}, work_covers(url, is_primary, position), calculated_scores(expected_score)`,
      )
      .eq("is_archived", false)
    if (opts.pubStatusIds && opts.pubStatusIds.length > 0) {
      query = query.in("publication_status_id", opts.pubStatusIds)
    }
    if (opts.synopsisQualities && opts.synopsisQualities.length > 0) {
      query = query.in("synopsis_quality", opts.synopsisQualities)
    }
    return query
  }
  // 🔴 Paginada: `.limit(5000)` devolvia 1000 de 1.085 (24/11/2026), e obra Untracked fora do
  // recorte não aparecia na aba.
  const data = await fetchAllRows<Record<string, unknown>>(build, {
    orderBy: ["id"],
    label: "Falha listando obras Untracked",
  })

  const rows: UntrackedWork[] = []
  for (const row of data) {
    const w = row as Record<string, unknown>
    const personalStatusId = personalReader.get(w.id as string).personalStatusId
    if (personalStatusId !== 10) continue
    const calc = scoresReader.overlay(
      w.id as string,
      (w.calculated_scores as { expected_score?: number | null } | null) ?? null,
    )
    const coverUrls = orderedCoverUrls(w.work_covers as RawCoverRow[] | undefined)
    rows.push({
      id: w.id as string,
      title: w.title as string,
      coverUrls,
      publicationStatusId: w.publication_status_id != null ? Number(w.publication_status_id) : null,
      personalStatusId,
      synopsisQuality: (w.synopsis_quality as string | null) ?? null,
      expectedScore: calc?.expected_score != null ? Number(calc.expected_score) : null,
      ...hiatusFieldsFromRow(w as Parameters<typeof hiatusFieldsFromRow>[0]),
    })
  }
  rows.sort((a, b) => String(a.title ?? "").localeCompare(String(b.title ?? "")))
  return rows
}

/**
 * Hidrata as obras com Veredito IA desatualizado como `FavoriteCandidate` pra o
 * re-rank em lote. Mesmo shape que `getRankingCandidates`, mas o pool vem da
 * fila de stale em vez dos top-N do ranking.
 */
export async function getStaleAlignmentCandidates(limit = 200): Promise<FavoriteCandidate[]> {
  const stale = await getStaleAlignmentWorks(limit)
  const ids = stale.map((w) => w.id)
  if (ids.length === 0) return []

  const supabase = createAdminClient()
  const userId = await getCurrentUserId(supabase)
  const { data, error } = await supabase
    .from("works")
    .select(CANDIDATE_WORK_SELECT)
    .eq("user_work_state.user_id", userId)
    .in("id", ids)
    .eq("is_archived", false)
  if (error) throw new Error(`Falha hidratando candidatos stale: ${error.message}`)

  const [digestById, levelsById] = await Promise.all([
    fetchReviewDigestsBatch(ids),
    candidateLevelsFor(supabase, userId, (data ?? []) as unknown as Record<string, unknown>[]),
  ])
  const byId = new Map<string, FavoriteCandidate>()
  for (const row of data ?? []) {
    const id = (row as { id: string }).id
    byId.set(id, mapRowToCandidate(row, levelsById, digestById.get(id) ?? null))
  }
  // Preserva a ordem da fila (re-rank mais antigo primeiro).
  return ids.map((id) => byId.get(id)).filter((c): c is FavoriteCandidate => Boolean(c))
}

/**
 * IDs marcados como "lidos" na fila `veredito` (silenciados sem resolver, via
 * "Marcar como lido" em /curation/works). Escopo só nesta fila — mais barato que
 * `getReadAckSets` (que lê todas). Tolera a tabela ausente (migration 125 não
 * aplicada): nada lido. Inline aqui de propósito — importar de `ai-eval-read.ts`
 * criaria import circular (ele já importa deste módulo).
 */
async function getVeredictoReadAckIds(): Promise<Set<string>> {
  // Acks são per-usuário (migration 176); sem sessão, nada foi marcado.
  const userId = await getSessionUserId()
  if (!userId) return new Set<string>()

  const supabase = createAdminClient()
  try {
    const rows = await fetchAllRows<{ work_id: string }>(
      () =>
        supabase
          .from("ai_eval_read_acks")
          .select("work_id")
          .eq("user_id", userId)
          .eq("queue", "veredito"),
      { orderBy: ["user_id", "work_id", "queue"], label: "getVeredictoReadAckIds" },
    )
    return new Set(rows.map((r) => r.work_id))
  } catch (err) {
    console.warn(
      "[alignment] getVeredictoReadAckIds falhou (migration 125 aplicada?):",
      err instanceof Error ? err.message : err,
    )
    return new Set()
  }
}

/**
 * Conta (head-count) quantas obras têm Veredito IA desatualizado. Usado pra exibir o
 * link/badge da fila no header do ranking só quando há o que processar.
 */
export async function countStaleAlignmentWorks(): Promise<number> {
  // Mesma definição da fila /my-ai-scores?tab=ia-rk: view works_owner, exclui
  // arquivadas e ai_eval_status="skipped", E subtrai as obras marcadas como lidas
  // na fila `veredito` — como faz o contador da aba (page.tsx: `!ackVer.has(id)`) e
  // o badge da sidebar. Sem isto, marcar um veredito como lido sumia do badge lateral
  // mas continuava contando aqui (divergência "N desatualizados" × badge). `countOnly`
  // pula o join de capas/título (só ids) pra manter a contagem barata.
  try {
    const [rows, ackVer] = await Promise.all([
      getAlignmentQueueWorks({ states: ["stale"], countOnly: true }),
      getVeredictoReadAckIds(),
    ])
    return rows.filter((w) => !ackVer.has(w.id)).length
  } catch (error) {
    console.warn(
      "[alignment] countStaleAlignmentWorks falhou:",
      error instanceof Error ? error.message : String(error),
    )
    return 0
  }
}

export interface SynopsisQueueWork {
  id: string
  title: string
  /** Todas as capas (primária primeiro) — pro fallback quando uma falha. */
  coverUrls: string[]
  publicationStatusId: number | null
  personalStatusId: number | null
  /** Valor MANUAL (works.synopsis_quality). */
  manualSynopsisQuality: string | null
  /** Proveniência do ♥: human_manual | prediction_applied | null (não há ♥). */
  synopsisQualitySource: string | null
  expectedScore: number | null
  /** Data da última leitura de QUEM OLHA (user_work_state, via getPersonalStateReader) — pra ordenação. */
  lastReadAt: string | null
  /** Previsão IA ATIVA (versão atual se houver, senão a mais recente). */
  predictedQuality: string | null
  predictedPromptVersion: string | null
  /** Data (ISO) da última previsão ATIVA — pra exibir "previsto em…". */
  predictedAt: string | null
  predictionStale: boolean
  predictedConfidence: number | null
  justification: string | null
  /** Previsão de uma versão de prompt ANTERIOR (pra comparar v1 × v2 no card). */
  previousPredictedQuality: string | null
  previousPromptVersion: string | null
  /** #tags e #reviews úteis (hidratados na aba ativa) — pro badge e o filtro de "dados suficientes". */
  tagCount?: number
  reviewCount?: number
  /** Chip 🔞 (works.is_adult) e badge "Real" (works_owner.user_score) — anexados na page. */
  isAdult?: boolean
  /** Obra `mixed` (versão normal + R18) — decide o selo junto com `isAdult` (`workContentBadge`). */
  isMixed?: boolean
  userScore?: number | null
  /** Prontidão do gerador de Interesse (motor de orquestração → UI). Anexada só
   *  na fila EXIBIDA (não no countOnly). null quando o cálculo falhou. */
  readiness?: UiReadiness | null
}

/**
 * Fila da aba /my-ai-scores?tab=sinopse: obras com `canonical_synopsis` que
 * precisam de estimativa de Interesse Sinopse. Três estados (espelha a fila de
 * Veredito IA):
 *   - "stale": já têm previsão mas marcada desatualizada (perfil/sinopse mudou)
 *   - "unpredicted": ainda não têm previsão
 *   - "predicted": têm previsão fresca — pra comparar manual × IA em massa
 * Filtra por status em SQL; estado em JS. Sort é no client.
 */
interface SynopsisPredRow {
  /** PK da previsão — usado pra hidratar `justification` sob demanda (só das exibidas). */
  id?: string
  predicted_quality?: string | null
  stale?: boolean | null
  confidence?: number | null
  justification?: string | null
  prompt_version?: string | null
  predicted_at?: string | null
}

// `updated_at` entra para a fila paginada ordenar EM MEMÓRIA (ver `byUpdatedAtDesc`).
const SYNOPSIS_QUEUE_SELECT =
  "id, title, publication_status_id, synopsis_quality, synopsis_quality_source, updated_at, work_covers(url, is_primary, position), calculated_scores(expected_score)"

/**
 * Ordem funcional das filas de Interesse: mais recente primeiro, `id` desempatando.
 *
 * 🔴 Aplicada DEPOIS de carregar tudo, nunca como ordem da paginação: `updated_at` muda
 * enquanto as páginas são lidas (qualquer escrita na obra o reescreve), então paginar por
 * ele deixaria uma obra pular de página e sair duplicada ou sumir. A paginação vai por
 * `id`, que não muda.
 */
function byUpdatedAtDesc(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const ua = String(a.updated_at ?? "")
  const ub = String(b.updated_at ?? "")
  if (ua !== ub) return ua < ub ? 1 : -1
  return String(a.id) < String(b.id) ? 1 : String(a.id) > String(b.id) ? -1 : 0
}

// Probe defensivo da coluna `synopsis_interest_skipped` (migration 121). Enquanto a
// migration não for aplicada, a fila simplesmente não filtra pulados (não quebra).
let synopsisSkippedColumn: boolean | null = null
async function hasSynopsisInterestSkippedColumn(sb: ReturnType<typeof createAdminClient>): Promise<boolean> {
  if (synopsisSkippedColumn != null) return synopsisSkippedColumn
  const { error } = await sb.from("works_owner").select("synopsis_interest_skipped").limit(1)
  synopsisSkippedColumn = !error
  if (error) console.warn("[synopsis-queue] coluna synopsis_interest_skipped ausente — 'Pular' inativo. Aplique a migration 121.")
  return synopsisSkippedColumn
}

/** Todas as URLs de capa de uma obra, primária primeiro depois por posição, sem duplicatas. */
function orderedCoverUrls(covers: RawCoverRow[] | undefined): string[] {
  const list = (covers ?? [])
    .filter((c): c is RawCoverRow & { url: string } => Boolean(c?.url))
    .slice()
    .sort((a, b) => {
      const ap = a.is_primary ? 0 : 1
      const bp = b.is_primary ? 0 : 1
      if (ap !== bp) return ap - bp
      return (a.position ?? 9999) - (b.position ?? 9999)
    })
    .map((c) => c.url)
  return [...new Set(list)]
}

/**
 * Todas as previsões de sinopse de quem está olhando — memoizada POR REQUISIÇÃO.
 *
 * 🔴 Por que existe. Medido em 2026-09-08 numa sessão autenticada de 4 rotas: esta leitura
 * varreu a tabela inteira 5 VEZES (3 páginas por varredura, 2.386 linhas cada) porque os
 * badges do chrome chamam `getSynopsisQueueWorks({countOnly:true})` em TODA navegação — e a
 * varredura acontece ANTES de qualquer short-circuit de `countOnly`. Só o bloco de previsões
 * respondeu por 2.234 KB de uma sessão de 7.310 KB (30,6%).
 *
 * ⚠️ `cache()` e não um filtro mais estreito, de propósito: a contagem depende do estado
 * derivado das previsões (`unpredicted`/`stale`), então os dados SÃO necessários. O que não
 * era necessário é relê-los. Memoização não muda linha nenhuma — a paridade é por
 * construção, não por conferência.
 *
 * ⚠️ Escopo por requisição: duas pessoas nunca compartilham o resultado, e a próxima
 * requisição relê. `getInterestReader` já é `cache()`, então o `.in(taste_profile_id)` é
 * estável dentro do request.
 */
const lerPrevisoesDoPerfil = cache(async (userId?: string): Promise<Array<{ work_id: string } & SynopsisPredRow>> => {
  // `userId` = conta explícita de quem chama de dentro de `unstable_cache`; a memória segue por requisição, por conta.
  const supabase = createAdminClient()
  const interest = await leitorDeInteresse(userId)
  return fetchAllRowsParallel<{ work_id: string } & SynopsisPredRow>(
    () =>
      interest.scope(
        supabase.from("synopsis_quality_predictions").select("work_id", { count: "exact", head: true }),
      ),
    () =>
      interest
        .scope(
          supabase
            .from("synopsis_quality_predictions")
            .select("id, work_id, predicted_quality, stale, confidence, prompt_version, predicted_at"),
        ),
    { orderBy: ["id"], label: "Falha lendo previsões de sinopse" },
  )
})

export async function getSynopsisQueueWorks(opts: {
  states?: Array<"stale" | "unpredicted" | "predicted">
  pubStatusIds?: number[]
  personalStatusIds?: number[]
  synopsisQualities?: string[]
  /** Filtra pela VERSÃO de prompt da previsão ATIVA (ex.: ["v3"]). Pós-filtro. */
  predictionVersions?: string[]
  /** Filtra pelo VALOR previsto pela IA (♥–♥♥♥♥). Pós-filtro. */
  predictionQualities?: string[]
  /** Filtra pelo DELTA previsto − atual (valores exatos "-3".."3"). Só compara com ♥ que
   *  não veio da própria previsão (exclui prediction_applied). Pós-filtro. */
  predictionDeltas?: string[]
  /**
   * Triagem manual: ignora o estado de previsão e lista só obras SEM Interesse
   * manual (synopsis_quality IS NULL). Sobrepõe `states`/`synopsisQualities`.
   */
  missingManual?: boolean
  limit?: number
  /** Fan-out de contadores: só precisa de `.length`, então pula a hidratação de
   *  `justification` (evita transferir o texto que o contador nunca lê). */
  countOnly?: boolean
  /** Conta JÁ RESOLVIDA por quem chama de dentro de `unstable_cache`, onde a sessão não pode ser lida. Sem ela, a sessão. */
  userId?: string
}): Promise<SynopsisQueueWork[]> {
  const states: Array<"stale" | "unpredicted" | "predicted"> =
    opts.states ?? ["unpredicted"]
  const wantStale = states.includes("stale")
  const wantUnpredicted = states.includes("unpredicted")
  const wantPredicted = states.includes("predicted")
  if (!wantStale && !wantUnpredicted && !wantPredicted) return []
  const supabase = createAdminClient()
  // Exclui obras "puladas" (migration 121) — só se a coluna existir (probe).
  // personalReader: `works_owner.personal_status_id` é sempre o do DONO —
  // status pessoal vem per-usuário daqui e filtra em memória (mesma razão de
  // getAlignmentQueueWorks/getUntrackedWorks).
  const [excludeSkipped, personalReader] = await Promise.all([
    hasSynopsisInterestSkippedColumn(supabase),
    leitorPessoalDaFila(opts),
  ])

  // Carrega TODAS as previsões — fonte da verdade do estado de cada obra. A tabela
  // já passou de 1000 linhas, então pagina (sem isso o PostgREST corta em 1000 e
  // obras previstas reapareceriam como "não previsto").
  // `justification` (texto longo ≈ 72% do payload) fica FORA deste lote — é
  // hidratada sob demanda só pras obras exibidas (`hydrateJustifications`), cortando
  // ~1,2MB de egress por load. O `id` entra pra permitir esse fetch direcionado.
  // `interest` segue necessário aqui: o `hydrateJustifications` reaplica o escopo por
  // defesa em profundidade (justification descreve o GOSTO de alguém).
  const interest = await leitorDeInteresse(opts.userId)
  const predRows = await lerPrevisoesDoPerfil(opts.userId)
  // Pode haver VÁRIAS previsões por obra (uma por versão de prompt). Agrupa e
  // escolhe a "ativa" (versão atual, senão a de maior versão) pra exibição.
  const verNum = (v: string | null | undefined) => {
    const m = (v ?? "").match(/(\d+)/)
    return m ? parseInt(m[1], 10) : -1
  }
  const rowsByWork = new Map<string, Array<{ work_id: string } & SynopsisPredRow>>()
  for (const p of predRows ?? []) {
    const row = p as { work_id: string } & SynopsisPredRow
    const list = rowsByWork.get(row.work_id)
    if (list) list.push(row)
    else rowsByWork.set(row.work_id, [row])
  }
  const predByWork = new Map<string, SynopsisPredRow>()
  const prevByWork = new Map<string, SynopsisPredRow>()
  const outdatedWorks = new Set<string>()
  const activeVersion = resolveInterestPromptVersion()
  for (const [workId, rows] of rowsByWork) {
    const current = rows.find((r) => (r.prompt_version ?? null) === activeVersion)
    const sorted = rows.slice().sort((a, b) => verNum(b.prompt_version) - verNum(a.prompt_version))
    const active = current ?? sorted[0]
    predByWork.set(workId, active)
    // Previsão de versão anterior (maior versão != ativa) — pra mostrar v1 × v2.
    const previous = sorted.find((r) => r !== active)
    if (previous) prevByWork.set(workId, previous)
    // "Desatualizada" = sem previsão da versão atual, OU a da versão atual ficou
    // stale (perfil/sinopse mudou). Volta pra fila pra re-previsão em lote.
    if (!current || Boolean(current.stale)) outdatedWorks.add(workId)
  }

  const pubIds = opts.pubStatusIds ?? []
  const personalIds = opts.personalStatusIds ?? []
  // Status pessoal não dá pra filtrar no SQL (works_owner é sempre o do DONO) —
  // resolve pelo reader e aplica sobre as linhas já buscadas.
  const matchesPersonalStatus = (workId: string): boolean => {
    if (personalIds.length === 0) return true
    const id = personalReader.get(workId).personalStatusId
    return id != null && personalIds.includes(id)
  }
  // "none" é sentinela de UI — nunca casa num valor real, então sai antes de qualquer
  // `.in("synopsis_quality", …)`: "Não avaliada" (synopsis_quality IS NULL) resolve via
  // missingManual. "unknown" (proveniência legada) acabou na migration 179; continua
  // sendo filtrado fora aqui para que um filtro salvo antigo não vire um `.in()` com
  // um valor que não existe.
  const synQ = (opts.synopsisQualities ?? []).filter((q) => q !== "none" && q !== "unknown")

  const mapWork = (w: Record<string, unknown>): SynopsisQueueWork => {
    const calc = (w.calculated_scores as { expected_score?: number | null } | null) ?? null
    const pred = predByWork.get(w.id as string) ?? null
    const prev = prevByWork.get(w.id as string) ?? null
    const coverUrls = orderedCoverUrls(w.work_covers as RawCoverRow[] | undefined)
    // `personal` cobre status E última leitura — as duas são per-usuário e
    // `works_owner` só devolveria as do DONO (mesma razão do personal_status_id).
    const personal = personalReader.get(w.id as string)
    return {
      id: w.id as string,
      title: w.title as string,
      coverUrls,
      publicationStatusId: w.publication_status_id != null ? Number(w.publication_status_id) : null,
      personalStatusId: personal.personalStatusId,
      manualSynopsisQuality: (w.synopsis_quality as string | null) ?? null,
      synopsisQualitySource: (w.synopsis_quality_source as string | null) ?? null,
      expectedScore: calc?.expected_score != null ? Number(calc.expected_score) : null,
      lastReadAt: personal.lastReadAt,
      predictedQuality: (pred?.predicted_quality as string | null) ?? null,
      predictedPromptVersion: (pred?.prompt_version as string | null) ?? null,
      predictedAt: (pred?.predicted_at as string | null) ?? null,
      predictionStale: outdatedWorks.has(w.id as string),
      predictedConfidence: pred?.confidence != null ? Number(pred.confidence) : null,
      justification: (pred?.justification as string | null) ?? null,
      previousPredictedQuality: (prev?.predicted_quality as string | null) ?? null,
      previousPromptVersion: (prev?.prompt_version as string | null) ?? null,
    }
  }

  // Pós-filtros por previsão (versão e/ou valor da IA). Aplicados ao resultado de
  // qualquer caminho (a previsão ativa já vem em predByWork). Excluem obras sem
  // previsão quando algum desses filtros está ativo.
  const predVersions = opts.predictionVersions ?? []
  const predQualities = opts.predictionQualities ?? []
  const predDeltas = opts.predictionDeltas ?? []
  // Nível ordinal do Interesse (♥=1…♥♥♥♥=4; 0 desconhecido) — pro delta.
  const levelOf = (q: string | null): number => {
    if (!q) return 0
    const i = (SYNOPSIS_QUALITIES as readonly string[]).indexOf(q)
    return i >= 0 ? i + 1 : 0
  }
  const postFilter = (works: SynopsisQueueWork[]): SynopsisQueueWork[] => {
    let result = works
    if (predVersions.length > 0)
      result = result.filter((w) => w.predictedPromptVersion != null && predVersions.includes(w.predictedPromptVersion))
    if (predQualities.length > 0)
      result = result.filter((w) => w.predictedQuality != null && predQualities.includes(w.predictedQuality))
    if (predDeltas.length > 0) {
      const wantedDeltas = new Set(predDeltas.map((s) => Number(s)))
      result = result.filter((w) => {
        // Delta só faz sentido comparando a previsão com um ♥ que NÃO veio dela — senão
        // o delta é zero por construção. (Antes da migration 179 esta condição também
        // listava 'legacy_unknown', que era o mesmo caso: ♥ de origem não-IA.)
        if (w.predictedQuality == null || w.manualSynopsisQuality == null) return false
        if (w.synopsisQualitySource === "prediction_applied") return false
        return wantedDeltas.has(levelOf(w.predictedQuality) - levelOf(w.manualSynopsisQuality))
      })
    }
    return result
  }

  // Anexa a prontidão do gerador de Interesse (motor → UI) só na fila EXIBIDA
  // (pulada no countOnly, que só usa `.length`). Não-fatal: sem readiness a fila
  // ainda funciona (só sem selo/gate). 1 batch de queries só-id (sem texto).
  const withReadiness = async (list: SynopsisQueueWork[]): Promise<SynopsisQueueWork[]> => {
    if (opts.countOnly || list.length === 0) return list
    try {
      const snaps = await loadWorkReadinessSnapshots(list.map((w) => w.id), { supabase })
      for (const w of list) {
        const snap = snaps.get(w.id)
        if (snap) {
          w.readiness = toUiReadiness(
            "predict_interest_potential",
            buildPlan("predict_interest_potential", snap),
            snap,
          )
        }
      }
    } catch (err) {
      console.warn("[getSynopsisQueueWorks] readiness falhou:", err instanceof Error ? err.message : err)
    }
    return list
  }

  // Hidrata `justification` (deixada fora do lote de previsões) SÓ das obras
  // exibidas que têm previsão ativa — 1 fetch direcionado pelo `id` da linha ativa.
  // Assim o texto (≈72% do payload) só trafega pras que aparecem; na aba padrão
  // ("não previsto") o rowIds fica vazio → zero fetch. Pulado no `countOnly` (o
  // contador só usa `.length`, nunca lê justification). Mutação in-place em
  // predByWork → mapWork abaixo já enxerga o texto.
  const hydrateJustifications = async (workIds: string[]): Promise<void> => {
    if (opts.countOnly) return
    const rowIds: string[] = []
    for (const wid of workIds) {
      const active = predByWork.get(wid)
      if (active?.id) rowIds.push(active.id)
    }
    if (rowIds.length === 0) return
    const byId = new Map<string, string | null>()
    // Chunk de 100 ids (URL do PostgREST ~16KB; 100 uuids ≈ 3.7KB).
    for (let i = 0; i < rowIds.length; i += 100) {
      const c = rowIds.slice(i, i + 100)
      // Redundante (os ids vieram do lote já escopado) e mantido: `justification` é o
      // texto que descreve o GOSTO de alguém — é a última coisa que pode escapar por um
      // caminho que confie em quem chamou.
      const { data, error } = await interest.scope(
        supabase.from("synopsis_quality_predictions").select("id, justification").in("id", c),
      )
      if (error) throw new Error(`Falha hidratando justificativas: ${error.message}`)
      for (const r of (data ?? []) as Array<{ id: string; justification: string | null }>) {
        byId.set(r.id, r.justification ?? null)
      }
    }
    for (const wid of workIds) {
      const active = predByWork.get(wid)
      if (active?.id && byId.has(active.id)) active.justification = byId.get(active.id) ?? null
    }
  }

  // Contagem lê só o `id`: o badge da barra roda isto em TODA página, e a projeção completa
  // (título + capas + nota) custava 233 KB por carga (medido em 2026-10-04) para virar um
  // `.length`. ⚠️ Exceção: o filtro de DELTA compara o ♥ da LINHA (`synopsis_quality` +
  // `synopsis_quality_source`) com a previsão — com ele ativo, a projeção fica a completa.
  // String não-literal (`: string`) pelo mesmo motivo de `getAlignmentQueueWorks`.
  const selectCols: string = opts.countOnly && predDeltas.length === 0 ? "id" : SYNOPSIS_QUEUE_SELECT

  // Triagem manual: lista obras com sinopse canônica e SEM Interesse manual
  // (synopsis_quality IS NULL), independente do estado de previsão. As previsões
  // carregadas acima ainda alimentam a exibição (sugestão IA no card).
  if (opts.missingManual) {
    const baseQ = () => {
      let q = supabase
        .from("works_owner")
        .select(selectCols)
        .eq("is_archived", false)
        .not("canonical_synopsis", "is", null)
        .is("synopsis_quality", null)
      if (pubIds.length > 0) q = q.in("publication_status_id", pubIds)
      if (excludeSkipped) q = q.eq("synopsis_interest_skipped", false)
      return q
    }
    // Sem limite explícito → pagina (a contagem da aba não pode parar em 1000).
    let data: Record<string, unknown>[]
    if (opts.limit != null) {
      const res = await baseQ().order("updated_at", { ascending: false }).limit(opts.limit)
      if (res.error) throw new Error(`Falha listando obras sem Interesse manual: ${res.error.message}`)
      data = (res.data ?? []) as unknown as Record<string, unknown>[]
    } else {
      data = (
        await fetchAllRows<Record<string, unknown>>(baseQ, {
          orderBy: ["id"],
          label: "Falha listando obras sem Interesse manual",
        })
      ).sort(byUpdatedAtDesc)
    }
    data = data.filter((w) => matchesPersonalStatus(w.id as string))
    await hydrateJustifications(data.map((w) => w.id as string))
    return withReadiness(postFilter(data.map((w) => mapWork(w))))
  }

  // Scan ÚNICO das obras-com-canônica (filtros em SQL) + classificação por estado
  // em JS (usando predByWork/outdatedWorks). Substitui a hidratação por-ID em
  // chunks de 100 + o scan separado de não-previstas → bem menos round-trips no
  // DB remoto (era ~chunks(414/100)+scan; agora 1 scan paginado).
  const baseQ = () => {
    let q = supabase
      .from("works_owner")
      .select(selectCols)
      .eq("is_archived", false)
      .not("canonical_synopsis", "is", null)
    if (pubIds.length > 0) q = q.in("publication_status_id", pubIds)
    if (synQ.length > 0) q = q.in("synopsis_quality", synQ)
    if (excludeSkipped) q = q.eq("synopsis_interest_skipped", false)
    return q
  }
  let rows: Record<string, unknown>[]
  if (opts.limit != null) {
    const res = await baseQ().order("updated_at", { ascending: false }).limit(opts.limit)
    if (res.error) throw new Error(`Falha listando fila de Interesse: ${res.error.message}`)
    rows = (res.data ?? []) as unknown as Record<string, unknown>[]
  } else {
    rows = (
      await fetchAllRows<Record<string, unknown>>(baseQ, { orderBy: ["id"], label: "Falha listando fila de Interesse" })
    ).sort(byUpdatedAtDesc)
  }

  const displayed: Record<string, unknown>[] = []
  for (const row of rows) {
    const id = row.id as string
    if (!matchesPersonalStatus(id)) continue
    const hasPred = predByWork.has(id)
    // Estado: sem previsão → unpredicted; previsão desatualizada → stale; senão → predicted.
    const state = !hasPred ? "unpredicted" : outdatedWorks.has(id) ? "stale" : "predicted"
    if (state === "stale" && !wantStale) continue
    if (state === "unpredicted" && !wantUnpredicted) continue
    if (state === "predicted" && !wantPredicted) continue
    displayed.push(row)
  }
  await hydrateJustifications(displayed.map((r) => r.id as string))
  return withReadiness(postFilter(displayed.map((row) => mapWork(row))))
}

/** Versões de prompt distintas presentes em synopsis_quality_predictions (mais nova primeiro). */
export async function getSynopsisPredictionVersions(): Promise<string[]> {
  const supabase = createAdminClient()
  const interest = await getInterestReader()
  const rows = await fetchAllRows<{ prompt_version: string | null }>(
    () =>
      interest.scope(supabase.from("synopsis_quality_predictions").select("prompt_version")),
    { orderBy: ["id"], label: "Falha lendo versões de previsão" },
  )
  const versions = new Set<string>()
  for (const r of rows ?? []) if (r.prompt_version) versions.add(r.prompt_version)
  const verNum = (v: string) => {
    const m = v.match(/(\d+)/)
    return m ? parseInt(m[1], 10) : -1
  }
  return [...versions].sort((a, b) => verNum(b) - verNum(a))
}

/**
 * Hidrata obras específicas (por ID) como `FavoriteCandidate`, preservando a
 * ordem dos IDs e filtrando arquivadas. Usado pelos lotes que agem exatamente
 * sobre as obras visíveis na fila (na ordem que o usuário vê): Interesse Sinopse
 * e re-rank de Veredito IA.
 */
export async function getCandidatesByIds(ids: string[]): Promise<FavoriteCandidate[]> {
  if (ids.length === 0) return []
  const supabase = createAdminClient()
  const userId = await getCurrentUserId(supabase)
  // Chunk de 100 ids por request: `.in("id", [...])` codifica cada UUID na URL
  // (~37 chars); 100 ≈ 3.7KB, abaixo do limite de proxy/PostgREST (~16KB).
  const rows: unknown[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100)
    const { data, error } = await supabase
      .from("works")
      .select(CANDIDATE_WORK_SELECT)
      .eq("user_work_state.user_id", userId)
      .in("id", chunk)
      .eq("is_archived", false)
    if (error) throw new Error(`Falha hidratando candidatos por ID: ${error.message}`)
    if (data) rows.push(...data)
  }

  const [digestById, levelsById] = await Promise.all([
    fetchReviewDigestsBatch(ids),
    candidateLevelsFor(supabase, userId, rows as Record<string, unknown>[]),
  ])
  const byId = new Map<string, FavoriteCandidate>()
  for (const row of rows) {
    const id = (row as { id: string }).id
    byId.set(id, mapRowToCandidate(row, levelsById, digestById.get(id) ?? null))
  }
  return ids.map((id) => byId.get(id)).filter((c): c is FavoriteCandidate => Boolean(c))
}

/**
 * Runs do USUÁRIO nas últimas 24h. Sem sessão → 0 (anônimo não consome IA; o gate de
 * permissão já o barrou antes de chegar aqui).
 *
 * ⚠️ Antes da migration 141 esta contagem não tinha `.eq("user_id", …)` — a tabela nem
 * tinha a coluna. O teto de 20/dia era GLOBAL: um usuário esgotava a cota de todos.
 */
export async function getRunsToday(): Promise<number> {
  const userId = await getSessionUserId()
  if (!userId) return 0

  const supabase = createAdminClient()
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count, error } = await supabase
    .from("recommendation_runs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since)
  if (error) {
    // FALLBACK-SAFE (migration 141 aplicada à mão): sem a coluna, não dá pra contar por
    // usuário. Devolver 0 mantém o app funcionando — e a trava de custo em US$
    // (`ensureAiBudget`, que lê ai_api_calls) continua valendo, porque ela não depende
    // desta coluna.
    console.error("[recommendations] erro contando runs (a coluna user_id existe? migration 141):", error.message)
    return 0
  }
  return count ?? 0
}

interface RawRunRow {
  id: string
  slug: string
  mode: RecommendationMode
  taste_profile_id: string | null
  user_context: string | null
  n_candidates: number
  n_available: number | null
  source_meta: Record<string, unknown> | null
  candidate_work_ids: string[]
  results: unknown
  mode_summary: string | null
  model_name: string
  prompt_version: string
  input_tokens: number | null
  output_tokens: number | null
  cache_read_tokens: number | null
  cache_creation_tokens: number | null
  created_at: string
}

export interface RecommendationRunSummary {
  id: string
  slug: string
  mode: RecommendationMode
  /** Run salva via "Salvar desempate" (mode=ranking + source_meta.tiebreak). */
  isTiebreak: boolean
  userContext: string | null
  nCandidates: number
  topTitles: string[]
  topAlignment: number | null
  lowAlignment: number | null
  createdAt: string
  tasteProfileId: string | null
}

/**
 * Histórico de recomendações de QUEM ESTÁ OLHANDO. Sem sessão → vazio.
 *
 * 🔴 Até 2026-08-03 esta função não tinha `.eq("user_id", …)` — devolvia as rodadas de
 * TODO MUNDO. Como `/recommendations` está no menu do topo para deslogado, um visitante
 * anônimo abria a página e via o histórico de gosto do dono: títulos recomendados, Veredito
 * IA, datas e nº de candidatos de cada rodada. Medido: sem cookie nenhum, a tela mostrava
 * "Recomendações 20 · Deep Dives 8" — exatamente os números dele no banco.
 *
 * `getSessionUserId()` e NUNCA `getCurrentUserId()`: o segundo cai no singleton (o dono)
 * quando não há sessão, o que reintroduziria o mesmo vazamento com cara de código correto.
 * Ver `readers-sem-sessao.test.ts`.
 */
export async function listRecommendationRuns(limit = 50): Promise<RecommendationRunSummary[]> {
  const userId = await getSessionUserId()
  if (!userId) return []

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from("recommendation_runs")
    .select(
      "id, slug, mode, taste_profile_id, user_context, n_candidates, results, source_meta, created_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit)
  if (error) {
    console.error("[recommendations] erro listando runs:", error)
    return []
  }

  const rows = (data ?? []) as Array<Pick<RawRunRow, "id" | "slug" | "mode" | "taste_profile_id" | "user_context" | "n_candidates" | "results" | "source_meta" | "created_at">>
  const topWorkIds = new Set<string>()
  const perRunTop: Array<{
    runId: string
    ids: string[]
    alignment: number | null
    lowAlignment: number | null
  }> = []
  for (const row of rows) {
    const arr = Array.isArray(row.results)
      ? (row.results as Array<{ work_id?: string; alignment_score?: number }>)
      : []
    const sorted = [...arr]
      .filter((t) => typeof t.alignment_score === "number")
      .sort((a, b) => (b.alignment_score ?? 0) - (a.alignment_score ?? 0))
    // Dedupe defensivo: `results` pode repetir work_id (ranker/persistência).
    const seen = new Set<string>()
    const deduped = sorted.filter((t) => {
      if (!t.work_id || seen.has(t.work_id)) return false
      seen.add(t.work_id)
      return true
    })
    const top = deduped.slice(0, 3)
    for (const t of top) if (t.work_id) topWorkIds.add(t.work_id)
    perRunTop.push({
      runId: row.id,
      ids: top.map((t) => t.work_id ?? "").filter(Boolean),
      alignment: deduped[0]?.alignment_score ?? null,
      lowAlignment: deduped[deduped.length - 1]?.alignment_score ?? null,
    })
  }

  let titleById = new Map<string, string>()
  if (topWorkIds.size > 0) {
    const { data: titles } = await supabase
      .from("works")
      .select("id, title")
      .in("id", [...topWorkIds])
    titleById = new Map((titles ?? []).map((w) => [w.id as string, w.title as string]))
  }

  return rows.map((row) => {
    const meta = perRunTop.find((p) => p.runId === row.id)
    const topTitles = (meta?.ids ?? []).map((id) => titleById.get(id) ?? "(removida)")
    return {
      id: row.id,
      slug: row.slug,
      mode: row.mode,
      isTiebreak: (row.source_meta as { tiebreak?: boolean } | null)?.tiebreak === true,
      userContext: row.user_context,
      nCandidates: row.n_candidates,
      topTitles,
      topAlignment: meta?.alignment ?? null,
      lowAlignment: meta?.lowAlignment ?? null,
      createdAt: row.created_at,
      tasteProfileId: row.taste_profile_id,
    } satisfies RecommendationRunSummary
  })
}

export interface RecommendationRunWithWorks {
  id: string
  slug: string
  mode: RecommendationMode
  userContext: string | null
  modeSummary: string | null
  createdAt: string
  modelName: string
  promptVersion: string
  tasteProfileId: string | null
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheCreationTokens: number | null
  nCandidates: number
  nAvailable: number | null
  sourceMeta: Record<string, unknown> | null
  ranked: Array<{
    work_id: string
    alignment_score: number
    justification: string
    /** Obra mixed na versão normal: a justificativa citava conteúdo da R18 e saiu (fase 2). */
    justificationHiddenForEdition: boolean
    top_match_factors: string[]
    risks: string[]
    confidence: number | null
    work: FavoriteCandidate | null
    coverUrls: string[]
    workMissing: boolean
  }>
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Uma rodada, pelo id ou slug — SÓ se for de quem está olhando. Sem sessão → null.
 *
 * 🔴 Até 2026-08-03 buscava por slug sem checar dono, e `/recommendations` listava os slugs
 * de graça: qualquer visitante abria a rodada de qualquer pessoa. Medido, sem cookie: os 3
 * de 3 títulos recomendados ao dono vinham no HTML. O `.eq("user_id")` está na QUERY (e não
 * numa comparação depois) pra a linha nem sair do banco.
 *
 * A página chama `notFound()` com null — de propósito: "não é sua" e "não existe" devem ser
 * indistinguíveis, senão o 404 vira um oráculo que confirma quais slugs existem.
 */
export async function getRecommendationRun(idOrSlug: string): Promise<RecommendationRunWithWorks | null> {
  const userId = await getSessionUserId()
  if (!userId) return null

  const supabase = createAdminClient()
  const column = UUID_RE.test(idOrSlug) ? "id" : "slug"
  const { data, error } = await supabase
    .from("recommendation_runs")
    .select("*, mode_summary")
    .eq(column, idOrSlug)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) {
    console.error("[recommendations] erro lendo run:", error)
    return null
  }
  if (!data) return null
  const run = data as unknown as RawRunRow & { mode_summary: string | null }

  const rankings = Array.isArray(run.results)
    ? (run.results as Array<{
        work_id?: string
        alignment_score?: number
        justification?: string
        top_match_factors?: string[]
        risks?: string[]
        confidence?: number | null
      }>)
    : []

  const workIds = Array.from(
    new Set(rankings.map((r) => r.work_id).filter((id): id is string => Boolean(id))),
  )

  const worksById = new Map<string, FavoriteCandidate>()
  /** Obras mixed exibidas na versão NORMAL nesta run (fase 2). */
  const normalEditionWorkIds = new Set<string>()
  if (workIds.length > 0) {
    // Reusa o `userId` da sessão resolvido no topo. Aqui havia um segundo
    // `getCurrentUserId(supabase)`: hoje inofensivo (o early-return de anônimo vem antes),
    // mas fazia a proteção depender de OUTRA linha — bastava alguém mover o guard pra o
    // estado de leitura do dono voltar a vazar. Foi o teste de arquitetura que apontou.
    // `edition_state` vem no select compartilhado: a run precisa da edição, e o card, do selo (`isMixed`).
    const { data: worksData } = await supabase
      .from("works")
      .select(CANDIDATE_WORK_SELECT)
      .eq("user_work_state.user_id", userId)
      .in("id", workIds)
    // Exibição da run histórica: a justificativa já está congelada no `results`, e os atributos não
    // aparecem no card — sem leitura de níveis aqui.
    const noLevels = new Map<string, ListLevels | null>()
    // 🔴 Obra `mixed` (fase 2) na edição padrão de quem olha: na NORMAL saem as tags da R18 e as adultas
    // de edição desconhecida (`visibleTagIdsOnNormal` — a mesma régua da página e das listas).
    const rows = (worksData ?? []) as unknown as Array<{ id: string; edition_state?: string | null; work_tags?: Array<{ tag_id?: string | null }> | null }>
    const allMixed = rows.filter((r) => isMixedEditionState(r.edition_state))
    // A edição padrão depende só da conta: abrindo na normal, todas as mixed filtram tags.
    const settings = allMixed.length > 0 ? await getMixedEditionSettings() : null
    const mixedRows =
      settings && defaultMixedEdition({ hideAdult: settings.hideAdult, signedIn: settings.signedIn }) === "normal" ? allMixed : []
    if (mixedRows.length > 0) {
      const visiveis = await visibleTagIdsOnNormal(
        supabase,
        mixedRows.map((r) => ({ id: r.id, tagIds: (r.work_tags ?? []).map((wt) => wt.tag_id ?? "").filter(Boolean) })),
      )
      for (const r of mixedRows) {
        normalEditionWorkIds.add(r.id)
        r.work_tags = (r.work_tags ?? []).filter((wt) => wt.tag_id != null && visiveis.get(r.id)?.has(wt.tag_id))
      }
    }
    for (const row of rows) {
      worksById.set(row.id, mapRowToCandidate(row, noLevels))
    }
  }

  // Defensivo: `results` persistido pode conter o mesmo work_id repetido (o
  // ranker/persistência ocasionalmente duplica). Mantém só a 1ª ocorrência
  // (maior alignment, pós-sort) — senão a UI quebra com keys duplicadas.
  const seenWorkIds = new Set<string>()
  const ranked = rankings
    .filter((r) => typeof r.work_id === "string" && typeof r.alignment_score === "number")
    .sort((a, b) => (b.alignment_score ?? 0) - (a.alignment_score ?? 0))
    .filter((r) => {
      const id = r.work_id as string
      if (seenWorkIds.has(id)) return false
      seenWorkIds.add(id)
      return true
    })
    .map((r) => {
      const work = worksById.get(r.work_id as string) ?? null
      // Na versão NORMAL de uma mixed, o texto do ranker que cita conteúdo sexual explícito (da R18)
      // não é mostrado como se descrevesse a normal — mesma régua do resumo na página da obra.
      const naNormal = normalEditionWorkIds.has(r.work_id as string)
      const justification = r.justification ?? ""
      const justificationHidden = naNormal && mentionsExplicitSexualContent(justification)
      const semExplicito = (xs: string[]) => (naNormal ? xs.filter((x) => !mentionsExplicitSexualContent(x)) : xs)
      return {
        work_id: r.work_id as string,
        alignment_score: Number(r.alignment_score),
        justification: justificationHidden ? "" : justification,
        justificationHiddenForEdition: justificationHidden,
        top_match_factors: semExplicito(Array.isArray(r.top_match_factors) ? r.top_match_factors : []),
        risks: semExplicito(Array.isArray(r.risks) ? r.risks : []),
        confidence: r.confidence != null ? Number(r.confidence) : null,
        work,
        coverUrls: work?.coverUrls ?? [],
        workMissing: work === null,
      }
    })

  return {
    id: run.id,
    slug: run.slug,
    mode: run.mode,
    userContext: run.user_context,
    modeSummary: run.mode_summary,
    createdAt: run.created_at,
    modelName: run.model_name,
    promptVersion: run.prompt_version,
    tasteProfileId: run.taste_profile_id,
    inputTokens: run.input_tokens,
    outputTokens: run.output_tokens,
    cacheReadTokens: run.cache_read_tokens,
    cacheCreationTokens: run.cache_creation_tokens,
    nCandidates: run.n_candidates,
    nAvailable: run.n_available,
    sourceMeta: run.source_meta,
    ranked,
  }
}

export interface AlignedWork {
  id: string
  title: string
  coverUrls: string[]
  /** personal_fit determinístico (0–1) — teto baixo (~0.55) por construção. */
  personalFit: number
  /** Percentil (0–100) dentro da biblioteca; comunica "Top X%" de forma mais honesta. */
  personalFitPercentile: number | null
  /** Status pessoal de QUEM OLHA (nome canônico; "Want to Read" quando não há linha). */
  personalStatus: string
  chaptersRead: number
  totalChapters: number | null
  /** Nota pessoal — a evidência que transforma a linha "Já li" em confirmação. */
  userScore: number | null
  /** Nota Prevista — o análogo da nota pessoal pra quem ainda não leu. */
  expectedScore: number | null
  /**
   * Estado de publicação (`works.publication_status_id`) — o dado que decide se vale
   * COMEÇAR. Medido em 2026-08-13: entre as 60 obras de maior Nota Prevista do catálogo,
   * 12 (20%) estão em hiato ou canceladas; uma fila de "o que leio agora" que não avisa
   * isso manda a pessoa começar o que não tem fim.
   */
  publicationStatusId: number | null
  /**
   * Chance de gostar (0–100) — a Força 1 da Bússola, `chance_score` calibrado.
   *
   * ⚠️ NULL quando `chance_is_stub`, e isso é a correção e não a degradação: com menos de
   * 20 obras avaliadas o valor é a média do treino, um chute com cara de previsão. Mesma
   * regra do `/ranking`.
   */
  chanceScore: number | null
  /** Classificação da obra (`works.is_adult`) — as duas trilhas mostram capa e título. */
  isAdult: boolean
  /** Obra `mixed` (versão normal + R18) — decide o selo junto com `isAdult` (`workContentBadge`). */
  isMixed: boolean
}

/**
 * A evidência de que o alinhamento acerta: nas obras que a pessoa JÁ LEU, o
 * personal_fit alto anda junto com a nota alta? Sem isto, a linha "Já li" é só
 * uma vitrine — o número é o que a torna uma confirmação.
 */
export interface AlignmentConfirmation {
  /** Nº de obras lidas COM nota pessoal (a base do cálculo). */
  ratedRead: number
  /** Nota média das `topN` mais alinhadas entre elas. */
  topAvgScore: number
  /** Nota média de TODAS as lidas com nota — o contraste que dá sentido à de cima. */
  overallAvgScore: number
  topN: number
  /** Quantas das `topN` levaram nota ≥ `HIGH_SCORE`. */
  topHighCount: number
  highScoreThreshold: number
  /** Pearson(personal_fit, user_score) nas lidas com nota. */
  correlation: number
}

export interface AlignedWorkSplit {
  /** Top alinhadas que a pessoa já leu — confirmação do perfil. */
  read: AlignedWork[]
  /** Top alinhadas ainda não lidas — direcionamento do que ler em seguida. */
  unread: AlignedWork[]
  readTotal: number
  unreadTotal: number
  /**
   * Obras com alinhamento que não caem em nenhuma das duas listas (em andamento,
   * pausadas, abandonadas). Exposto porque o silêncio seria pior: sem este número
   * as duas linhas parecem cobrir a biblioteca inteira, e não cobrem.
   */
  otherTotal: number
  confirmation: AlignmentConfirmation | null
}

/** Fração dos capítulos a partir da qual a obra conta como lida, mesmo sem status terminal. */
const READ_CHAPTER_FRACTION = 0.8
/** Nota a partir da qual a obra conta como "gostei" na frase de confirmação. */
const HIGH_SCORE = 8
/** Quantas obras entram na média de cima da confirmação. */
const CONFIRMATION_TOP_N = 20
/** Base mínima pra a confirmação não virar ruído estatístico. */
const CONFIRMATION_MIN_RATED = 10

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length
  if (n < 2) return 0
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / n
  const mx = mean(xs), my = mean(ys)
  let cov = 0, vx = 0, vy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my
    cov += dx * dy; vx += dx * dx; vy += dy * dy
  }
  // Variância zero (todo mundo com a mesma nota) ⇒ correlação indefinida, não 1.
  if (vx === 0 || vy === 0) return 0
  return cov / Math.sqrt(vx * vy)
}

/**
 * Obras mais alinhadas com o TasteProfile atual, SEPARADAS entre já lidas e não lidas.
 *
 * Uma lista só respondia a duas perguntas diferentes ao mesmo tempo e não respondia
 * nenhuma: a #1 do bloco único era uma obra que a pessoa nunca abriu, então ele
 * parecia dizer "o perfil bate com o que você gostou" sem dizer nada disso.
 * Separado, o de cima é confirmação (com a nota dela ao lado) e o de baixo é fila
 * de leitura.
 *
 * Lê o `personal_fit` DETERMINÍSTICO já persistido em `calculated_scores`
 * (computado no último `recalculateAll` — zero LLM, zero recompute aqui). É a
 * mesma métrica de alinhamento que o resto do app usa. Ordena por personal_fit
 * desc em JS (PostgREST não ordena confiável por coluna embedada). Retorna
 * vazio quando não há perfil não-stub — nesse caso o personal_fit fica null
 * pra todas as obras.
 *
 * ⚠️ Os scores passam pelo `getScoresReader()`: `calculated_scores` não tem
 * `user_id`, então a linha crua é a do DONO. Sem o overlay, a Leitora veria o
 * alinhamento do gosto dele apresentado como o dela.
 */
export async function getAlignedWorkSplit(
  /** Quantas obras JÁ LIDAS a trilha de confirmação devolve. */
  readLimit = 5,
  /** Quantas NÃO LIDAS — separado porque a trilha de próximas leituras é paginada. */
  unreadLimit = readLimit,
): Promise<AlignedWorkSplit> {
  const supabase = createAdminClient()
  const [personal, scoresReader] = await Promise.all([
    getPersonalStateReader(),
    getScoresReader(),
  ])

  // ⚠️ Paginado: são 880 obras com personal_fit hoje. Abaixo do teto de 1000, mas um
  // select cru passa a mentir em silêncio no dia em que passarem — e o sintoma seria
  // "sumiu do topo", que ninguém investiga.
  const rows = await fetchAllRows<Record<string, unknown>>(
    () =>
      supabase
        .from("works")
        .select(
          "id, title, is_adult, edition_state, total_chapters, publication_status_id, work_covers(url, is_primary, position), calculated_scores!inner(personal_fit, personal_fit_percentile, expected_score, chance_score, chance_is_stub)",
        )
        .eq("is_archived", false)
        .not("calculated_scores.personal_fit", "is", null),
    { orderBy: [{ column: "id", ascending: true }], label: "getAlignedWorkSplit" },
  )

  const works = rows
    .map((w) => {
      const id = w.id as string
      // ⚠️ `chance_score` e `chance_is_stub` PRECISAM passar por aqui: os dois estão em
      // `PERSONAL_SCORE_FIELDS`, então sem o overlay a Leitora veria a chance de gostar
      // DO DONO apresentada como dela — a mesma classe do vazamento que o reader existe
      // pra fechar.
      const calc = scoresReader.overlay(
        id,
        (w.calculated_scores as {
          personal_fit?: number | null
          personal_fit_percentile?: number | null
          expected_score?: number | null
          chance_score?: number | null
          chance_is_stub?: boolean | null
        } | null) ?? null,
      )
      const state = personal.get(id)
      return {
        id,
        title: w.title as string,
        coverUrls: coverCandidates(
          (w.work_covers as RawCoverRow[] | undefined)?.map((c) => ({
            url: c.url ?? null,
            is_primary: c.is_primary ?? null,
            position: c.position ?? null,
          })),
        ),
        isAdult: Boolean(w.is_adult),
        isMixed: isMixedEditionState(w.edition_state),
        personalFit: calc?.personal_fit != null ? Number(calc.personal_fit) : 0,
        personalFitPercentile:
          calc?.personal_fit_percentile != null ? Number(calc.personal_fit_percentile) : null,
        personalStatus: personalStatusNameOrDefault(state.personalStatusId),
        chaptersRead: state.chaptersRead ?? 0,
        totalChapters: (w.total_chapters as number | null) ?? null,
        userScore: state.userScore ?? null,
        expectedScore: calc?.expected_score != null ? Number(calc.expected_score) : null,
        publicationStatusId: (w.publication_status_id as number | null) ?? null,
        chanceScore:
          calc?.chance_is_stub === true || calc?.chance_score == null
            ? null
            : Number(calc.chance_score),
      } satisfies AlignedWork
    })
    // O overlay zera os campos pessoais de quem não tem linha própria: sem este
    // filtro, quem não tem modelo receberia a biblioteca inteira empatada em 0.
    .filter((w) => w.personalFit > 0)
    .sort((a, b) => b.personalFit - a.personalFit)

  // "Já li" = status que o BANCO marca como leitura concluída, ou passou de 80% dos
  // capítulos (pega o "Lendo 215/227", que na prática já foi lido). Nome de status
  // nunca é escrito à mão aqui — ver o alerta em status-lookups.ts.
  const isRead = (w: AlignedWork) =>
    isFullyReadPersonalStatus(w.personalStatus) ||
    (w.totalChapters != null &&
      w.totalChapters > 0 &&
      w.chaptersRead / w.totalChapters > READ_CHAPTER_FRACTION)
  // "Ainda não li" = Quero ler / Sem status (`isUnread` do banco). As do meio (Lendo
  // abaixo do corte, Travada, Em espera, Agora não, Abandonada) ficam de FORA das duas
  // — não confirmam gosto nem são recomendação de próxima leitura.
  const isUnread = (w: AlignedWork) => !isRead(w) && isUnreadPersonalStatus(w.personalStatus)

  const read = works.filter(isRead)
  const unread = works.filter(isUnread)

  // ⚠️ `ratedRead` (e portanto a CONFIRMAÇÃO) tem que ser lida na ordem de
  // `personal_fit` — `works` acima já está ordenado assim, e `top` é o top-20 POR
  // ALINHAMENTO. Não reordene aqui: as trilhas exibidas são reordenadas por
  // `expected_score` só no return, sobre cópias.
  //
  // Refazer a confirmação por Nota Prevista dá número melhor e ERRADO: medido em
  // 2026-08-09 nas 105 lidas com nota, 18 de 20 e correlação 0,851 contra 17 de 20
  // e 0,769. O ganho é circularidade — `recalculateAll` treina o Ridge nas obras COM
  // `user_score` e prevê para TODAS, inclusive essas, então o `expected_score`
  // persistido delas é in-sample. Seria o modelo "confirmando" o rótulo em que foi
  // ajustado.
  const ratedRead = read.filter((w) => w.userScore != null)
  const top = ratedRead.slice(0, CONFIRMATION_TOP_N)
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  const confirmation: AlignmentConfirmation | null =
    ratedRead.length >= CONFIRMATION_MIN_RATED
      ? {
          ratedRead: ratedRead.length,
          topAvgScore: avg(top.map((w) => w.userScore as number)),
          overallAvgScore: avg(ratedRead.map((w) => w.userScore as number)),
          topN: top.length,
          topHighCount: top.filter((w) => (w.userScore as number) >= HIGH_SCORE).length,
          highScoreThreshold: HIGH_SCORE,
          correlation: pearson(
            ratedRead.map((w) => w.personalFit),
            ratedRead.map((w) => w.userScore as number),
          ),
        }
      : null

  // As TRILHAS ordenam por Nota Prevista: no lado lido isso põe lado a lado o que o
  // modelo previu e o que a pessoa deu (a demonstração de acerto obra a obra); no lado
  // não-lido é a própria pergunta "o que leio agora". Cópias — o array original segue
  // por `personal_fit`, que é do que a confirmação depende.
  const byExpected = (a: AlignedWork, b: AlignedWork) =>
    (b.expectedScore ?? Number.NEGATIVE_INFINITY) - (a.expectedScore ?? Number.NEGATIVE_INFINITY)

  return {
    // 🔴 A trilha usa `ratedRead`, NÃO `read`: o card inteiro é a comparação
    // "previu X, você deu Y", e obra lida SEM nota não tem o Y — renderizaria só a capa,
    // um buraco no meio da prova. O subtítulo sempre disse "que você leu e avaliou"; era
    // o filtro que dizia só "leu". Hoje é 1 obra de 107, então o defeito é latente: basta
    // ela subir no top-6 por Nota Prevista para aparecer.
    read: [...ratedRead].sort(byExpected).slice(0, readLimit),
    unread: [...unread].sort(byExpected).slice(0, unreadLimit),
    readTotal: ratedRead.length,
    unreadTotal: unread.length,
    // ⚠️ Sai de `ratedRead`, e não de `read`, senão a lida-sem-nota some das TRÊS contas
    // e o rodapé deixa de fechar com o total da biblioteca — um sumiço silencioso.
    otherTotal: works.length - ratedRead.length - unread.length,
    confirmation,
  }
}

// ─────────────────────────────────────────────────────────────
// Fatores da Nota Prevista (Ridge) — exibidos no /perfil
// ─────────────────────────────────────────────────────────────

/**
 * Top-N features que mais pesam na Nota Prevista, EXCLUINDO os 9 critérios IA
 * (já mostrados nas barras da Assinatura). Lê os coeficientes do Ridge de
 * `formula_config` (singleton do dono — quando o app for multi-user isto passa
 * a ser por-usuário). Vazio quando não há modelo treinado.
 */
export async function getPredictionDrivers(limit = 7): Promise<PredictionDriver[]> {
  const supabase = createAdminClient()
  const { data } = await supabase
    .from("formula_config")
    .select("expected_ridge_coefficients")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  const ridge = (data?.expected_ridge_coefficients ?? null) as
    | { featureNames?: string[]; coefficients?: number[] }
    | null
  return topNonCriterionDrivers(ridge, limit)
}
