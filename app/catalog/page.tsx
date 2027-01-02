import Link from "next/link"
import { PendingLevelsNote } from "@/components/ranking/pending-levels-note"
import type { RankingMeta } from "@/server/queries/ranking"
import { parseLevelFilters, parseLevelsStatus } from "@/lib/attributes/level-filters"
import { LEVEL_ATTRIBUTES } from "@/lib/attributes/levels"
import { Plus } from "lucide-react"
import { getRanking, type RankingFilters, type RankingSortBy, type SortLevel } from "@/server/queries/ranking"
import { withPreLevelsExpected } from "@/lib/ranking/pre-levels-expected"
import { getWorksByIds } from "@/server/queries/works"
import { getScoreColorThresholds } from "@/server/queries/score-thresholds"
import { getCriterionColorRanges } from "@/server/queries/criterion-prefs"
import { getAllGenres } from "@/server/queries/genres"
import { getAllTags } from "@/server/queries/tags"
import { getStatusOptions } from "@/server/queries/status-options"
import { isCurrentUserAdmin } from "@/server/queries/current-user"
import { Header } from "@/components/layout/header"
import { TitleFilters } from "@/components/titles/title-filters"
import { WorkTable } from "@/components/titles/work-table"
import { Button } from "@/components/ui/button"
import { CRITERION_SLUGS } from "@/types/domain"
import { parseArtFilter } from "@/lib/art/url"
import { getVerdictScale } from "@/server/queries/verdict-scale"

interface TitlesPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export const metadata = { title: "Catálogo" }

