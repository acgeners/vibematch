"use server"

import { levelStep, visibleLevelAttributes } from "@/lib/attributes/levels"
import { levelDegree } from "@/lib/attributes/level-filters"
import { createAdminClient } from "@/lib/supabase/admin"
import { getWorksByIds } from "@/server/queries/works"
import { isMixedEditionState } from "@/lib/editions/mixed-edition"
import type { HiatusFields } from "@/lib/works/hiatus-display"
import { computeDecisionScore } from "@/lib/calculations/decision"
import { sumVotes } from "@/lib/calculations/platform"
import { getVerdictScale } from "@/server/queries/verdict-scale"
import type { VerdictScale } from "@/lib/calculations/decision"
import type { CriterionSlug, WorkWithRelations } from "@/types/domain"
import { MAX_COMPARE_WORKS } from "@/lib/compare-config"
import { TAG_GROUP_IDS, TAG_GROUP_LABELS, type TagGroupSlug } from "@/lib/constants/tag-groups"
import { getAllTags } from "@/server/queries/tags"
import { getViewerDeclaredTagPreferences } from "@/server/queries/tag-preferences"
import { getGroupMembership, type WorkGroupRef } from "@/server/queries/lists"
import { getSynopsisPredictionsByWorkIds } from "@/server/queries/synopsis-quality"
import { loadViewerTasteProfile } from "@/lib/ai-recommendation/taste-profile"
import { buildTagStanceLookup, resolveTagStance } from "@/lib/tags/segment"
import type { TagStanceInfo, TagStanceLookup } from "@/lib/tags/segment"

export interface CompareCriterionEntry {
  /** Modo dos níveis (mig 233): o campo do atributo (`romance`, `conteudo_adulto`…), não o slug da v32. */
  slug: CriterionSlug | string
  /** Ordenados: o nível em degraus iguais (0–10), só para ORDENAR as colunas; nunca é impresso. */
  score: number | null
  /** O nível, como a tela imprime. `null` = obra pendente (ou atributo sem nível). */
  level?: string | null
  /** Posição e total do nível (barra de degraus); null nas categorias. */
  position?: number | null
  total?: number | null
  aiJustification: string | null
}

export interface CompareWork extends HiatusFields {
  id: string
  title: string
  slug: string
  alternativeTitles: string[]
  coverUrls: string[]
  synopsis: string | null
  year: number | null
  synopsisQuality: string | null
  publicationStatusId: number | null
  personalStatusId: number | null
  chaptersRead: number | null
  totalChapters: number | null
  isFavorite: boolean
  /** Classificação da OBRA (o mesmo selo 🔞 da página), não das tags. Vai no cabeçalho da
   *  coluna: é o que muda a decisão antes de qualquer nota, e não é comparável em linha. */
  isAdult: boolean
  /** Obra `mixed` (versão normal + R18) — decide o selo junto com `isAdult` (`workContentBadge`). */
  isMixed: boolean
  expectedScore: number | null
  /** Prioridade (0–10) — âncora na Prevista + IA Rk quando há (ver lib/calculations/decision.ts). */
  decisionScore: number | null
  /** Alinhamento com o perfil: cru (0–1) e percentil na biblioteca (0–100). */
  personalFit: number | null
  personalFitPercentile: number | null
  userScore: number | null
  platformAvg: number | null
  totalVotes: number
  /** Chance de gostar (0–100) — Força 1 da Bússola (chance_score calibrado). NULL quando stub/arquivada. */
  chanceScore: number | null
  /** Percentil da estimativa de arte (0–1). NULL = sem estimativa — nunca "média". */
  artPercentile: number | null
  alignmentScore: number | null
  alignmentJustification: string | null
  alignmentAt: string | null
  /** Confiança 0–1 do veredito — é ela que pondera o peso dele na Prioridade. */
  alignmentConfidence: number | null
  /** `alignment_stale` — o veredito existe mas descreve inputs antigos ⇒ meio peso. */
  alignmentStale: boolean
  /**
   * A régua do Veredito no catálogo, repetida por obra: o consumidor é o painel que EXPLICA a Prioridade, e ele precisa
   * recalcular exatamente o que o servidor calculou. Passar por fora obrigaria
   * cada tela a buscá-la — e uma delas esqueceria.
   */
  verdictScale: VerdictScale | null
  /** Interesse PREVISTO pela IA (♥..♥♥♥♥), para a linha Interesse do comparador. NÃO entra na Nota Prevista. */
  predictedSynopsisQuality: string | null
  genres: string[]
  /** Grupos de favoritos de QUEM COMPARA a que a obra pertence — a recorrência, que aqui é
   *  LINHA e não cabeçalho: ela compara as obras entre si (ver a régua do comparador). */
  groups: WorkGroupRef[]
  /** `stance` = amada/evitada pelo gosto do usuário (perfil ∪ preferências declaradas) + ênfase 2×. */
  tags: Array<{ slug: string; name: string; groupId: string | null; groupName: string | null; subGroupName: string | null; stance: TagStanceInfo | null }>
  criteria: CompareCriterionEntry[]
  /** A obra está com a avaliação dos atributos pendente (sem níveis, sem Prevista, sem Chance). */
  levelsPending: boolean
}

