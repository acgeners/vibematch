"use client"

import { useRouter, useSearchParams, usePathname } from "next/navigation"
import { useCallback, useState, useTransition } from "react"
import { ChevronDown, ChevronRight, ChevronUp, Filter, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { QualityHearts } from "@/components/ui/quality-hearts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import {
  PUBLICATION_STATUSES_BY_ID,
  PERSONAL_STATUSES_BY_ID,
  type PublicationStatusInfo,
  type PersonalStatusInfo,
} from "@/lib/constants/criteria"
import { PERSONAL_STATUSES as PERSONAL_STATUS_NAMES, SYNOPSIS_QUALITIES } from "@/types/domain"
import { getPersonalStatusDescription } from "@/lib/constants/personal-status-descriptions"
import { useCollapsedFilters } from "@/lib/use-collapsed-filters"
import { CollapseIconTrigger, CollapseTitleTrigger } from "@/components/ui/collapse-trigger"
import { DEFAULT_ATTR_EVAL_FILTERS, isDefaultAttrEvalFilterSet } from "@/lib/ai-evaluation/attr-eval-filters"
import { MIN_USEFUL_REVIEWS_FOR_EVAL } from "@/lib/ai-evaluation/eval-evidence"
import type { AttrEvalFilter } from "@/lib/ai-evaluation/attr-eval-filters"

// 🔴 O default vem da MESMA constante que a página usa pra ler a URL. Até 2026-10-09 este
// arquivo tinha a cópia antiga (`["pending","review-pending"]`): o padrão aparecia como
// "Filtros 3", e aplicar exatamente esses dois estados apagava o `filter` da URL —
// ver o cabeçalho de `attr-eval-filters.ts`.
type EvaluationFilter = AttrEvalFilter
const DEFAULT_FILTERS = DEFAULT_ATTR_EVAL_FILTERS
const isDefaultFilterSet = isDefaultAttrEvalFilterSet

const IA_RK_STATE_OPTIONS: Array<{ id: "stale" | "unranked"; label: string; tooltip: string }> = [
  { id: "stale", label: "Desatualizado", tooltip: "Tem Veredito IA, mas ficou velho (obra editada / re-avaliada / 'Atualizar dados')." },
  { id: "unranked", label: "Não avaliado", tooltip: "Ainda não tem Veredito IA (nunca passou pelo re-rank)." },
]

// Delta = nível previsto − nível atual (♥=1…♥♥♥♥=4) ⇒ range -3..+3.
const DELTA_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "-3", label: "−3" },
  { id: "-2", label: "−2" },
  { id: "-1", label: "−1" },
  { id: "0", label: "0" },
  { id: "1", label: "+1" },
  { id: "2", label: "+2" },
  { id: "3", label: "+3" },
]

const SYNOPSIS_STATE_OPTIONS: Array<{ id: "stale" | "unpredicted" | "predicted"; label: string; tooltip: string }> = [
  { id: "stale", label: "Desatualizado", tooltip: "Tem previsão, mas ficou velha (perfil de gosto ou sinopse mudou)." },
  { id: "unpredicted", label: "Não previsto", tooltip: "Ainda não tem estimativa de Interesse Sinopse." },
  { id: "predicted", label: "Previsto", tooltip: "Já tem estimativa fresca — pra comparar o valor manual com o da IA." },
]