export default async function TitlesPage({ searchParams }: TitlesPageProps) {
  const params = await searchParams

  function str(key: string): string | undefined {
    const v = params[key]
    return Array.isArray(v) ? v[0] : v
  }
  function num(key: string): number | undefined {
    const v = str(key)
    if (!v) return undefined
    const n = parseFloat(v)
    return isNaN(n) ? undefined : n
  }
  function multi(key: string): string[] | undefined {
    const v = str(key)
    if (!v) return undefined
    return v.split(",").map((s) => s.trim()).filter(Boolean)
  }

  const criterionMin: Partial<Record<string, number>> = {}
  const criterionMax: Partial<Record<string, number>> = {}
  for (const slug of CRITERION_SLUGS) {
    const mn = num(`min_${slug}`)
    const mx = num(`max_${slug}`)
    if (mn != null) criterionMin[slug] = mn
    if (mx != null) criterionMax[slug] = mx
  }

  // Whitelist espelha `RankingSortBy` em server/queries/ranking.ts.
  const validSortFields = new Set<string>([
    // Notas (novo pipeline)
    "decision",
    "expected_score", "expected_baseline", "expected_quality_adj", "personal_fit",
    // Sua nota (Real) — a coluna `user_score` da WorkTable ordena por este campo.
    "user_score",
    "alignment_score",
    // Chance de gostar — a coluna `chance_score` da WorkTable ordena por este campo.
    "chance_score",
    // Plataforma
    "platform_avg", "total_votes",
    // Metadata
    "title", "year", "synopsis_q", "synopsis_pred",
    "chapters", "chapters_total", "chapters_read",
    "publication_status", "personal_status", "ai_eval_status",
    "updated_at", "created_at", "last_read_at",
    // Coluna "Atrib." (avaliação dos atributos em níveis)
    "levels_status",
    // Critérios IA (v32: o getRanking ignora — `scores` é vazio no modo dos níveis)
    ...CRITERION_SLUGS.map((s) => `crit_${s}`),
    // Níveis dos atributos ORDENADOS (mig 233)
    ...LEVEL_ATTRIBUTES.filter((a) => a.tipo === "ordenado").map((a) => `lv_${a.campo}`),
  ])
  const rawSort = str("sort") ?? "expected_score:desc"
  const sortLevels: SortLevel[] = rawSort.split(",").map((seg) => {
    const [field, dir] = seg.trim().split(":")
    return {
      field: (validSortFields.has(field) ? field : "expected_score") as RankingSortBy,
      dir: dir === "asc" ? "asc" : "desc",
    }
  })

  const aiStatuses = multi("ai_status")
  const perStatusParam = str("per_status")
  // /catalog default: sem filtro de status pessoal (mostra tudo).
  const personalStatus =
    perStatusParam === "all" || !perStatusParam
      ? undefined
      : perStatusParam.split(",").map((s) => s.trim()).filter(Boolean)

  const pubStatusParam = str("pub_status")
  const publicationStatus =
    pubStatusParam === "all" || !pubStatusParam
      ? undefined
      : pubStatusParam.split(",").map((s) => s.trim()).filter(Boolean)

  // Filtro de conteúdo 18+ por-listagem (?adult=hide|only). Usa works.is_adult —
  // o mesmo selo 🔞 da página da obra, não as tags. Ausente = respeita a
  // preferência global de /preferences.
  const adultParam = str("adult")
  const adultFilter = adultParam === "hide" || adultParam === "only" ? adultParam : undefined

  // Estimativa de arte (?art=forte|sem_fraca). Faixa, nunca pontos — ver lib/art/url.ts.
  const artFilter = parseArtFilter(str("art"))

  const filters: RankingFilters = {
    search: str("search"),
    includeArchived: str("archived") === "1",
    // "Só avaliadas" (?rated=1): obras com nota pessoal.
    onlyRated: str("rated") === "1",
    adultFilter,
    artFilter,
    criterionMin: Object.keys(criterionMin).length ? criterionMin : undefined,
    criterionMax: Object.keys(criterionMax).length ? criterionMax : undefined,
    // Filtros por NÍVEL dos atributos (mig 233); os de pontos da v32 o getRanking ignora.
    levelFilters: parseLevelFilters((k) => str(k)),
    levelsStatus: parseLevelsStatus((k) => str(k)),
    publicationStatus,
    personalStatus,
    aiEvalStatus: aiStatuses,
    genreAll: multi("genres_all"),
    genreAny: multi("genres_any") ?? multi("genres"),
    genreExclude: multi("genres_exclude"),
    tagSlugsAll: multi("tags_all"),
    tagSlugsAny: multi("tags_any") ?? multi("tags"),
    tagSlugsExclude: multi("tags_exclude"),
    synopsisQualities: multi("synopsis_q"),
    minTotalChapters: num("min_chapters"),
    maxTotalChapters: num("max_chapters"),
    minExpectedScore: num("min_expected"),
    maxExpectedScore: num("max_expected"),
    minPersonalFitPct: num("min_fit"),
    maxPersonalFitPct: num("max_fit"),
    minChance: num("min_chance"),
    maxChance: num("max_chance"),
    minAlignment: num("min_align"),
    maxAlignment: num("max_align"),
    minPlatformAvg: num("min_platform_avg"),
    maxPlatformAvg: num("max_platform_avg"),
    minTotalVotes: num("min_votes"),
    maxTotalVotes: num("max_votes"),
    topN: num("top_n"),
    onlyWithFinalScore: str("only_scored") === "1",
    onlyWithoutFinalScore: str("no_score") === "1",
    onlyFavorites: str("fav") === "1",
    includeFinishedDropped: true,
    sortLevels,
  }

  // O que a lista diz das obras com avaliação PENDENTE (alternativa B): ficam no catálogo, no fim de quem
  // ordena pela Prevista, e de fora dos filtros por nível — com o número na tela.
  const rankingMeta: RankingMeta = {}
  const pageSize = 50
  const page = Math.max(1, parseInt(str("page") ?? "1", 10))

  const [
    entries,
    allGenres,
    allTags,
    statusOptions,
    scoreThresholds,
    criterionPrefs,
    isAdmin,
  ] = await Promise.all([
    // Daqui só saem o total, a ordem dos ids e a Nota Prevista que ordenou — a página visível é
    // hidratada por `getWorksByIds` logo abaixo. Ver `RankingOptions`.
    // Obra PENDENTE entra com a Prevista ANTERIOR, como no Ranking (decisão da curadora, 01/01/2027).
    getRanking(filters, { mode: "ordering-only", meta: rankingMeta, preLevelsExpected: true }),
    getAllGenres(),
    getAllTags(),
    getStatusOptions(),
    getScoreColorThresholds(),
    getCriterionColorRanges(),
    isCurrentUserAdmin(),
  ])

  const total = entries.length
  const offset = (page - 1) * pageSize
  const pageEntries = entries.slice(offset, offset + pageSize)
  const pageIds = pageEntries.map((e) => e.workId)
  // A MESMA edição de contexto da ordenação (obra mixed: ?adult=only ⇒ R18, ocultar ⇒ normal).
  // A Prevista ANTERIOR das pendentes sai da entry que ordenou, nunca de uma 2ª leitura.
  const works = withPreLevelsExpected(
    await getWorksByIds(pageIds, { adultFilter: filters.adultFilter ?? null }),
    pageEntries,
  )
  // Régua do Veredito (migration 193) — descreve o catálogo, então vem do servidor.
  const verdictScale = await getVerdictScale()

  return (
    <div className="space-y-4">
      <Header
        className="sm:items-start"
        title="Títulos"
        description={`${total} obra${total !== 1 ? "s" : ""} no catálogo`}
        actions={
          // Stopgap multi-user: criar obra é do dono do catálogo → some pra não-admin.
          isAdmin ? (
            <Button asChild size="sm">
              <Link href="/catalog/new">
                <Plus className="h-4 w-4 mr-1" />
                Nova obra
              </Link>
            </Button>
          ) : undefined
        }
      />

      <TitleFilters
        availableGenres={allGenres}
        availableTags={allTags}
        publicationStatuses={statusOptions.publicationStatuses}
        personalStatuses={statusOptions.personalStatuses}
      />

      <PendingLevelsNote
        meta={rankingMeta}
        ordersByPrediction={sortLevels[0]?.field === "expected_score" || sortLevels[0]?.field === "decision" || sortLevels[0]?.field === "chance_score"}
      />

      <WorkTable
        verdictScale={verdictScale}
        works={works}
        total={total}
        page={page}
        pageSize={pageSize}
        searchQuery={str("search")}
        scoreThresholds={scoreThresholds}
        criterionPrefs={criterionPrefs}
        enableCompare={false}
        // Matriz de atributos: a view existe (WorkHeatmapView) e estava desligada
        // aqui desde o commit inicial, então só aparecia dentro de lista de
        // favoritos — justamente a página com MENOS obras pra comparar.
        enableHeatmap
      />
    </div>
  )
}
