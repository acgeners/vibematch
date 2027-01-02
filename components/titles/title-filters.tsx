"use client"

import { LevelFilterControls } from "@/components/ranking/level-filter-controls"
import { visibleLevelAttributes } from "@/lib/attributes/levels"
import { LEVEL_FILTER_PARAM_PREFIX, LEVELS_STATUS_PARAM, describeLevelFilter, parseLevelFilters, parseLevelsStatus } from "@/lib/attributes/level-filters"
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Filter, RotateCcw, Search, Trash2, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CoverImage } from "@/components/ui/cover-image"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  selectedOptionLabel,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { filterSegmentClass } from "@/lib/ui/filter-segment-tone"
import { TagFilter } from "@/components/titles/tag-filter"
import type { TagOption } from "@/server/queries/tags"
import { searchWorkSuggestions } from "@/server/actions/work-search"
import type { WorkSuggestion } from "@/server/queries/work-suggestions"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CRITERIA_INFO } from "@/lib/constants/criteria"
import { CRITERION_SLUGS, SYNOPSIS_QUALITIES } from "@/types/domain"
import { getPersonalStatusDescription } from "@/lib/constants/personal-status-descriptions"
import { LABELS } from "@/lib/constants/ui-labels"
import { CHANCE_DESCRIPTION, CHANCE_LABELS } from "@/lib/calculations/forces"
import { cn } from "@/lib/utils"
import { useCollapsedFilters } from "@/lib/use-collapsed-filters"
import { CollapseIconTrigger, CollapseTitleTrigger } from "@/components/ui/collapse-trigger"
import { ActiveFilterChips } from "@/components/ranking/active-filter-chips"
import { R19EditionChip } from "@/components/ui/work-content-chip"
import { workContentBadge } from "@/lib/editions/mixed-edition"

/**
 * Rótulo CURTO do critério. As entradas abaixo são ENCURTAMENTOS deliberados ("Casal" em vez de
 * "Dinâmica entre Protagonistas"); o resto DERIVA de `CRITERIA_INFO`, que é gerado do banco.
 *
 * 🔴 Este mapa era literal nos 9 slugs, e isso é uma classe de defeito conhecida: critério novo
 * no Supabase entrava no filtro com o SLUG CRU no chip ("fantasy") — ou sem chip nenhum —, e o
 * filtro cortava obras sem que o usuário visse por quê. Medido ao separar Fantasia/Nobreza:
 * `?min_fantasy=9` recortava 1.010 → 69 obras **sem chip na tela**.
 */
const CRITERION_LABELS: Record<string, string> = {
  ...Object.fromEntries(CRITERION_SLUGS.map((slug) => [slug, CRITERIA_INFO[slug]?.name ?? slug])),
  // encurtamentos (o nome oficial é longo demais para o chip)
  couple_dynamics: "Casal",
  adult_content: "Conteúdo adulto",
  protagonist: "Protagonista",
}

const SORTABLE_FIELDS: Array<{ value: string; label: string }> = [
  { value: "expected_score", label: LABELS.expected_score.short },
  { value: "platform_avg", label: LABELS.platform_avg.short },
  { value: "total_votes", label: LABELS.total_votes.short },
  { value: "title", label: LABELS.title.short },
  { value: "chapters", label: LABELS.chapters_total.short },
  // As duas colunas de data ordenam pelo cabeçalho; sem elas aqui, o painel lia "N. Prevista" sobre a lista
  // ordenada por data (campo fora desta lista vira `expected_score`).
  { value: "updated_at", label: LABELS.updated_at.short },
  { value: "created_at", label: "Data de criação" },
]

/**
 * Ordenar pelos 9 atributos. O backend de /catalog já aceitava `crit_<slug>`
 * (a whitelist em app/catalog/page.tsx), só a UI não oferecia.
 */
// Modo dos níveis (mig 233): ordenar pelo NÍVEL dos atributos ordenados (sem os sob lacre).
const CRITERION_SORT_FIELDS: Array<{ value: string; label: string }> = visibleLevelAttributes()
  .filter((a) => a.tipo === "ordenado")
  .map((a) => ({ value: `lv_${a.campo}`, label: a.nome }))

const ALL_SORTABLE_FIELDS = [...SORTABLE_FIELDS, ...CRITERION_SORT_FIELDS]

interface StatusOption {
  id: number
  status: string
  slug: string
  color: string | null
  symbol: string | null
  comment: string | null
}

interface TitleFiltersProps {
  availableGenres: string[]
  availableTags: TagOption[]
  publicationStatuses?: StatusOption[]
  personalStatuses?: StatusOption[]
}

function dedupeStatusOptions(options: StatusOption[]): StatusOption[] {
  const byStatus = new Map<string, StatusOption>()
  for (const option of options) {
    const current = byStatus.get(option.status)
    if (!current) {
      byStatus.set(option.status, option)
      continue
    }
    const currentHasDisplay = Boolean(current.color || current.symbol)
    const nextHasDisplay = Boolean(option.color || option.symbol)
    if (!currentHasDisplay && nextHasDisplay) {
      byStatus.set(option.status, option)
    }
  }
  return [...byStatus.values()]
}

function csvSet(searchParams: URLSearchParams, key: string): Set<string> {
  const v = searchParams.get(key)
  if (!v) return new Set()
  return new Set(v.split(",").map((s) => s.trim()).filter(Boolean))
}