interface AiEvaluationFiltersProps {
  activeFilters: EvaluationFilter[]
  /** Config do modelo/prompt — só usada na seção "Estado da avaliação" (showEvalState).
   *  Opcional: abas sem essa seção (Veredito/Interesse/Tags&Reviews/Untracked) não passam. */
  currentModel?: string
  currentPromptVersion?: string
  currentPromptVersionNum?: number
  promptVersionTolerance?: number
  lowConfidenceThreshold?: number
  activePubStatuses: string[]
  activePersonalStatuses: string[]
  /** Interesse na sinopse (♥–♥♥♥♥) ativos. Compartilhado por várias abas. */
  activeSynopsisQualities?: string[]
  /** Quando false, esconde a seção "Estado da avaliação" (usado na aba Veredito IA). */
  showEvalState?: boolean
  /** Quando false, esconde o grupo de status "Leitura" (usado na aba Untracked, onde
   *  todas as obras são Untracked). */
  showPersonalStatus?: boolean
  /** Mostra a seção "Estado do Veredito IA" (Desatualizado/Não avaliado) — aba Veredito IA. */
  showIaRkState?: boolean
  /** Estados de Veredito IA ativos ("stale"/"unranked"). */
  activeIaRkStates?: string[]
  /** Mostra a seção "Estado da previsão" (aba Interesse Sinopse). */
  showSynopsisState?: boolean
  /** Estados de previsão ativos ("stale"/"unpredicted"/"predicted"). */
  activeSynopsisStates?: string[]
  /** Valores previstos pela IA ativos (♥–♥♥♥♥) — aba Interesse na Obra. */
  activePredictionQualities?: string[]
  /** Versões de previsão ativas (ex.: ["v3"]) — aba Interesse na Obra. */
  activePredictionVersions?: string[]
  /** Versões de previsão disponíveis (pra montar os chips). */
  predictionVersionOptions?: string[]
  /** Deltas previsto−atual ativos ("up"/"eq"/"down") — aba Interesse na Obra. */
  activePredictionDeltas?: string[]
  /** Mostra a seção "Dados (nº)" (faixa mín–máx de tags / reviews) — abas Interesse
   *  Sinopse e Tags & Reviews. */
  showDataFilters?: boolean
  /** Sobe os filtros de Dados (Tags/Reviews) do "Mais filtros" pro TOPO (acima do
   *  Status) — usado na aba Tags & Reviews, onde são o filtro principal. */
  dataFiltersPrimary?: boolean
  /** Faixa de tags ativa (0 = sem limite). */
  activeMinTags?: number
  activeMaxTags?: number
  /** Faixa de reviews úteis ativa (0 = sem limite). */
  activeMinReviews?: number
  activeMaxReviews?: number
  /** Seleção-padrão de status "Leitura" (quando a URL não tem `personal`) — usada
   *  pro clean-URL e "Limpar". Vazio = default é "todos". */
  defaultPersonalStatuses?: string[]
}

const PUB_STATUSES = Object.values(PUBLICATION_STATUSES_BY_ID)
const PERSONAL_STATUSES = PERSONAL_STATUS_NAMES.map((name) =>
  Object.values(PERSONAL_STATUSES_BY_ID).find((info) => info.status === name)
).filter((info): info is PersonalStatusInfo => !!info)

/** Rascunho local dos filtros — espelha os props (já parseados no server) e só é
 *  serializado na URL quando o usuário clica "Aplicar". */
interface FilterDraft {
  filters: EvaluationFilter[]
  pub: string[]
  personal: string[]
  synQ: string[]
  iaRk: string[]
  synState: string[]
  predQ: string[]
  predV: string[]
  predD: string[]
  minTags: number
  maxTags: number
  minReviews: number
  maxReviews: number
  tolerance: number
}