const GROUP_ID_TO_LABEL: Record<string, string> = Object.fromEntries(
  (Object.keys(TAG_GROUP_IDS) as TagGroupSlug[]).map((slug) => [
    TAG_GROUP_IDS[slug],
    TAG_GROUP_LABELS[slug],
  ])
)

import { titleToSlug } from "@/lib/utils"
import { coverCandidates, pickPrimaryCover, pickPrimarySynopsis } from "@/lib/work-derived"

export async function fetchCompareWorks(
  ids: string[],
  /**
   * O `?adult=` da lista de onde o comparador abriu: a edição das obras `mixed` tem de ser a MESMA da
   * lista (`?adult=only` ⇒ R18; `hide` ⇒ normal). Valor desconhecido é ignorado — é endpoint público.
   */
  opts: { adultFilter?: string | null } = {},
): Promise<CompareWork[]> {
  const unique = Array.from(new Set(ids.filter(Boolean))).slice(0, MAX_COMPARE_WORKS)
  if (unique.length === 0) return []
  const adultFilter = opts.adultFilter === "hide" || opts.adultFilter === "only" ? opts.adultFilter : null

  const supabase = createAdminClient()
  const verdictScale = await getVerdictScale()
  const [works, aiJustifications, tagCatalog, declaredPrefs, profileRow, membership, predictions] = await Promise.all([
    getWorksByIds(unique, { adultFilter }),
    supabase
      .from("ai_evaluations")
      .select(`
        work_id,
        created_at,
        ai_evaluation_scores(criterion_slug, justification, accepted_score, suggested_score)
      `)
      .in("work_id", unique)
      // Só a avaliação que vale: a desfeita (migration 231), a que falhou e a em andamento não
      // explicam a nota que a obra tem.
      .eq("status", "completed")
      .order("created_at", { ascending: false }),
    getAllTags(),
    getViewerDeclaredTagPreferences(supabase),
    loadViewerTasteProfile(),
    // Mesma leitura que alimenta a coluna "Grupos" e a ordenação em /favorites — nunca uma
    // contagem própria daqui. Sem sessão volta vazio, e a linha simplesmente não tem o que
    // mostrar.
    getGroupMembership(),
    // Interesse PREVISTO, pra linha Interesse. Escopado por ids
    // (≤ MAX_COMPARE_WORKS obras) — `getAllActiveSynopsisPredictions` puxaria a
    // tabela inteira contra a NUVEM, que é onde o app aponta.
    getSynopsisPredictionsByWorkIds(unique),
  ])
  const subGroupBySlug = new Map<string, string>()
  for (const t of tagCatalog) {
    if (t.subGroupName) subGroupBySlug.set(t.slug, t.subGroupName)
  }
  // Stance (amada/evitada) por tag: preferências declaradas ∪ perfil de gosto.
  const stanceLookup = buildTagStanceLookup(
    declaredPrefs.map((p) => ({ slug: p.slug, stance: p.stance, weight: p.weight })),
    profileRow?.profile.loved_tags ?? [],
    profileRow?.profile.avoided_tags ?? [],
  )

  // For each work, pick the most recent ai_evaluation justifications by criterion.
  const justificationByWork = new Map<string, Map<string, string>>()
  for (const row of (aiJustifications.data ?? []) as Array<{
    work_id: string
    ai_evaluation_scores: Array<{ criterion_slug: string; justification: string | null }> | null
  }>) {
    if (justificationByWork.has(row.work_id)) continue
    const map = new Map<string, string>()
    for (const s of row.ai_evaluation_scores ?? []) {
      if (s.justification) map.set(s.criterion_slug, s.justification)
    }
    justificationByWork.set(row.work_id, map)
  }

  return works.map((work) =>
    mapWorkToCompare(
      work,
      justificationByWork.get(work.id),
      subGroupBySlug,
      stanceLookup,
      membership.byWork[work.id] ?? [],
      predictions.get(work.id)?.predictedQuality ?? null,
      verdictScale,
    ),
  )
}