function StatusButton({
  option,
  active,
  onClick,
  tooltip,
}: {
  option: StatusOption
  active: boolean
  onClick: () => void
  tooltip?: string | null
}) {
  const style = active && option.color
    ? { backgroundColor: option.color, borderColor: option.color, color: "#fff" }
    : option.color
      ? { borderColor: option.color, color: option.color }
      : undefined
  const button = (
    <button onClick={onClick} type="button">
      <Badge
        variant={active ? "default" : "outline"}
        className="cursor-pointer gap-1 rounded-full px-2.5 py-1 text-xs"
        style={style}
      >
        {option.symbol && <span className="text-[11px]">{option.symbol}</span>}
        {option.status}
      </Badge>
    </button>
  )
  if (!tooltip?.trim()) return button
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs whitespace-pre-line text-left">
          {tooltip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function FilterCard({
  title,
  action,
  children,
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="rounded-lg border bg-background p-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </p>
        {action}
      </div>
      {children}
    </div>
  )
}

function num(v: string | null | undefined): number | undefined {
  if (!v) return undefined
  const n = parseFloat(v)
  return isNaN(n) ? undefined : n
}

/** Chip liga/desliga de um recorte booleano ("Só avaliadas", "Só favoritas"…). */
function ToggleChip({
  label,
  active,
  onClick,
  tooltip,
  tone = "primary",
}: {
  label: React.ReactNode
  active: boolean
  onClick: () => void
  tooltip?: string
  tone?: "primary" | "positive"
}) {
  const chip = (
    <button type="button" onClick={onClick} aria-pressed={active}>
      <Badge
        variant={active ? "default" : "outline"}
        className={cn(
          "cursor-pointer rounded-full px-2.5 py-1 text-xs transition-transform hover:-translate-y-px",
          active && tone === "positive" && "border-transparent bg-emerald-600 text-white hover:bg-emerald-600",
        )}
      >
        {label}
      </Badge>
    </button>
  )
  if (!tooltip) return chip
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{chip}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-[240px] text-pretty">
          {tooltip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/**
 * Segmentado "Conteúdo 18+" — filtra pela classificação da obra (works.is_adult),
 * NÃO por tags. "Tudo" respeita a preferência global de /preferences; as outras
 * duas mandam nesta listagem.
 */
function AdultContentSegment({
  value,
  onChange,
}: {
  value: "all" | "hide" | "only"
  onChange: (v: "all" | "hide" | "only") => void
}) {
  // Mesmo tom do segmentado do /ranking, do mesmo dono — este arquivo tinha uma cópia literal
  // das classes, e cópia é como as duas telas passam a discordar sobre o mesmo controle.
  const seg = (active: boolean, danger: boolean) =>
    filterSegmentClass(active, danger ? "adult" : "selected")
  return (
    <div className="inline-flex rounded-md border border-border/70 bg-background/60 p-0.5">
      <button
        type="button"
        onClick={() => onChange("all")}
        aria-pressed={value === "all"}
        className={seg(value === "all", false)}
        title="Mostra todas as obras (respeita sua preferência global de 18+ em /preferences)."
      >
        Tudo
      </button>
      <button
        type="button"
        onClick={() => onChange("hide")}
        aria-pressed={value === "hide"}
        className={seg(value === "hide", true)}
        title="Esconde as obras classificadas como 18+ nesta listagem."
      >
        Ocultar <span aria-hidden>🔞</span>
      </button>
      <button
        type="button"
        onClick={() => onChange("only")}
        aria-pressed={value === "only"}
        className={seg(value === "only", true)}
        title="Mostra apenas as obras classificadas como 18+."
      >
        Só 18+ <span aria-hidden>🔞</span>
      </button>
    </div>
  )
}

/**
 * ASSINATURA — chips do atributo que mais marca a obra.
 *
 * A lente que diferencia /catalog do /ranking: lá se pergunta "vale a pena?"
 * (limiar de nota), aqui "que tipo de obra é essa?" (forma). A contagem é de
 * CATÁLOGO — não conhece os outros filtros ativos —, por isso o rótulo diz "no
 * catálogo" em vez de prometer o tamanho do resultado.
 */
function ScoreRangeCard({
  emoji,
  label,
  tooltip,
  minKey,
  maxKey,
  searchParams,
  updateParams,
  step = 0.1,
  min = 0,
  max = 10,
  className,
}: {
  emoji?: string
  label: string
  tooltip?: string
  minKey: string
  maxKey: string
  searchParams: URLSearchParams
  updateParams: (updates: Record<string, string | null>) => void
  step?: number
  min?: number
  max?: number
  className?: string
}) {
  const urlMin = num(searchParams.get(minKey))
  const urlMax = num(searchParams.get(maxKey))
  const committed: [number, number] = [urlMin ?? min, urlMax ?? max]
  const [dragValue, setDragValue] = useState<[number, number] | null>(null)
  const display = dragValue ?? committed

  const isActive = urlMin !== undefined || urlMax !== undefined
  const decimals = step < 1 ? (step.toString().split(".")[1]?.length ?? 1) : 0
  const fmt = (v: number) => v.toFixed(decimals)
  const rangeLabel = dragValue || isActive ? `${fmt(display[0])} – ${fmt(display[1])}` : "Qualquer"

  const commit = (next: number[]) => {
    const [lo, hi] = next as [number, number]
    updateParams({
      [minKey]: lo > min ? String(lo) : null,
      [maxKey]: hi < max ? String(hi) : null,
    })
    setDragValue(null)
  }

  const reset = () => {
    setDragValue(null)
    updateParams({ [minKey]: null, [maxKey]: null })
  }

  const heading = (
    <div className="flex min-w-0 items-center gap-2">
      {emoji && <span className="text-base leading-none">{emoji}</span>}
      <span className="truncate text-sm font-medium">{label}</span>
    </div>
  )

  return (
    <div
      className={cn(
        "group rounded-lg border bg-background/45 px-2.5 py-2 transition-colors",
        isActive ? "border-primary/55 bg-primary/[0.04]" : "border-border/65 hover:border-border",
        className
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        {tooltip ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="min-w-0 cursor-help text-left">
                  {heading}
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs whitespace-pre-line text-xs">{tooltip}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          heading
        )}
        <div className="flex shrink-0 items-center gap-1">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                title="Editar manualmente"
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums transition-colors hover:ring-1 hover:ring-primary/40",
                  isActive ? "bg-primary/15 text-primary" : "bg-muted/60 text-muted-foreground hover:bg-muted"
                )}
              >
                {rangeLabel}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-auto p-2">
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={min}
                  max={max}
                  step={step}
                  placeholder="Mín"
                  className="h-8 w-20 text-xs"
                  value={searchParams.get(minKey) ?? ""}
                  onChange={(e) => updateParams({ [minKey]: e.target.value || null })}
                />
                <span className="text-xs text-muted-foreground">–</span>
                <Input
                  type="number"
                  min={min}
                  max={max}
                  step={step}
                  placeholder="Máx"
                  className="h-8 w-20 text-xs"
                  value={searchParams.get(maxKey) ?? ""}
                  onChange={(e) => updateParams({ [maxKey]: e.target.value || null })}
                />
              </div>
            </PopoverContent>
          </Popover>
          <button
            type="button"
            onClick={reset}
            disabled={!isActive}
            aria-label="Limpar"
            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:cursor-default disabled:opacity-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <Slider
        value={display}
        min={min}
        max={max}
        step={step}
        minStepsBetweenThumbs={1}
        onValueChange={(v) => setDragValue([v[0], v[1]] as [number, number])}
        onValueCommit={commit}
        className="px-1"
      />
    </div>
  )
}

function formatVotes(n: number): string {
  if (n >= 1000 && n % 1000 === 0) return `${n / 1000}k`
  if (n >= 10000) return `${(n / 1000).toFixed(0)}k`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`
  return String(n)
}

function VotesRangeCard({
  searchParams,
  updateParams,
  className,
}: {
  searchParams: URLSearchParams
  updateParams: (updates: Record<string, string | null>) => void
  className?: string
}) {
  const currentMin = num(searchParams.get("min_votes"))
  const currentMax = num(searchParams.get("max_votes"))
  const isActive = currentMin !== undefined || currentMax !== undefined

  let activeLabel = "Qualquer"
  if (currentMin !== undefined && currentMax !== undefined) {
    activeLabel = `${formatVotes(currentMin)} – ${formatVotes(currentMax)}`
  } else if (currentMin !== undefined) {
    activeLabel = `≥${formatVotes(currentMin)}`
  } else if (currentMax !== undefined) {
    activeLabel = `≤${formatVotes(currentMax)}`
  }

  return (
    <div
      className={cn(
        "rounded-lg border bg-background/45 px-2.5 py-2 transition-colors",
        isActive ? "border-primary/55 bg-primary/[0.04]" : "border-border/65",
        className
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-base leading-none">🗳️</span>
          <span className="truncate text-sm font-medium">Votos</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
              isActive ? "bg-primary/15 text-primary" : "bg-muted/60 text-muted-foreground"
            )}
          >
            {activeLabel}
          </span>
          <button
            type="button"
            onClick={() => updateParams({ min_votes: null, max_votes: null })}
            disabled={!isActive}
            aria-label="Limpar"
            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:cursor-default disabled:opacity-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <Input
          type="number"
          min={0}
          step={1}
          placeholder="Mín"
          className="h-8 w-full min-w-0 text-xs"
          value={searchParams.get("min_votes") ?? ""}
          onChange={(e) => updateParams({ min_votes: e.target.value || null })}
        />
        <span className="text-xs text-muted-foreground">–</span>
        <Input
          type="number"
          min={0}
          step={1}
          placeholder="Máx"
          className="h-8 w-full min-w-0 text-xs"
          value={searchParams.get("max_votes") ?? ""}
          onChange={(e) => updateParams({ max_votes: e.target.value || null })}
        />
      </div>
    </div>
  )
}

const SEARCH_HISTORY_KEY = "titles_search_history_v1"
const SEARCH_HISTORY_LIMIT = 20

function readSearchHistory(): string[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((v): v is string => typeof v === "string").slice(0, SEARCH_HISTORY_LIMIT)
  } catch {
    return []
  }
}

function writeSearchHistory(history: string[]) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history.slice(0, SEARCH_HISTORY_LIMIT)))
  } catch {
    // ignore
  }
}

function pushToSearchHistory(term: string): string[] {
  const trimmed = term.trim()
  if (!trimmed) return readSearchHistory()
  const current = readSearchHistory()
  const lower = trimmed.toLowerCase()
  const filtered = current.filter((t) => t.toLowerCase() !== lower)
  const next = [trimmed, ...filtered].slice(0, SEARCH_HISTORY_LIMIT)
  writeSearchHistory(next)
  return next
}

/** Mínimo de caracteres pra buscar sugestões — espelha o guard da server action. */
const MIN_SUGGEST_LENGTH = 2
/** Espera depois da última tecla antes de ir ao servidor. */
const SUGGEST_DEBOUNCE_MS = 250
/**
 * Espera antes de re-filtrar a TABELA. Maior que a do dropdown de propósito: o
 * dropdown é uma chamada barata, a tabela é uma navegação que re-renderiza a
 * página inteira no servidor.
 */
const LIVE_SEARCH_DEBOUNCE_MS = 450

function SearchInputWithHistory({
  value,
  onChange,
  onSubmit,
}: {
  value: string
  onChange: (v: string) => void
  onSubmit: (v: string) => void
}) {
  const [history, setHistory] = useState<string[]>(() => readSearchHistory())
  const [open, setOpen] = useState(false)
  // `settledQuery` é a busca que as sugestões atuais REPRESENTAM. Sem ele, o
  // "Nenhuma obra com esse nome" pisca entre a 2ª tecla e a resposta chegar —
  // afirmando que não existe algo que ainda nem foi procurado.
  const [suggestions, setSuggestions] = useState<WorkSuggestion[]>([])
  const [settledQuery, setSettledQuery] = useState<string | null>(null)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // Contador de requisição em vez de uma flag `mounted`: sob StrictMode o cleanup
  // zera a flag e ela nunca mais volta a true, e o loading trava pra sempre.
  // Aqui cada busca ganha um id e a resposta velha simplesmente é descartada —
  // o que também resolve a resposta que chega fora de ordem.
  const requestIdRef = useRef(0)

  const trimmed = value.trim()

  useEffect(() => {
    // Abaixo do mínimo só invalida o que está em voo. Nada de setState aqui: o
    // que segura a renderização das sugestões velhas é o `showSuggestions`.
    if (trimmed.length < MIN_SUGGEST_LENGTH) {
      requestIdRef.current += 1
      return
    }

    const requestId = ++requestIdRef.current
    const timer = setTimeout(() => {
      setLoadingSuggestions(true)
      searchWorkSuggestions(trimmed)
        .then((rows) => {
          if (requestIdRef.current !== requestId) return
          setSuggestions(rows)
          setSettledQuery(trimmed)
          setLoadingSuggestions(false)
        })
        .catch(() => {
          if (requestIdRef.current !== requestId) return
          setSuggestions([])
          setSettledQuery(trimmed)
          setLoadingSuggestions(false)
        })
    }, SUGGEST_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [trimmed])

  const submit = (term: string) => {
    setHistory(pushToSearchHistory(term))
    setOpen(false)
    onSubmit(term)
  }

  const filteredHistory = useMemo(() => {
    const q = trimmed.toLowerCase()
    if (!q) return history
    return history.filter((t) => t.toLowerCase().includes(q))
  }, [history, trimmed])

  const showSuggestions = trimmed.length >= MIN_SUGGEST_LENGTH
  const isSearching = showSuggestions && loadingSuggestions
  // Só afirma "não existe" depois que a resposta DESTA busca voltou.
  const searchedAndEmpty = showSuggestions && settledQuery === trimmed && suggestions.length === 0
  const showPopover =
    open && (showSuggestions || filteredHistory.length > 0)

  const clearHistory = () => {
    writeSearchHistory([])
    setHistory([])
    setOpen(false)
  }

  return (
    <Popover open={showPopover} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="title-filter-search"
            ref={inputRef}
            placeholder="Digite o nome da obra"
            className="h-9 pl-9 pr-9 text-sm"
            value={value}
            onChange={(e) => {
              onChange(e.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                submit(value)
              } else if (e.key === "Escape") {
                setOpen(false)
              }
            }}
          />
          {isSearching ? (
            <span
              aria-hidden
              className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin rounded-full border-2 border-muted border-t-primary"
            />
          ) : (
            value && (
              <button
                type="button"
                aria-label="Limpar busca por título"
                onClick={() => {
                  onChange("")
                  inputRef.current?.focus()
                }}
                className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-[var(--radix-popover-trigger-width)] p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <Command shouldFilter={false}>
          <CommandList className="max-h-[22rem]">
            {showSuggestions && suggestions.length > 0 && (
              <CommandGroup heading="Obras no catálogo">
                {suggestions.map((s) => (
                  <CommandItem
                    key={s.id}
                    value={`work-${s.id}`}
                    // Âncora de verdade, não handler: o cmdk sobrescreve o
                    // `onClick` que a gente passa (ele espalha as props ANTES de
                    // definir o dele), então um onClick aqui nunca roda — o
                    // clique virava no-op e parecia que fazia o mesmo que o
                    // Enter. Com `asChild` o alvo é o próprio link, o que
                    // também dá clique do meio, ctrl+clique e URL no hover.
                    // O Enter continua sendo do input (→ submit da busca).
                    asChild
                    onMouseDown={(e) => e.preventDefault()}
                    className="cursor-pointer gap-2.5"
                  >
                    <a
                      href={`/catalog/${s.slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setOpen(false)}
                    >
                      {/* `CoverImage` e não `<img>` cru — mesmo dado (`WorkSuggestion.coverUrl`)
                          e mesmo defeito do ⌘K: 201 das 980 obras que a busca alcança têm a
                          primária em `cdn.anime-planet.com`, que responde 403 ao browser e 200
                          ao servidor. Quem sabe disso é `getCoverImageSrc`, dentro do
                          CoverImage; montando a tag aqui, 1 em cada 5 sugestões desenhava o
                          ícone de imagem quebrada. */}
                      {s.coverUrls.length > 0 ? (
                        <CoverImage
                          urls={s.coverUrls}
                          className="h-11 w-8 shrink-0 rounded-sm object-cover"
                        />
                      ) : (
                        <span className="h-11 w-8 shrink-0 rounded-sm bg-muted" />
                      )}
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-sm font-medium">{s.title}</span>
                        <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          {s.publicationStatus && <span>{s.publicationStatus}</span>}
                          {s.totalChapters != null && (
                            <>
                              <span className="opacity-50">·</span>
                              <span className="tabular-nums">{s.totalChapters} caps</span>
                            </>
                          )}
                          {s.year != null && (
                            <>
                              <span className="opacity-50">·</span>
                              <span className="tabular-nums">{s.year}</span>
                            </>
                          )}
                        </span>
                        {/* Sem isto o usuário vê um nome que não tem nada a ver com o
                            que digitou — o casamento veio de um título alternativo. */}
                        {s.matchedAlias && (
                          <span className="truncate text-[11px] italic text-muted-foreground">
                            achou por: {s.matchedAlias}
                          </span>
                        )}
                      </span>
                      {workContentBadge({ isMixed: s.isMixed, isAdult: s.isAdult }) === "adult" && (
                        <span className="ml-auto shrink-0 rounded-full bg-destructive/15 px-1.5 py-0.5 text-[10px] font-bold text-destructive">
                          18+
                        </span>
                      )}
                      {workContentBadge({ isMixed: s.isMixed, isAdult: s.isAdult }) === "r19_edition" && <R19EditionChip className="ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold" />}
                    </a>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {searchedAndEmpty && <CommandEmpty>Nenhuma obra com esse nome</CommandEmpty>}

            {filteredHistory.length > 0 && (
              <CommandGroup heading="Buscas recentes">
                {filteredHistory.map((term) => (
                  <CommandItem
                    key={term}
                    value={term}
                    onSelect={() => submit(term)}
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    <Search className="mr-2 h-3.5 w-3.5 text-muted-foreground" />
                    {term}
                  </CommandItem>
                ))}
                <CommandItem
                  value="__clear__"
                  onSelect={clearHistory}
                  onMouseDown={(e) => e.preventDefault()}
                  className="text-muted-foreground"
                >
                  <Trash2 className="mr-2 h-3.5 w-3.5" />
                  Limpar histórico
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function TitleFilters({
  availableGenres,
  availableTags,
  publicationStatuses = [],
  personalStatuses = [],
}: TitleFiltersProps) {
  const router = useRouter()
  const appliedSearchParams = useSearchParams()
  const appliedSearchString = appliedSearchParams.toString()
  const [draftSearch, setDraftSearch] = useState(appliedSearchString)
  const searchParams = useMemo(() => new URLSearchParams(draftSearch), [draftSearch])
  const [, startTransition] = useTransition()
  const [tabsExpanded, setTabsExpanded] = useState(false)
  const [collapsed, setCollapsed] = useCollapsedFilters("titles")
  /** Um só alvo para os três gatilhos do cabeçalho: o ícone, o título e o ⌃. */
  const toggleCollapsed = useCallback(() => setCollapsed((v) => !v), [setCollapsed])

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      setDraftSearch((current) => {
        const params = new URLSearchParams(current)
        for (const [key, value] of Object.entries(updates)) {
          if (value === null || value === "") params.delete(key)
          else params.set(key, value)
        }
        return params.toString()
      })
    },
    []
  )

  // Busca ao vivo: aplica o termo por cima dos filtros JÁ APLICADOS (a URL), não
  // por cima do rascunho. Digitar não pode commitar em silêncio filtros que você
  // mexeu mas ainda não clicou em "Aplicar".
  const applySearchNow = useCallback(
    (term: string) => {
      const next = new URLSearchParams(appliedSearchString)
      const trimmed = term.trim()
      if (trimmed) next.set("search", trimmed)
      else next.delete("search")
      // Sem isto, buscar estando na página 3 cai num recorte vazio: a busca nova
      // costuma ter menos de 3 páginas.
      next.delete("page")
      const qs = next.toString()
      startTransition(() => router.replace(qs ? `/catalog?${qs}` : "/catalog"))
    },
    [appliedSearchString, router],
  )

  const liveSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const applySearchLive = useCallback(
    (term: string) => {
      if (liveSearchTimer.current) clearTimeout(liveSearchTimer.current)
      liveSearchTimer.current = setTimeout(() => applySearchNow(term), LIVE_SEARCH_DEBOUNCE_MS)
    },
    [applySearchNow],
  )
  useEffect(() => () => {
    if (liveSearchTimer.current) clearTimeout(liveSearchTimer.current)
  }, [])

  const filtersDirty = draftSearch !== appliedSearchString
  const hasFilters = draftSearch !== "" || appliedSearchString !== ""

  const applyAllFilters = () => {
    // Volta pra página 1: aplicar um recorte novo estando na página 3 cai num
    // vazio que parece "não tenho nenhuma obra assim" e é só paginação.
    const next = new URLSearchParams(draftSearch)
    next.delete("page")
    const qs = next.toString()
    startTransition(() => router.replace(qs ? `/catalog?${qs}` : "/catalog"))
  }
  // "Limpar" é imediato: zera o rascunho E navega, sem exigir "Aplicar filtros".
  const clearAll = () => {
    setDraftSearch("")
    startTransition(() => router.replace("/catalog"))
  }

  // Search
  const currentSearch = searchParams.get("search") ?? ""

  // Sort
  const rawSort = searchParams.get("sort") ?? "expected_score:desc"
  const [sortField, sortDir] = (() => {
    const [f, d] = rawSort.split(":")
    const validField = ALL_SORTABLE_FIELDS.some((x) => x.value === f) ? f : "expected_score"
    return [validField, d === "asc" ? "asc" : "desc"] as const
  })()
  const setSort = (field: string, dir: "asc" | "desc") =>
    updateParams({ sort: `${field}:${dir}` })

  // Multi-select helpers
  const toggleCsv = (key: string, item: string) => {
    const set = csvSet(searchParams, key)
    if (set.has(item)) set.delete(item)
    else set.add(item)
    updateParams({ [key]: set.size === 0 ? null : [...set].join(",") })
  }

  const visiblePublicationStatuses = useMemo(
    () => dedupeStatusOptions(publicationStatuses),
    [publicationStatuses]
  )
  const visiblePersonalStatuses = useMemo(
    () => dedupeStatusOptions(personalStatuses),
    [personalStatuses]
  )

  const pubStatusParam = searchParams.get("pub_status")
  const isAllPub = pubStatusParam === "all"
  const selectedPubStatuses = isAllPub
    ? new Set<string>(visiblePublicationStatuses.map((s) => s.status))
    : pubStatusParam != null
      ? csvSet(searchParams, "pub_status")
      : new Set<string>()
  const togglePubStatus = (status: string) => {
    const next = new Set(selectedPubStatuses)
    if (next.has(status)) next.delete(status)
    else next.add(status)
    if (next.size === 0) updateParams({ pub_status: null })
    else if (
      next.size === visiblePublicationStatuses.length &&
      visiblePublicationStatuses.every((s) => next.has(s.status))
    ) {
      updateParams({ pub_status: "all" })
    } else {
      updateParams({ pub_status: [...next].join(",") })
    }
  }

  const perStatusParam = searchParams.get("per_status")
  const isAllPer = perStatusParam === "all"
  const selectedPerStatuses = isAllPer
    ? new Set<string>(visiblePersonalStatuses.map((s) => s.status))
    : perStatusParam != null
      ? csvSet(searchParams, "per_status")
      : new Set<string>()
  const togglePerStatus = (status: string) => {
    const next = new Set(selectedPerStatuses)
    if (next.has(status)) next.delete(status)
    else next.add(status)
    if (next.size === 0) updateParams({ per_status: null })
    else if (
      next.size === visiblePersonalStatuses.length &&
      visiblePersonalStatuses.every((s) => next.has(s.status))
    ) {
      updateParams({ per_status: "all" })
    } else {
      updateParams({ per_status: [...next].join(",") })
    }
  }

  const selectedSynopsisQ = csvSet(searchParams, "synopsis_q")

  const selectedGenreAny = csvSet(searchParams, "genres_any")
  const selectedTagAny = csvSet(searchParams, "tags_any")
  const adultParam = searchParams.get("adult")
  const adultMode: "all" | "hide" | "only" =
    adultParam === "hide" ? "hide" : adultParam === "only" ? "only" : "all"
  /**
   * 🔴 CRITERION_SLUGS, não VISIBLE: um preset antigo pode trazer `min_fantasy_nobility` na URL,
   * e o parser do servidor continua aplicando. Contar só os visíveis faria o filtro do legado
   * cortar obras SEM aparecer no contador — filtro invisível é o "erro que produz resultado".
   */
  const criterionRangeCount = CRITERION_SLUGS.filter(
    (slug) => searchParams.get(`min_${slug}`) || searchParams.get(`max_${slug}`),
  ).length
  // Modo dos níveis: os limiares da v32 o servidor ignora; quem conta é o filtro por nível.
  void criterionRangeCount
  const levelFilters = parseLevelFilters((k) => searchParams.get(k))
  const levelFilterCount = levelFilters.length
  const attributesTabCount = levelFilterCount + (parseLevelsStatus((k) => searchParams.get(k)) ? 1 : 0)

  // Active filter chips
  const activeChips: Array<{ key: string; label: string; onRemove: () => void }> = []
  if (currentSearch.trim()) {
    activeChips.push({
      key: "search",
      label: `Busca: "${currentSearch.trim()}"`,
      onRemove: () => updateParams({ search: null }),
    })
  }
  const pushRange = (key: string, label: string, minKey: string, maxKey: string) => {
    const min = searchParams.get(minKey)
    const max = searchParams.get(maxKey)
    if (!min && !max) return
    const suffix = min && max ? `${min} – ${max}` : min ? `≥ ${min}` : `≤ ${max}`
    activeChips.push({
      key,
      label: `${label}: ${suffix}`,
      onRemove: () => updateParams({ [minKey]: null, [maxKey]: null }),
    })
  }
  pushRange("chapters", LABELS.chapters_total.short, "min_chapters", "max_chapters")
  pushRange("expected", LABELS.expected_score.full, "min_expected", "max_expected")
  pushRange("chance", CHANCE_LABELS.full, "min_chance", "max_chance")
  pushRange("fit", LABELS.personal_fit.full, "min_fit", "max_fit")
  pushRange("platform", LABELS.platform_avg.full, "min_platform_avg", "max_platform_avg")
  pushRange("votes", LABELS.total_votes.full, "min_votes", "max_votes")
  // Idem: o CHIP de filtro ativo cobre o legado, senão um preset antigo filtra em silêncio.
  // "Avaliação dos atributos" (coluna "Atrib."): só as avaliadas ou só as pendentes.
  {
    const st = parseLevelsStatus((k) => searchParams.get(k))
    if (st)
      activeChips.push({
        key: "atrib",
        label: st === "pending" ? "Atributos: só as pendentes" : "Atributos: só as avaliadas",
        onRemove: () => updateParams({ [LEVELS_STATUS_PARAM]: null }),
      })
  }
  // Níveis (mig 233): um chip por atributo filtrado.
  for (const f of levelFilters) {
    activeChips.push({
      key: `nv-${f.attribute}`,
      label: describeLevelFilter(f),
      onRemove: () => updateParams({ [`${LEVEL_FILTER_PARAM_PREFIX}${f.attribute}`]: null }),
    })
  }
  for (const slug of [] as string[]) {
    // v32: desligado no modo dos níveis (o servidor ignora `min_<slug>`).
    pushRange(`crit-${slug}`, CRITERION_LABELS[slug] ?? slug, `min_${slug}`, `max_${slug}`)
  }
  if (isAllPub) {
    activeChips.push({ key: "pub-all", label: "Publicação: Todos", onRemove: () => updateParams({ pub_status: null }) })
  } else {
    selectedPubStatuses.forEach((s) => activeChips.push({
      key: `pub-${s}`, label: `Publicação: ${s}`, onRemove: () => togglePubStatus(s),
    }))
  }
  if (isAllPer) {
    activeChips.push({ key: "per-all", label: "Status: Todos", onRemove: () => updateParams({ per_status: null }) })
  } else {
    selectedPerStatuses.forEach((s) => activeChips.push({
      key: `per-${s}`, label: `Status: ${s}`, onRemove: () => togglePerStatus(s),
    }))
  }
  selectedSynopsisQ.forEach((q) => activeChips.push({
    key: `syn-${q}`, label: `Sinopse: ${q}`, onRemove: () => toggleCsv("synopsis_q", q),
  }))
  if (searchParams.get("rated") === "1") {
    activeChips.push({ key: "rated", label: "Só avaliadas", onRemove: () => updateParams({ rated: null }) })
  }
  if (searchParams.get("only_scored") === "1") {
    activeChips.push({
      key: "only_scored",
      label: `Só com ${LABELS.expected_score.full}`,
      onRemove: () => updateParams({ only_scored: null }),
    })
  }
  if (searchParams.get("no_score") === "1") {
    activeChips.push({
      key: "no_score",
      label: `Só sem ${LABELS.expected_score.full}`,
      onRemove: () => updateParams({ no_score: null }),
    })
  }
  if (searchParams.get("fav") === "1") {
    activeChips.push({ key: "fav", label: "Só favoritas", onRemove: () => updateParams({ fav: null }) })
  }
  if (searchParams.get("archived") === "1") {
    activeChips.push({ key: "archived", label: "Incluindo arquivadas", onRemove: () => updateParams({ archived: null }) })
  }
  if (adultMode !== "all") {
    activeChips.push({
      key: "adult",
      label: adultMode === "only" ? "Só 18+" : "Ocultando 18+",
      onRemove: () => updateParams({ adult: null }),
    })
  }
  selectedGenreAny.forEach((g) => activeChips.push({
    key: `genre-${g}`, label: `Gênero: ${g}`, onRemove: () => {
      const next = new Set(selectedGenreAny)
      next.delete(g)
      updateParams({ genres_any: next.size === 0 ? null : [...next].join(",") })
    },
  }))
  const tagNameBySlug = new Map(availableTags.map((t) => [t.slug, t.name]))
  selectedTagAny.forEach((slug) => activeChips.push({
    key: `tag-${slug}`, label: `Tag: ${tagNameBySlug.get(slug) ?? slug}`, onRemove: () => {
      const next = new Set(selectedTagAny)
      next.delete(slug)
      updateParams({ tags_any: next.size === 0 ? null : [...next].join(",") })
    },
  }))

  const activeFilterLabel =
    activeChips.length === 1 ? "1 seleção" : `${activeChips.length} seleções`

  return (
    <div className="rounded-xl border border-border/70 bg-card/58 p-4 shadow-sm shadow-black/5 backdrop-blur">
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <CollapseIconTrigger
            onToggle={toggleCollapsed}
            className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary hover:bg-primary/20"
          >
            <Filter className="h-4 w-4" />
          </CollapseIconTrigger>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">
                <CollapseTitleTrigger collapsed={collapsed} onToggle={toggleCollapsed}>
                  Filtros
                </CollapseTitleTrigger>
              </h2>
              {activeChips.length > 0 && (
                <span className="rounded-full border border-border/70 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {activeFilterLabel}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Ajuste os critérios e aplique quando terminar.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          {!collapsed && (
            <Button size="sm" onClick={applyAllFilters} disabled={!filtersDirty}>
              Aplicar filtros
            </Button>
          )}
          {!collapsed && hasFilters && (
            <Button variant="ghost" size="sm" onClick={clearAll}>
              <X className="mr-1 h-3.5 w-3.5" />
              Limpar
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Mostrar filtros" : "Ocultar filtros"}
            title={collapsed ? "Mostrar filtros" : "Ocultar filtros"}
          >
            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {!collapsed && (
        <>
      {/* Busca + Ordenação */}
      <div className="mb-3 grid gap-3 md:grid-cols-[2fr_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor="title-filter-search" className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Busca por título
          </Label>
          <SearchInputWithHistory
            value={currentSearch}
            onChange={(v) => {
              updateParams({ search: v || null })
              applySearchLive(v)
            }}
            onSubmit={(term) => {
              updateParams({ search: term || null })
              applySearchNow(term)
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Ordenação
          </Label>
          <div className="flex items-center gap-2">
            <Select value={sortField} onValueChange={(v) => setSort(v, sortDir)}>
              <SelectTrigger className="h-9 flex-1 text-sm">
                <SelectValue>
                  {selectedOptionLabel([...SORTABLE_FIELDS, ...CRITERION_SORT_FIELDS], sortField)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel className="text-[10px] uppercase tracking-wider">
                    Notas e metadados
                  </SelectLabel>
                  {SORTABLE_FIELDS.map((f) => (
                    <SelectItem key={f.value} value={f.value} className="text-sm">
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel className="text-[10px] uppercase tracking-wider">
                    Atributos
                  </SelectLabel>
                  {CRITERION_SORT_FIELDS.map((f) => (
                    <SelectItem key={f.value} value={f.value} className="text-sm">
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <button
              type="button"
              onClick={() => setSort(sortField, sortDir === "desc" ? "asc" : "desc")}
              className="flex items-center gap-1 h-9 px-2.5 rounded-md border text-xs hover:bg-muted transition-colors shrink-0"
              title={sortDir === "desc" ? "Decrescente" : "Crescente"}
            >
              {sortDir === "desc"
                ? <><ArrowDown className="h-3 w-3" /><span>Dec</span></>
                : <><ArrowUp className="h-3 w-3" /><span>Cre</span></>}
            </button>
          </div>
        </div>
      </div>

      {/* Filtros avançados (aba única) */}
      <div className="flex justify-end">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9"
          onClick={() => setTabsExpanded((prev) => !prev)}
          aria-expanded={tabsExpanded}
        >
          {tabsExpanded ? "Ocultar filtros" : "Filtros avançados"}
          <ChevronDown
            className={cn("ml-1 h-3.5 w-3.5 transition-transform", tabsExpanded && "rotate-180")}
          />
        </Button>
      </div>

      {tabsExpanded && (
        <Tabs defaultValue="geral" className="mt-3 space-y-3">
          <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 bg-muted/60 p-1">
            <TabsTrigger value="geral" className="h-9 min-w-20 flex-none text-sm data-[state=active]:bg-card/85 data-[state=active]:shadow-sm xl:min-w-0 xl:flex-1">
              Geral
            </TabsTrigger>
            {/* "Atributos", não "Notas": aqui a pergunta é que TIPO de obra é, não
                se a nota passa de um limiar — essa é a do /ranking. */}
            <TabsTrigger value="atributos" className="h-9 min-w-20 flex-none gap-1.5 text-sm data-[state=active]:bg-card/85 data-[state=active]:shadow-sm xl:min-w-0 xl:flex-1">
              Atributos
              {attributesTabCount > 0 && (
                <Badge className="h-4 px-1.5 text-[10px] tabular-nums">{attributesTabCount}</Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="generos" className="h-9 min-w-20 flex-none gap-1.5 text-sm data-[state=active]:bg-card/85 data-[state=active]:shadow-sm xl:min-w-0 xl:flex-1">
              Gêneros e Tags
              {selectedGenreAny.size + selectedTagAny.size > 0 && (
                <Badge className="h-4 px-1.5 text-[10px] tabular-nums">
                  {selectedGenreAny.size + selectedTagAny.size}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="geral" className="space-y-3">
          {/* Recortes booleanos + conteúdo 18+ em cards separados */}
          <div className="grid gap-3 sm:grid-cols-2">
            <FilterCard title="O que mostrar">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <ToggleChip
                  label="⭐ Só avaliadas"
                  tone="positive"
                  active={searchParams.get("rated") === "1"}
                  onClick={() =>
                    updateParams({ rated: searchParams.get("rated") === "1" ? null : "1" })
                  }
                  tooltip="Só obras com nota pessoal sua — as que treinaram o modelo. Ligar isto também mostra as já terminadas e abandonadas."
                />
                <ToggleChip
                  label={`🎯 Só com ${LABELS.expected_score.short}`}
                  active={searchParams.get("only_scored") === "1"}
                  // Os dois recortes de Nota Prevista são mutuamente exclusivos:
                  // ligados juntos a lista seria SEMPRE vazia, e o usuário leria
                  // isso como "não tenho nenhuma obra" em vez de "filtro impossível".
                  onClick={() =>
                    updateParams(
                      searchParams.get("only_scored") === "1"
                        ? { only_scored: null }
                        : { only_scored: "1", no_score: null },
                    )
                  }
                  tooltip="Esconde obras sem Nota Prevista (as que ainda não têm os 9 atributos de IA)."
                />
                <ToggleChip
                  label={`🚫 Só sem ${LABELS.expected_score.short}`}
                  active={searchParams.get("no_score") === "1"}
                  onClick={() =>
                    updateParams(
                      searchParams.get("no_score") === "1"
                        ? { no_score: null }
                        : { no_score: "1", only_scored: null },
                    )
                  }
                  tooltip="Só obras SEM Nota Prevista — a fila do que ainda falta avaliar (sem os 9 atributos de IA)."
                />
                <ToggleChip
                  label="❤️ Só favoritas"
                  active={searchParams.get("fav") === "1"}
                  onClick={() => updateParams({ fav: searchParams.get("fav") === "1" ? null : "1" })}
                />
                <ToggleChip
                  label="📦 Incluir arquivadas"
                  active={searchParams.get("archived") === "1"}
                  onClick={() =>
                    updateParams({ archived: searchParams.get("archived") === "1" ? null : "1" })
                  }
                />
              </div>
            </FilterCard>

            <FilterCard title="Conteúdo 18+">
              <div
                title="Filtra pela classificação da obra (o mesmo selo 🔞 da página da obra), não pelas tags. 'Tudo' respeita sua preferência global."
              >
                <AdultContentSegment
                  value={adultMode}
                  onChange={(v) => updateParams({ adult: v === "all" ? null : v })}
                />
              </div>
            </FilterCard>
          </div>

          {/* Linha 1: Publicação + Status Pessoal (cards estreitos) */}
          <div className="grid gap-3 sm:grid-cols-2">
            <FilterCard
              title={`Publicação${isAllPub ? " (todos)" : selectedPubStatuses.size ? ` (${selectedPubStatuses.size})` : ""}`}
              action={
                <button
                  type="button"
                  onClick={() => updateParams({ pub_status: isAllPub ? null : "all" })}
                >
                  <Badge
                    variant={isAllPub ? "default" : "outline"}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-xs transition-transform hover:-translate-y-px"
                  >
                    Todos
                  </Badge>
                </button>
              }
            >
              <div className="flex flex-wrap gap-1.5">
                {visiblePublicationStatuses.map((s) => (
                  <StatusButton
                    key={`pub-${s.status}`}
                    option={s}
                    active={selectedPubStatuses.has(s.status)}
                    onClick={() => togglePubStatus(s.status)}
                  />
                ))}
              </div>
            </FilterCard>

            <FilterCard
              title={`Status Pessoal${isAllPer ? " (todos)" : selectedPerStatuses.size ? ` (${selectedPerStatuses.size})` : ""}`}
              action={
                <button
                  type="button"
                  onClick={() => updateParams({ per_status: isAllPer ? null : "all" })}
                >
                  <Badge
                    variant={isAllPer ? "default" : "outline"}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-xs transition-transform hover:-translate-y-px"
                  >
                    Todos
                  </Badge>
                </button>
              }
            >
              <div className="flex flex-wrap gap-1.5">
                {visiblePersonalStatuses.map((s) => (
                  <StatusButton
                    key={`per-${s.status}`}
                    option={s}
                    active={selectedPerStatuses.has(s.status)}
                    tooltip={getPersonalStatusDescription(s.status, s.comment)}
                    onClick={() => togglePerStatus(s.status)}
                  />
                ))}
              </div>
            </FilterCard>
          </div>

          {/* Linha 2: Interesse + Capítulos + Notas + Votos (tudo na mesma linha) */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-[1.4fr_0.7fr_1fr_1fr_1fr_1fr_1fr]">
            <FilterCard title={`Interesse${selectedSynopsisQ.size ? ` (${selectedSynopsisQ.size})` : ""}`}>
              <div className="grid grid-cols-4 gap-1.5">
                {SYNOPSIS_QUALITIES.map((q) => (
                  <button key={q} type="button" onClick={() => toggleCsv("synopsis_q", q)} className="w-full">
                    <Badge
                      variant={selectedSynopsisQ.has(q) ? "default" : "outline"}
                      className="flex w-full cursor-pointer items-center justify-center rounded-full px-2 py-1.5 text-sm"
                    >
                      {q}
                    </Badge>
                  </button>
                ))}
              </div>
            </FilterCard>

            <FilterCard title="Capítulos">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                <Input
                  type="number"
                  min={0}
                  placeholder="Mín"
                  className="h-9 min-w-0 px-2"
                  value={searchParams.get("min_chapters") ?? ""}
                  onChange={(e) => updateParams({ min_chapters: e.target.value || null })}
                />
                <span className="text-xs text-muted-foreground">-</span>
                <Input
                  type="number"
                  min={0}
                  placeholder="Máx"
                  className="h-9 min-w-0 px-2"
                  value={searchParams.get("max_chapters") ?? ""}
                  onChange={(e) => updateParams({ max_chapters: e.target.value || null })}
                />
              </div>
            </FilterCard>

            <ScoreRangeCard
              emoji="🎯"
              label={LABELS.expected_score.full}
              tooltip="Nota que o modelo prevê que você daria à obra (0–10)."
              minKey="min_expected"
              maxKey="max_expected"
              step={0.5}
              searchParams={searchParams}
              updateParams={updateParams}
            />
            <ScoreRangeCard
              emoji="💜"
              label={CHANCE_LABELS.full}
              tooltip={CHANCE_DESCRIPTION}
              minKey="min_chance"
              maxKey="max_chance"
              step={5}
              min={0}
              max={100}
              searchParams={searchParams}
              updateParams={updateParams}
            />
            <ScoreRangeCard
              emoji="🧭"
              label="Alinhamento"
              tooltip="Percentil de alinhamento com seu perfil de gosto (0–100). Top 25% = ≥ 75."
              minKey="min_fit"
              maxKey="max_fit"
              step={5}
              min={0}
              max={100}
              searchParams={searchParams}
              updateParams={updateParams}
            />
            <ScoreRangeCard
              emoji="🌐"
              label="Média externa"
              tooltip="Nota.M — média ponderada das plataformas externas (0–10)."
              minKey="min_platform_avg"
              maxKey="max_platform_avg"
              step={0.5}
              searchParams={searchParams}
              updateParams={updateParams}
            />
            <VotesRangeCard
              searchParams={searchParams}
              updateParams={updateParams}
            />
          </div>
          </TabsContent>

          {/* ==================== ATRIBUTOS ==================== */}
          <TabsContent value="atributos" className="space-y-3">
            {/* Mín/máx em PONTOS, e só. A lente relativa (limiar em σ contra a média
                do catálogo) mora no /ranking desde 2026-08-05: é lá que estão os
                presets salvos, o mood e a bússola — e era lá que a normalização
                fazia falta (o preset "Romance ≥ 7" devolvia 55% do acervo).
                /catalog é pra navegar; filtro literal é o certo aqui. */}
            {/* 🔴 Modo dos níveis (mig 233): os mín/máx em pontos da v32 saíram — filtro por nível, o mesmo
                do /ranking (um dono só: `lib/attributes/level-filters.ts`). */}
            <FilterCard title={`Atributos em níveis${levelFilterCount ? ` (${levelFilterCount})` : ""}`}>
              <LevelFilterControls searchParams={searchParams} updateParams={updateParams} />
            </FilterCard>
          </TabsContent>

          {/* ==================== GÊNEROS E TAGS ==================== */}
          <TabsContent value="generos" className="space-y-3">
            <FilterCard title={`Gênero${selectedGenreAny.size ? ` (${selectedGenreAny.size})` : ""}`}>
              {availableGenres.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nenhum gênero disponível</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {availableGenres.map((genre) => (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => toggleCsv("genres_any", genre)}
                    >
                      <Badge
                        variant={selectedGenreAny.has(genre) ? "default" : "outline"}
                        className="cursor-pointer rounded-full px-2.5 py-1 text-xs transition-transform hover:-translate-y-px"
                      >
                        {genre}
                      </Badge>
                    </button>
                  ))}
                </div>
              )}
            </FilterCard>

            <FilterCard title={`Tags${selectedTagAny.size ? ` (${selectedTagAny.size})` : ""}`}>
              <TagFilter
                selected={[...selectedTagAny]}
                onChange={(slugs) =>
                  updateParams({ tags_any: slugs.length ? slugs.join(",") : null })
                }
                availableTags={availableTags}
              />
            </FilterCard>
          </TabsContent>
        </Tabs>
      )}

      {/* Active chips */}
      {activeChips.length > 0 && (
        <div className="mt-3 border-t border-border/60 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Filtros ativos
            </span>
            {/* Mesmo componente do /ranking: o markup do chip estava DUPLICADO
                literalmente entre os dois arquivos, e mudar num só era como as duas
                páginas passavam a discordar sobre a mesma coisa. Aqui os chips ainda
                são um-por-valor (o /catalog não tem exclusão de status) — o componente
                trata isso como chip simples. */}
            <ActiveFilterChips
              chips={activeChips.map((chip) => ({
                key: chip.key,
                label: chip.label,
                onClear: chip.onRemove,
              }))}
            />
          </div>
        </div>
      )}
        </>
      )}
    </div>
  )
}