export function AiEvaluationFilters({
  activeFilters,
  currentModel = "",
  currentPromptVersion = "",
  currentPromptVersionNum = 0,
  promptVersionTolerance = 0,
  lowConfidenceThreshold = 0.8,
  activePubStatuses,
  activePersonalStatuses,
  activeSynopsisQualities = [],
  showEvalState = true,
  showPersonalStatus = true,
  showIaRkState = false,
  activeIaRkStates = [],
  showSynopsisState = false,
  activeSynopsisStates = [],
  activePredictionQualities = [],
  activePredictionVersions = [],
  predictionVersionOptions = [],
  activePredictionDeltas = [],
  showDataFilters = false,
  dataFiltersPrimary = false,
  activeMinTags = 0,
  activeMaxTags = 0,
  activeMinReviews = 0,
  activeMaxReviews = 0,
  defaultPersonalStatuses = [],
}: AiEvaluationFiltersProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()
  // Colapso por PÁGINA: este painel serve /curation/works e /my-ai-scores, e
  // recolher os filtros de uma não pode recolher os da outra.
  const [collapsed, setCollapsed] = useCollapsedFilters(`ai-eval:${pathname}`)
  /** Um só alvo para os três gatilhos do cabeçalho: o ícone, o título e o ⌃. */
  const toggleCollapsed = useCallback(() => setCollapsed((v) => !v), [setCollapsed])

  // Filtros viram um RASCUNHO local: alternar chips só muda o estado local; nada
  // navega/bate no banco até clicar "Aplicar". Assim dá pra ajustar vários filtros
  // e disparar UMA navegação/refetch só (antes era 1 round-trip por clique, caro
  // contra o DB remoto). O rascunho é semeado pelos props (já parseados no server)
  // e re-semeado quando a URL aplicada muda (após Aplicar / troca de aba).
  const makeDraft = (): FilterDraft => ({
    filters: activeFilters,
    pub: activePubStatuses,
    personal: activePersonalStatuses,
    synQ: activeSynopsisQualities,
    iaRk: activeIaRkStates,
    synState: activeSynopsisStates,
    predQ: activePredictionQualities,
    predV: activePredictionVersions,
    predD: activePredictionDeltas,
    minTags: activeMinTags,
    maxTags: activeMaxTags,
    minReviews: activeMinReviews,
    maxReviews: activeMaxReviews,
    tolerance: promptVersionTolerance,
  })
  const [draft, setDraft] = useState<FilterDraft>(makeDraft)
  // Re-semeia o rascunho quando a URL aplicada (props) muda — após Aplicar / troca
  // de aba. Padrão "ajustar estado na renderização" (sem useEffect): compara a
  // assinatura dos props e re-semeia quando difere.
  const propsSignature = JSON.stringify([
    activeFilters, activePubStatuses, activePersonalStatuses, activeSynopsisQualities,
    activeIaRkStates, activeSynopsisStates, activePredictionQualities,
    activePredictionVersions, activePredictionDeltas, activeMinTags, activeMaxTags,
    activeMinReviews, activeMaxReviews, promptVersionTolerance,
  ])
  const [seenSignature, setSeenSignature] = useState(propsSignature)
  if (propsSignature !== seenSignature) {
    setSeenSignature(propsSignature)
    setDraft(makeDraft())
  }

  // "Mais filtros" (avançadas) — abre por padrão só quando já há alguma ativa.
  const [showAdvanced, setShowAdvanced] = useState<boolean>(() =>
    (showSynopsisState ? activePredictionQualities.length + activePredictionVersions.length + activePredictionDeltas.length : 0) +
    (showDataFilters ? [activeMinTags, activeMaxTags, activeMinReviews, activeMaxReviews].filter((n) => n > 0).length : 0) > 0,
  )

  // Serializa o rascunho na URL, preservando params não-gerenciados (tab, etc.).
  // Cada dimensão só é escrita na aba que a exibe (mesma condição da UI) pra não
  // injetar params de outra aba.
  const buildParams = (d: FilterDraft): URLSearchParams => {
    const p = new URLSearchParams(searchParams.toString())
    if (showEvalState) {
      const f = new Set(d.filters)
      if (f.size === 0 || isDefaultFilterSet(f)) p.delete("filter")
      else p.set("filter", [...f].join(","))
      if (d.tolerance <= 0) p.delete("tolerance")
      else p.set("tolerance", String(d.tolerance))
    }
    if (d.pub.length === 0) p.delete("pub")
    else p.set("pub", d.pub.join(","))
    if (sameSet(d.personal, defaultPersonalStatuses)) p.delete("personal")
    else p.set("personal", d.personal.join(","))
    if (d.synQ.length === 0) p.delete("synopsis_q")
    else p.set("synopsis_q", d.synQ.join(","))
    // Previsão da IA (pq): filtro padrão em TODAS as abas → serializa sempre.
    if (d.predQ.length === 0) p.delete("pq")
    else p.set("pq", d.predQ.join(","))
    if (showIaRkState) {
      const rk = new Set(d.iaRk)
      // Default da aba Veredito IA = {stale} → URL limpa.
      if (rk.size === 1 && rk.has("stale")) p.delete("rk")
      else if (rk.size === 0) p.set("rk", "none")
      else p.set("rk", [...rk].join(","))
    }
    if (showSynopsisState) {
      const sq = new Set(d.synState)
      // Default da aba Sinopse = {unpredicted} → URL limpa.
      if (sq.size === 1 && sq.has("unpredicted")) p.delete("sq")
      else if (sq.size === 0) p.set("sq", "none")
      else p.set("sq", [...sq].join(","))
      if (d.predV.length === 0) p.delete("pv")
      else p.set("pv", d.predV.join(","))
      if (d.predD.length === 0) p.delete("pd")
      else p.set("pd", d.predD.join(","))
    }
    if (showDataFilters) {
      const setNum = (key: string, v: number) => (v > 0 ? p.set(key, String(v)) : p.delete(key))
      setNum("mintags", d.minTags)
      setNum("maxtags", d.maxTags)
      setNum("minrev", d.minReviews)
      setNum("maxrev", d.maxReviews)
    }
    return p
  }

  const navigate = (p: URLSearchParams) => {
    const qs = p.toString()
    startTransition(() => {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
    })
  }

  const apply = () => navigate(buildParams(draft))

  // Há mudanças não aplicadas? Compara a assinatura das chaves gerenciadas.
  const OWNED_KEYS = ["filter", "pub", "personal", "synopsis_q", "tolerance", "rk", "sq", "pq", "pv", "pd", "mintags", "maxtags", "minrev", "maxrev"]
  const ownedSig = (p: URLSearchParams) => OWNED_KEYS.map((k) => `${k}=${p.get(k) ?? ""}`).join("&")
  const isDirty = ownedSig(buildParams(draft)) !== ownedSig(new URLSearchParams(searchParams.toString()))

  const toggleIn = (list: string[], value: string) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value]

  const setFilter = (filter: EvaluationFilter, on: boolean) => {
    setDraft((d) => ({
      ...d,
      filters: on
        ? (d.filters.includes(filter) ? d.filters : [...d.filters, filter])
        : d.filters.filter((f) => f !== filter),
    }))
  }

  const toggleStatus = (key: "pub" | "personal", value: string) => {
    setDraft((d) =>
      key === "pub"
        ? { ...d, pub: toggleIn(d.pub, value) }
        : { ...d, personal: toggleIn(d.personal, value) },
    )
  }

  const toggleSynopsisQuality = (value: string) => {
    setDraft((d) => ({ ...d, synQ: toggleIn(d.synQ, value) }))
  }

  const toggleIaRkState = (value: string) => {
    setDraft((d) => ({ ...d, iaRk: toggleIn(d.iaRk, value) }))
  }

  const toggleSynopsisState = (value: string) => {
    setDraft((d) => ({ ...d, synState: toggleIn(d.synState, value) }))
  }

  const togglePredictionQuality = (value: string) => {
    setDraft((d) => ({ ...d, predQ: toggleIn(d.predQ, value) }))
  }

  const togglePredictionVersion = (value: string) => {
    setDraft((d) => ({ ...d, predV: toggleIn(d.predV, value) }))
  }

  const togglePredictionDelta = (value: string) => {
    setDraft((d) => ({ ...d, predD: toggleIn(d.predD, value) }))
  }

  const clearAll = () => {
    const cleared: FilterDraft = {
      filters: [...DEFAULT_FILTERS],
      pub: [],
      personal: [...defaultPersonalStatuses],
      synQ: [],
      iaRk: ["stale"],
      synState: ["unpredicted"],
      predQ: [],
      predV: [],
      predD: [],
      minTags: 0,
      maxTags: 0,
      minReviews: 0,
      maxReviews: 0,
      tolerance: 0,
    }
    setDraft(cleared)
    navigate(buildParams(cleared))
  }

  const setTolerance = (value: number) => {
    setDraft((d) => ({ ...d, tolerance: value }))
  }

  const setMinTags = (value: number) => setDraft((d) => ({ ...d, minTags: value }))
  const setMaxTags = (value: number) => setDraft((d) => ({ ...d, maxTags: value }))
  const setMinReviews = (value: number) => setDraft((d) => ({ ...d, minReviews: value }))
  const setMaxReviews = (value: number) => setDraft((d) => ({ ...d, maxReviews: value }))

  const isOn = (f: EvaluationFilter) => draft.filters.includes(f)

  const outdatedDescription = (() => {
    if (promptVersionTolerance <= 0) {
      return `Modelo ≠ ${currentModel} ou prompt ≠ ${currentPromptVersion}`
    }
    const cutoff = Math.max(0, currentPromptVersionNum - promptVersionTolerance)
    return `Modelo ≠ ${currentModel} ou prompt ≤ v${cutoff} (tolerância ${promptVersionTolerance})`
  })()

  const stateOptions: Array<{ id: EvaluationFilter; label: string; tooltip: string }> = [
    {
      id: "pending",
      label: "Sem avaliação",
      tooltip: "Obras com ai_eval_status = pending",
    },
    {
      id: "ready",
      label: "Prontas para avaliar",
      tooltip: `Sem avaliação e com pelo menos ${MIN_USEFUL_REVIEWS_FOR_EVAL} reviews úteis (o 💬 do card). Abaixo disso a avaliação muda ~2,5× mais quando a obra ganha reviews (medido em 12/11/2026).`,
    },
    {
      id: "low-confidence",
      label: `Confiança < ${Math.round(lowConfidenceThreshold * 100)}%`,
      tooltip: "Avaliações de baixa confiança da IA",
    },
    {
      id: "few-reviews",
      label: "Leu poucas reviews",
      tooltip: `A avaliação em vigor leu menos de ${MIN_USEFUL_REVIEWS_FOR_EVAL} reviews úteis, ou menos da metade da avaliação anterior (fonte fora do ar?).`,
    },
    {
      id: "outdated-model",
      label: "Modelo/prompt antigos",
      tooltip: outdatedDescription,
    },
    {
      id: "outdated-reviews",
      label: "Reviews novas",
      tooltip:
        "Avaliação concluída cujo conjunto de reviews mudou depois — os atributos (e a Nota Prevista) podem estar defasados. Re-avaliar incorpora as reviews novas.",
    },
  ]

  const evalFilterCount =
    showEvalState && !isDefaultFilterSet(draft.filters) ? draft.filters.length : 0
  // Default da aba Veredito IA = {stale} (só "Desatualizado"). Qualquer desvio conta.
  const iaRkFilterActive =
    showIaRkState && [...draft.iaRk].sort().join(",") !== "stale"
  // Default da aba Sinopse = {unpredicted} (só "Não previsto"). Qualquer desvio
  // conta como filtro ativo.
  const synopsisFilterActive =
    showSynopsisState && [...draft.synState].sort().join(",") !== "unpredicted"

  // Filtros "avançados" (recolhidos em "Mais filtros"): previsão/versão/Δ, faixas
  // numéricas, fonte externa, golden.
  const dataActiveCount = showDataFilters
    ? [draft.minTags, draft.maxTags, draft.minReviews, draft.maxReviews].filter((n) => n > 0).length
    : 0
  const predAdvActive = showSynopsisState ? draft.predV.length + draft.predD.length : 0
  // Total das dimensões avançadas (onde quer que estejam) — entra no activeCount.
  // Previsão da IA (predQ) foi promovida pro filtro PADRÃO (ao lado do Interesse).
  const advancedActiveCount = predAdvActive + dataActiveCount
  // Badge do "Mais filtros" = só o que está DENTRO do acordeão (Dados sai quando
  // `dataFiltersPrimary` o promove pro topo, na aba Tags & Reviews).
  const advancedBadgeCount = predAdvActive + (dataFiltersPrimary ? 0 : dataActiveCount)
  const hasAdvanced = showSynopsisState || (showDataFilters && !dataFiltersPrimary)

  const activeCount =
    evalFilterCount +
    (iaRkFilterActive ? 1 : 0) +
    (synopsisFilterActive ? 1 : 0) +
    draft.pub.length +
    // O padrão de status da aba não é filtro "seu": contá-lo faria o botão abrir "Filtros 11" na
    // aba Fontes sem você ter escolhido nada (o mesmo que já valia para o padrão dos atributos).
    (sameSet(draft.personal, defaultPersonalStatuses) ? 0 : draft.personal.length) +
    draft.synQ.length +
    draft.predQ.length +
    advancedActiveCount

  const hasAnyActive =
    (showEvalState && !isDefaultFilterSet(draft.filters)) ||
    iaRkFilterActive ||
    synopsisFilterActive ||
    draft.pub.length > 0 ||
    draft.personal.length > 0 ||
    draft.synQ.length > 0 ||
    draft.predQ.length > 0 ||
    advancedActiveCount > 0

  // "Não avaliada" aparece em TODAS as abas (o filtro de Interesse é o mesmo em toda a
  // página).

  // Dados (nº) = 2 campos (Tags / Reviews úteis). Renderizados no topo
  // (dataFiltersPrimary, aba Tags & Reviews) ou dentro do "Mais filtros" (Interesse).
  const dataFields = showDataFilters && (
    <>
      <FilterField title="Tags (nº)">
        <NumRange label="tags" min={draft.minTags} max={draft.maxTags} onMin={setMinTags} onMax={setMaxTags} onEnter={apply} />
      </FilterField>
      <FilterField title="Reviews úteis (nº)">
        <NumRange label="reviews úteis" min={draft.minReviews} max={draft.maxReviews} onMin={setMinReviews} onMax={setMaxReviews} onEnter={apply} />
      </FilterField>
    </>
  )

  return (
    <TooltipProvider delayDuration={300}>
      <div
        className={cn(
          "rounded-2xl border border-border/60 bg-card/55 p-3.5 shadow-sm shadow-black/5 backdrop-blur",
          isPending && "opacity-60"
        )}
      >
        {/* Compact header */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <CollapseIconTrigger
              onToggle={toggleCollapsed}
              className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary hover:bg-primary/20"
            >
              <Filter className="h-3.5 w-3.5" />
            </CollapseIconTrigger>
            <h2 className="text-sm font-semibold">
              <CollapseTitleTrigger collapsed={collapsed} onToggle={toggleCollapsed}>
                Filtros
              </CollapseTitleTrigger>
            </h2>
            {activeCount > 0 && (
              <span className="rounded-full border border-border/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                {activeCount}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {isDirty && !isPending && (
              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-500">
                alterações não aplicadas
              </span>
            )}
            {hasAnyActive && !collapsed && (
              <Button variant="ghost" size="xs" onClick={clearAll} disabled={isPending}>
                <X className="h-3 w-3" />
                Limpar
              </Button>
            )}
            {!collapsed && (
              <Button size="xs" onClick={apply} disabled={!isDirty || isPending}>
                {isPending ? "Aplicando…" : "Aplicar"}
              </Button>
            )}
            <Button
              variant="ghost"
              size="xs"
              onClick={toggleCollapsed}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Mostrar filtros" : "Ocultar filtros"}
              title={collapsed ? "Mostrar filtros" : "Ocultar filtros"}
            >
              {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>

        {!collapsed && (
        <div className="space-y-2.5">
          {/* Estado da avaliação */}
          {showEvalState && (
          <FilterSection title="Estado da avaliação">
            <div className="flex flex-wrap items-center gap-1.5">
              {stateOptions.map((opt) => {
                const active = isOn(opt.id)
                return (
                  <Tooltip key={opt.id}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() => setFilter(opt.id, !active)}
                      >
                        <Badge
                          variant={active ? "default" : "outline"}
                          className="cursor-pointer px-3 py-1 text-[13px]"
                        >
                          {opt.label}
                        </Badge>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs whitespace-pre-line text-xs">
                      {opt.tooltip}
                    </TooltipContent>
                  </Tooltip>
                )
              })}
              {isOn("outdated-model") && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="ml-1 flex items-center gap-1 rounded-md border border-border/70 px-2 py-0.5 text-xs text-muted-foreground">
                      <span>Δ versão:</span>
                      <Input
                        type="number"
                        min={0}
                        max={currentPromptVersionNum}
                        value={draft.tolerance}
                        onChange={(e) => setTolerance(Math.max(0, parseInt(e.target.value) || 0))}
                        onKeyDown={(e) => { if (e.key === "Enter") apply() }}
                        className="h-5 w-12 px-1 py-0 text-xs"
                        disabled={isPending}
                      />
                    </div>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs text-xs">
                    Quantas versões para trás ainda contam como atuais. 0 = só {currentPromptVersion}; 2 = ≥ v{Math.max(0, currentPromptVersionNum - 2)}.
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          </FilterSection>
          )}

          {showIaRkState && (
            <FilterSection title="Estado do Veredito IA">
              <div className="flex flex-wrap items-center gap-1.5">
                {IA_RK_STATE_OPTIONS.map((opt) => {
                  const active = draft.iaRk.includes(opt.id)
                  return (
                    <Tooltip key={opt.id}>
                      <TooltipTrigger asChild>
                        <button type="button" onClick={() => toggleIaRkState(opt.id)}>
                          <Badge
                            variant={active ? "default" : "outline"}
                            className="cursor-pointer px-3 py-1 text-[13px]"
                          >
                            {opt.label}
                          </Badge>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">{opt.tooltip}</TooltipContent>
                    </Tooltip>
                  )
                })}
              </div>
            </FilterSection>
          )}

          {showSynopsisState && (
            <FilterSection title="Estado da previsão">
              <div className="flex flex-wrap items-center gap-1.5">
                {SYNOPSIS_STATE_OPTIONS.map((opt) => {
                  const active = draft.synState.includes(opt.id)
                  return (
                    <Tooltip key={opt.id}>
                      <TooltipTrigger asChild>
                        <button type="button" onClick={() => toggleSynopsisState(opt.id)}>
                          <Badge
                            variant={active ? "default" : "outline"}
                            className="cursor-pointer px-3 py-1 text-[13px]"
                          >
                            {opt.label}
                          </Badge>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">{opt.tooltip}</TooltipContent>
                    </Tooltip>
                  )
                })}
              </div>
            </FilterSection>
          )}

          {/* Dados (nº) como filtro PRINCIPAL, acima do Status — aba Tags & Reviews. */}
          {dataFiltersPrimary && dataFields && (
            <FilterSection>
              <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">{dataFields}</div>
            </FilterSection>
          )}

          {/* Status + Interesse/Previsão na MESMA linha, MESMA altura (items-stretch). */}
          <div className="grid gap-2.5 lg:grid-cols-[1.7fr_1fr] lg:items-stretch">
          {/* Status — Publicação estreita, Leitura larga (tem mais chips). */}
          <FilterSection title="Status">
            <div className="grid grid-cols-1 gap-x-3 gap-y-2.5 sm:grid-cols-[1fr_1.6fr]">
              <StatusGroup
                label="Publicação"
                options={PUB_STATUSES}
                active={draft.pub}
                onToggle={(value) => toggleStatus("pub", value)}
              />
              {showPersonalStatus && (
                <StatusGroup
                  label="Leitura"
                  options={PERSONAL_STATUSES}
                  active={draft.personal}
                  onToggle={(value) => toggleStatus("personal", value)}
                  tooltipFor={(opt) =>
                    getPersonalStatusDescription(opt.status, (opt as PersonalStatusInfo).comment)
                  }
                />
              )}
            </div>
          </FilterSection>

          {/* Interesse (título do cartão) — User (manual) | Previsão da IA. */}
          <FilterSection title="Interesse">
            <div className="grid grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-[1.1fr_1fr]">
          <FilterField title="User">
            <div className="flex flex-wrap items-center gap-1.5">
              {SYNOPSIS_QUALITIES.map((q) => {
                const active = draft.synQ.includes(q)
                return (
                  <button key={q} type="button" onClick={() => toggleSynopsisQuality(q)}>
                    <Badge variant={active ? "default" : "outline"} className="cursor-pointer px-3.5 py-1 text-sm">
                      <QualityHearts quality={q} variant="manual" showEmpty={false} />
                    </Badge>
                  </button>
                )
              })}
              {/* Triagem manual: obras ainda sem Interesse informado (synopsis_quality IS NULL). */}
              <button type="button" onClick={() => toggleSynopsisQuality("none")}>
                <Badge
                  variant={draft.synQ.includes("none") ? "default" : "outline"}
                  className="cursor-pointer px-3.5 py-1 text-sm"
                >
                  Não avaliada
                </Badge>
              </button>
              {/* Havia aqui um chip "Desconhecido" (proveniência legada). Saiu com a
                  migration 179: ou a obra tem ♥ ou não tem, e tendo, a origem só importa
                  quando veio da previsão da IA. */}
            </div>
          </FilterField>

          <FilterField title="Previsão da IA">
            <div className="flex flex-wrap items-center gap-1.5">
              {SYNOPSIS_QUALITIES.map((q) => {
                const active = draft.predQ.includes(q)
                return (
                  <button key={q} type="button" onClick={() => togglePredictionQuality(q)}>
                    <Badge variant={active ? "default" : "outline"} className="cursor-pointer px-3.5 py-1 text-sm">
                      <QualityHearts quality={q} variant="pred" showEmpty={false} />
                    </Badge>
                  </button>
                )
              })}
            </div>
          </FilterField>
            </div>
          </FilterSection>
          </div>

          {/* "Mais filtros" — dimensões avançadas recolhidas (previsão da IA, versão,
              Δ previsto×atual, faixas numéricas). Só nas abas que as exibem. */}
          {hasAdvanced && (
            <div className="overflow-hidden rounded-xl border border-foreground/[0.05] bg-background/50">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center gap-1.5 px-3.5 py-2.5 text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/80 transition-colors hover:text-foreground"
              >
                <ChevronRight className={cn("h-3 w-3 transition-transform", showAdvanced && "rotate-90")} />
                Mais filtros
                {advancedBadgeCount > 0 && (
                  <span className="rounded-full border border-border/70 px-1.5 text-[10px] font-medium normal-case tracking-normal">
                    {advancedBadgeCount}
                  </span>
                )}
              </button>
              {showAdvanced && (
                <div className="grid grid-cols-1 gap-x-8 gap-y-4 border-t border-foreground/[0.05] p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  {/* Versão da previsão (prompt_version da previsão ativa). */}
                  {showSynopsisState && predictionVersionOptions.length > 0 && (
                    <FilterField title="Versão da previsão">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {predictionVersionOptions.map((v) => {
                          const active = draft.predV.includes(v)
                          return (
                            <button key={v} type="button" onClick={() => togglePredictionVersion(v)}>
                              <Badge variant={active ? "default" : "outline"} className="cursor-pointer px-3 py-1 text-[13px]">
                                {v}
                                {v === currentPromptVersion ? " (atual)" : ""}
                              </Badge>
                            </button>
                          )
                        })}
                      </div>
                    </FilterField>
                  )}

                  {/* Δ Previsto × atual = nível previsto − nível atual (manual/desconhecido), range -3..+3. */}
                  {showSynopsisState && (
                    <FilterField title="Δ Previsto × atual">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {DELTA_OPTIONS.map((opt) => {
                          const active = draft.predD.includes(opt.id)
                          return (
                            <button key={opt.id} type="button" onClick={() => togglePredictionDelta(opt.id)}>
                              <Badge variant={active ? "default" : "outline"} className="cursor-pointer px-3 py-1 text-[13px] tabular-nums">
                                {opt.label}
                              </Badge>
                            </button>
                          )
                        })}
                      </div>
                    </FilterField>
                  )}

                  {/* Dados (nº) = 2 campos — só aqui quando não foi promovido pro topo. */}
                  {!dataFiltersPrimary && dataFields}
                </div>
              )}
            </div>
          )}
        </div>
        )}
      </div>
    </TooltipProvider>
  )
}

/** Igualdade de conjunto (ordem-independente) — pro clean-URL do filtro de status. */
function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

const parseCount = (v: string) => Math.max(0, Math.floor(Number(v) || 0))

function NumRange({
  label,
  min,
  max,
  onMin,
  onMax,
  onEnter,
}: {
  label: string
  min: number
  max: number
  onMin: (n: number) => void
  onMax: (n: number) => void
  onEnter: () => void
}) {
  // Sem rótulo visível — o título do box (FilterSection) já nomeia; o `label` só
  // alimenta os aria-labels. Assim os inputs alinham no topo dos dois boxes.
  return (
    <div>
      <div className="flex items-center gap-1">
        <Input
          type="number"
          min={0}
          step={1}
          value={min || ""}
          placeholder="mín"
          onChange={(e) => onMin(parseCount(e.target.value))}
          onKeyDown={(e) => { if (e.key === "Enter") onEnter() }}
          className="h-8 w-20 text-sm tabular-nums"
          aria-label={`${label} mínimo`}
        />
        <span className="text-sm text-muted-foreground">–</span>
        <Input
          type="number"
          min={0}
          step={1}
          value={max || ""}
          placeholder="máx"
          onChange={(e) => onMax(parseCount(e.target.value))}
          onKeyDown={(e) => { if (e.key === "Enter") onEnter() }}
          className="h-8 w-20 text-sm tabular-nums"
          aria-label={`${label} máximo`}
        />
      </div>
    </div>
  )
}

function StatusGroup({
  label,
  options,
  active,
  onToggle,
  tooltipFor,
}: {
  label: string
  options: Array<PublicationStatusInfo | PersonalStatusInfo>
  active: string[]
  onToggle: (value: string) => void
  /** Texto de tooltip por opção. Quando vazio/ausente, não renderiza tooltip. */
  tooltipFor?: (opt: PublicationStatusInfo | PersonalStatusInfo) => string
}) {
  return (
    <div className="space-y-2">
      <Label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80">
        {label}
      </Label>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const isActive = active.includes(opt.status)
          const tip = tooltipFor?.(opt)
          const button = (
            <button type="button" onClick={() => onToggle(opt.status)}>
              <Badge
                variant={isActive ? "default" : "outline"}
                className="cursor-pointer gap-1.5 px-3 py-1 text-[13px]"
              >
                <span aria-hidden>{opt.symbol}</span>
                {opt.status}
              </Badge>
            </button>
          )
          if (!tip) return <span key={opt.id}>{button}</span>
          return (
            <Tooltip key={opt.id}>
              <TooltipTrigger asChild>{button}</TooltipTrigger>
              <TooltipContent className="max-w-xs whitespace-pre-line text-xs">
                {tip}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </div>
  )
}

/** Rótulo micro (uppercase, esparso) de um campo de filtro. */
function FilterFieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/80">
      {children}
    </div>
  )
}

/** Campo de filtro SEM caixa — só rótulo + conteúdo. Usado dentro dos cartões
 *  (ex.: Interesse | Previsão lado a lado, ou as colunas de "Mais filtros"). */
function FilterField({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <FilterFieldLabel>{title}</FilterFieldLabel>
      {children}
    </div>
  )
}

/**
 * Cartão suave que agrupa um filtro: fundo levemente preenchido + borda tênue,
 * cantos arredondados, SEM faixa de cabeçalho (o rótulo fica solto no topo).
 * `recess` = superfície recuada (mais escura), usada pelo "Mais filtros".
 */
function FilterSection({
  title,
  recess = false,
  className,
  children,
}: {
  title?: string
  recess?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "rounded-xl border p-3.5",
        recess
          ? "border-foreground/[0.05] bg-background/50"
          : "border-foreground/[0.06] bg-foreground/[0.022]",
        className,
      )}
    >
      {title && <FilterFieldLabel>{title}</FilterFieldLabel>}
      {children}
    </div>
  )
}