function mapWorkToCompare(
  work: WorkWithRelations,
  justifications: Map<string, string> | undefined,
  subGroupBySlug: Map<string, string>,
  stanceLookup: TagStanceLookup,
  groups: WorkGroupRef[],
  predictedSynopsisQuality: string | null,
  /** Régua do Veredito (formula_config) — a MESMA que o /ranking usa. */
  verdictScale: VerdictScale | null,
): CompareWork {
  const tags = (work.tags as Array<{ slug?: string; name?: string; tag_group_id?: string | null }> ?? [])
    .filter(Boolean)
    .map((t) => {
      const groupId = (t.tag_group_id ?? null) as string | null
      const slug = (t.slug ?? "") as string
      const name = (t.name ?? "") as string
      return {
        slug,
        name,
        groupId,
        groupName: groupId ? GROUP_ID_TO_LABEL[groupId] ?? null : null,
        subGroupName: subGroupBySlug.get(slug) ?? null,
        stance: resolveTagStance({ slug, name }, stanceLookup),
      }
    })
    .filter((t) => t.name)

  const primaryCover = pickPrimaryCover(work.work_covers)
  const primarySynopsis = pickPrimarySynopsis(work.work_synopses)
  // Prefere a sinopse canônica (consolidada via IA) — mesma exibida na página
  // de detalhe — e cai pra primária só quando ela ainda não foi gerada.
  const canonicalSynopsis =
    (work as { canonical_synopsis?: string | null }).canonical_synopsis?.trim() || null

  return {
    id: work.id,
    title: work.title,
    slug: titleToSlug(work.title),
    alternativeTitles: work.alternative_titles ?? [],
    coverUrls: coverCandidates(work.work_covers),
    synopsis: canonicalSynopsis ?? primarySynopsis,
    year: (work as { year?: number | null }).year ?? null,
    synopsisQuality: (work as { synopsis_quality?: string | null }).synopsis_quality ?? null,
    publicationStatusId: work.publication_status_id ?? null,
    hiatusKind: work.hiatus_kind ?? null,
    hiatusKindConfidence: work.hiatus_kind_confidence ?? null,
    publicationStatusNote: work.publication_status_note ?? null,
    personalStatusId: work.personal_status_id ?? null,
    chaptersRead: work.chapters_read != null ? Number(work.chapters_read) : null,
    totalChapters: work.total_chapters != null ? Number(work.total_chapters) : null,
    isFavorite: Boolean(work.is_favorite),
    // Já vinha do banco (`WORK_WITH_RELATIONS_SELECT` é `select *`) e era descartado aqui —
    // custo de exibir: esta linha. Nenhuma query nova, nenhum egress a mais.
    isAdult: Boolean(work.is_adult),
    isMixed: isMixedEditionState((work as { edition_state?: unknown }).edition_state),
    expectedScore: work.calculated_scores?.expected_score ?? null,
    decisionScore: computeDecisionScore({
      expected: work.calculated_scores?.expected_score ?? null,
      alignment: work.calculated_scores?.alignment_score ?? null,
      confidence:
        (work.calculated_scores?.alignment_payload as { confidence?: number } | null)?.confidence ??
        null,
      stale: Boolean(work.calculated_scores?.alignment_stale),
      verdictScale,
    }),
    personalFit: work.calculated_scores?.personal_fit ?? null,
    personalFitPercentile: work.calculated_scores?.personal_fit_percentile ?? null,
    userScore: (work as { user_score?: number | null }).user_score ?? null,
    platformAvg: work.calculated_scores?.platform_avg ?? null,
    // AO VIVO, pela mesma soma do recálculo (`sumVotes`). `calculated_scores.total_votes` é a
    // foto do último recálculo, e entre um "Atualizar dados" e o recálculo seguinte (janela de
    // 1h ou mais) o comparador mostrava um total e a página da obra outro.
    totalVotes: sumVotes(work.platform_ratings ?? []),
    chanceScore: work.calculated_scores?.chance_score ?? null,
    artPercentile: work.calculated_scores?.art_percentile ?? null,
    alignmentScore: work.calculated_scores?.alignment_score ?? null,
    alignmentJustification: work.calculated_scores?.alignment_justification ?? null,
    alignmentAt: work.calculated_scores?.alignment_at ?? null,
    alignmentStale: Boolean(work.calculated_scores?.alignment_stale),
    verdictScale,
    alignmentConfidence:
      (work.calculated_scores?.alignment_payload as { confidence?: number } | null)?.confidence ??
      null,
    predictedSynopsisQuality,
    genres: work.genres ?? [],
    groups,
    tags,
    // 🔴 Modo dos níveis: os atributos são os da avaliação em vigor (`attribute_levels`, sem os sob lacre);
    // obra pendente fica sem nenhum (nunca a v32).
    criteria: visibleLevelAttributes().map((a) => {
      const v = work.attribute_levels?.[a.campo]
      const step = v ? levelStep(a.campo, v.level) : null
      return {
        slug: a.campo,
        score: v ? levelDegree(v, a.campo) : null,
        level: v?.level ?? null,
        position: step?.position ?? null,
        total: step?.total ?? null,
        aiJustification: null,
      }
    }),
    levelsPending: work.attribute_levels == null,
  }
}
