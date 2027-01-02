"use client"

import { levelDegreeMap } from "@/lib/attributes/level-filters"
import { LevelCell } from "@/components/ranking/level-cell"
import { LEVEL_ATTRIBUTES } from "@/lib/attributes/levels"
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useRefresh } from "@/lib/use-refresh"
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  type ColumnDef,
  type ColumnSizingState,
} from "@tanstack/react-table"
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  ChevronUp,
  CircleMinus,
  ExternalLink,
  Heart,
  HeartOff,
  ImageOff,
  LayoutGrid,
  List,
  Minus,
  Pencil,
  Plus,
  Rows3,
  Settings2,
  Sparkles,
} from "lucide-react"
import { formatRelativeDate, formatFullDateTime } from "@/lib/date-utils"
import { LABELS } from "@/lib/constants/ui-labels"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { CRITERIA_INFO } from "@/lib/constants/criteria"
import { toast } from "sonner"
import type { CategoryScore, CriterionSlug, WorkWithRelations } from "@/types/domain"
import { CRITERION_SLUGS } from "@/types/domain"
import { cn, titleToSlug, readingProgressPercent } from "@/lib/utils"
import { coverCandidates } from "@/lib/work-derived"
import { CoverImage } from "@/components/ui/cover-image"
import { ScoreBadge, criterionCellClass, type ColumnThresholds, type ScoreColorThresholds, type CriterionRange, type AttrColorMode } from "@/components/ui/score-badge"
import { readAttrColorMode, subscribeAttrColorMode } from "@/lib/ui/attr-color-mode"
import {
  PersonalStatusBadge,
  PublicationStatusBadge,
} from "@/components/ui/status-badge"
import { WorkContentChip } from "@/components/ui/work-content-chip"
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { archiveWork, setFavoriteMany, toggleFavorite, unarchiveWork } from "@/server/actions/works"
import { useRerankSingleWork } from "@/components/ranking/use-rerank-single-work"
import { WorkTitleLink } from "@/components/titles/work-title-link"
import { FavoriteCell } from "@/components/titles/favorite-cell"
import { useIsAdmin, useCanWriteOwnState } from "@/components/layout/admin-context"
import { AddToGroupDialog } from "@/components/favorites/lists/add-to-group-dialog"
import { CompareSelectionBar } from "@/components/titles/selection-bar"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { addWorksToList, countSelectedWorksInFolders, removeWorksFromList } from "@/server/actions/lists"
import type { ListPickerOption, WorkGroupRef } from "@/server/queries/lists"
import { GroupCountCell } from "@/components/titles/group-count-cell"
import { AlignmentCell, ArtCell, ChanceCell, DecisionCell, ManualInterestCell, SynopsisPredictionCell } from "@/components/ranking/ranking-cells"
import { WorkAlignmentScoreCell } from "@/components/titles/work-alignment-cell"
import { computeDecisionScore } from "@/lib/calculations/decision"
import { CHANCE_LABELS } from "@/lib/calculations/forces"
import type { VerdictScale } from "@/lib/calculations/decision"
import { WorkCompareDrawer } from "@/components/titles/work-compare-drawer"
import { MoodRefineDialog } from "@/components/ranking/mood-refine-dialog"
import type { MoodPreviewWork } from "@/components/ranking/mood-preview"
import { filterMoodWorks } from "@/lib/calculations/mood-refine"
import { sortByMoodAdjusted, isMoodActive } from "@/lib/calculations/mood-refine"
import type { MoodRefine, MoodWork } from "@/lib/calculations/mood-refine"
import { MoodListButton } from "@/components/ranking/mood-list-button"
import { applyMoodToList, moodDimensionCount } from "@/lib/ranking/mood-list"
import { activeSortFieldFor, isSortFieldAvailable } from "@/lib/ranking/sort-basis"
import type { SortBasis } from "@/lib/ranking/sort-basis"
import { WorkHeatmapView } from "@/components/titles/work-heatmap-view"
import { WorkColumnPicker } from "@/components/titles/work-column-picker"
import { ResponsiveHeaderLabel, headerFormsFor } from "@/components/titles/responsive-header-label"
import {
  DEFAULT_COLUMN_WIDTHS,
  getConfiguredWorkColumns,
  getDefaultWorkColumnConfig,
  normalizeWorkColumnConfig,
  readWorkColumnConfig,
  subscribeWorkColumnConfig,
  writeWorkColumnConfig,
  type WorkColumnNamespace,
} from "@/components/titles/work-table-config"
import { isMixedEditionState } from "@/lib/editions/mixed-edition"
import { LevelsStatusCell } from "@/components/ranking/levels-status-cell"
import { WorkExpectedBadge } from "@/components/titles/work-expected-badge"
import { displayedExpected } from "@/lib/ranking/pre-levels-expected"

type ViewMode = "list" | "cards" | "heatmap"

// O namespace de VIEW é só uma chave de localStorage (string) — desacoplado do
// namespace de COLUNAS (WorkColumnNamespace). Assim a tela de lote pode ter um
// padrão/persistência de visualização próprios sem precisar de uma config de
// colunas dedicada.
function viewStorageKey(namespace: string): string {
  return `${namespace}_view_mode_v1`
}

function viewEventName(namespace: string): string {
  return `${namespace}-view-mode-change`
}

function readViewMode(namespace: string, defaultMode: ViewMode = "list"): ViewMode {
  if (typeof window === "undefined") return defaultMode
  const stored = window.localStorage.getItem(viewStorageKey(namespace))
  if (stored === "cards") return "cards"
  if (stored === "heatmap") return "heatmap"
  if (stored === "list") return "list"
  return defaultMode
}

function subscribeViewMode(namespace: string, onChange: () => void) {
  if (typeof window === "undefined") return () => {}
  const event = viewEventName(namespace)
  window.addEventListener(event, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(event, onChange)
    window.removeEventListener("storage", onChange)
  }
}

function writeViewMode(namespace: string, mode: ViewMode) {
  if (typeof window === "undefined") return
  window.localStorage.setItem(viewStorageKey(namespace), mode)
  window.dispatchEvent(new CustomEvent(viewEventName(namespace)))
}

interface WorkTableProps {
  works: WorkWithRelations[]
  total: number
  page: number
  pageSize: number
  searchQuery?: string
  scoreThresholds?: ColumnThresholds | null
  selectedCompareIds?: string[]
  namespace?: WorkColumnNamespace
  /** Namespace SÓ da visualização (lista/cards/heatmap). Default = `namespace`.
   * Permite uma tela (ex.: lote) ter view própria sem config de colunas dedicada. */
  viewNamespace?: string
  /** Visualização inicial quando nada foi salvo nesse `viewNamespace`. Default "list". */
  defaultViewMode?: ViewMode
  basePath?: string
  enableCompare?: boolean
  enableHeatmap?: boolean
  enableSelectAll?: boolean
  /** Repassado ao drawer de comparação pra liberar o "Desempatar com IA" (Pago). */
  isPaid?: boolean
  /** Faixas ideais por critério (perfil). Habilita o toggle de cor "Minha faixa". */
  criterionPrefs?: Record<string, CriterionRange>
  /** Grupos de destino pro "Adicionar a grupo" na barra de seleção (só /favorites).
   *  Quando presente, a barra ganha o botão de mover as obras selecionadas. */
  groups?: ListPickerOption[]
  /** O grupo que esta tabela está EXIBINDO — só numa página de grupo real (/favorites/<id>).
   *  Habilita "Remover do grupo" (lote + menu da linha). Ausente em /favorites/all e
   *  /favorites/ungrouped, que não são grupos: não há de onde remover. */
  currentGroup?: { id: string; name: string }
  /**
   * Régua do Veredito (`formula_config`, migration 193) — vem do servidor porque
   * descreve o CATÁLOGO. Ausente ⇒ o veredito não ajusta e a Prioridade é a Nota
   * Prevista, que é o lado seguro.
   */
  verdictScale?: VerdictScale | null
  /** work_id → grupos de favoritos a que a obra pertence, para a coluna "Grupos".
   *  Só /favorites passa; nas demais telas a coluna nasce oculta e a célula fica em "—". */
  groupsByWorkId?: Record<string, WorkGroupRef[]>
  /** A ordenação padrão da página (a mesma que ela passa à consulta e ao painel). */
  defaultSort?: string
  /** De onde vem a ordem de quem olha (`resolveSortBasis`). Ausente = tem modelo, e a tabela
   *  segue o `sort` da URL como sempre (o /catalog não converte nada). */
  sortBasis?: SortBasis
}

/**
 * `WorkWithRelations` → o shape que o cálculo do mood consome.
 *
 * 🔴 Dono único porque são TRÊS consumidores (lista, prévia do popup, ordem do
 * comparador). Enquanto cada um montava o objeto, bastava um esquecer o
 * `predicted_synopsis_quality` pra uma dimensão ficar neutra num lado só — sem
 * erro, com resultado plausível.
 */
function workToMoodWork(w: WorkWithRelations, verdictScale: VerdictScale | null): MoodWork {
  const cs = w.calculated_scores
  return {
    id: w.id,
    decisionScore: computeDecisionScore({
      expected: cs?.expected_score ?? null,
      alignment: cs?.alignment_score ?? null,
      confidence: (cs?.alignment_payload as { confidence?: number } | null)?.confidence ?? null,
      stale: Boolean((cs as { alignment_stale?: boolean | null } | null)?.alignment_stale),
      verdictScale,
    }),
    // Modo dos níveis: os atributos ORDENADOS em degraus (nunca a v32); pendente ⇒ dimensão neutra.
    scores: levelDegreeMap(w.attribute_levels) as Partial<Record<CriterionSlug, number | null>>,
    totalChapters: w.total_chapters ?? null,
    personalFit: cs?.personal_fit ?? null,
    totalVotes: cs?.total_votes ?? 0,
    synopsisQuality:
      (w as { synopsis_quality?: string | null }).synopsis_quality ??
      (w as { predicted_synopsis_quality?: string | null }).predicted_synopsis_quality ??
      null,
    artPercentile: cs?.art_percentile ?? null,
    publicationStatusId: w.publication_status_id ?? null,
    platformAvg: cs?.platform_avg ?? null,
    year: (w as { year?: number | null }).year ?? null,
    personalStatusId: w.personal_status_id ?? null,
  }
}

function scoreFor(work: WorkWithRelations, slug: string): number | null {
  const cs = (work.category_scores ?? []).find((c: CategoryScore) => c.criterion_slug === slug)
  return cs?.score != null ? Number(cs.score) : null
}

/**
 * Item de menu do re-rank por IA.
 *
 * Precisa ser COMPONENTE, e não um `onClick` inline como era: o re-rank agora
 * registra a tarefa no indicador global, e isso vem de um hook — que não roda
 * dentro de um handler. O ganho não é organização: no formato antigo o menu
 * fechava e a espera de ~14s (p90 47,9s) acontecia sem sinal nenhum na tela.
 */
function RerankMenuItem({ workId, workTitle }: { workId: string; workTitle: string }) {
  const { isPending, run } = useRerankSingleWork(workId, workTitle)
  return (
    <DropdownMenuItem
      disabled={isPending}
      onClick={(e) => {
        e.stopPropagation()
        void run()
      }}
    >
      <Sparkles className="h-4 w-4 mr-2" />
      {isPending ? "Avaliando…" : "Avaliar Veredito IA"}
    </DropdownMenuItem>
  )
}


/** Acha o ancestral rolável (overflow-y auto/scroll). No layout do app o scroller
 *  é o <main>, NÃO o window — por isso restaurar window.scrollY não funcionava. */
function findScrollContainer(start: HTMLElement | null): HTMLElement | null {
  let node: HTMLElement | null = start
  while (node && node !== document.body) {
    const overflowY = window.getComputedStyle(node).overflowY
    if (overflowY === "auto" || overflowY === "scroll") return node
    node = node.parentElement
  }
  return null
}

/**
 * Roda `mutate` (que dispara um re-render via setState) preservando a posição de
 * scroll do container rolável. `anchor` é qualquer elemento dentro do scroller.
 * Reaplica o scrollTop nos 2 próximos frames (cobre o commit do React + o settle
 * de layout); também trava o scroll síncrono se o browser mexer antes do rAF.
 */
function preserveScroll(anchor: HTMLElement | null, mutate: () => void) {
  const container = findScrollContainer(anchor)
  if (!container) {
    mutate()
    return
  }
  const top = container.scrollTop
  mutate()
  const restore = () => {
    if (container.scrollTop !== top) container.scrollTop = top
  }
  restore()
  requestAnimationFrame(() => {
    restore()
    requestAnimationFrame(restore)
  })
}

export function WorkTable({
  works,
  total,
  page,
  pageSize,
  searchQuery,
  scoreThresholds = null,
  selectedCompareIds = [],
  namespace = "titles",
  viewNamespace,
  defaultViewMode = "list",
  basePath = "/catalog",
  enableCompare = true,
  enableHeatmap = true,
  enableSelectAll = false,
  isPaid = true,
  criterionPrefs,
  groups,
  currentGroup,
  groupsByWorkId,
  verdictScale = null,
  defaultSort = "expected_score:desc",
  sortBasis = "expected",
}: WorkTableProps) {
  const router = useRouter()
  const refresh = useRefresh()
  const searchParams = useSearchParams()

  const resolvedViewNamespace = viewNamespace ?? namespace
  const storedViewMode = useSyncExternalStore(
    (onChange) => subscribeViewMode(resolvedViewNamespace, onChange),
    () => readViewMode(resolvedViewNamespace, defaultViewMode),
    () => defaultViewMode,
  )
  const viewMode: ViewMode = !enableHeatmap && storedViewMode === "heatmap" ? "list" : storedViewMode
  const setViewModePersisted = (mode: ViewMode) => writeViewMode(resolvedViewNamespace, mode)

  // Selection lives in client state to avoid a full Next.js server re-render
  // (which re-runs getRanking + getWorksByIds + …) on every checkbox click.
  // The URL is updated via history.replaceState so refresh/share still works.
  const [compareIds, setCompareIds] = useState<string[]>(selectedCompareIds)
  const selectedSet = useMemo(() => new Set(compareIds), [compareIds])
  const [drawerOpen, setDrawerOpen] = useState(false)
  // Refino por mood: "Comparar" abre primeiro o popup; a escolha (ou pular)
  // define o moodRefine passado ao drawer. Mesmo fluxo do /ranking.
  const [moodDialogOpen, setMoodDialogOpen] = useState(false)
  /**
   * De onde veio o refino ativo — ver o comentário homônimo no /ranking. O escopo
   * decide sobre QUAL conjunto as dimensões foram normalizadas, e é isso que
   * define se o comparador herda os valores ou recalcula.
   */
  const [moodScope, setMoodScope] = useState<"cluster" | "list">("cluster")
  /** Obras selecionadas, no shape do cálculo — alimentam a PRÉVIA do refino. */
  const moodPreviewWorks = useMemo<MoodPreviewWork[]>(() => {
    const byId = new Map(works.map((w) => [w.id, w]))
    const ids = moodScope === "list" ? works.map((w) => w.id) : compareIds
    return ids.flatMap((id) => {
      const w = byId.get(id)
      return w ? [{ ...workToMoodWork(w, verdictScale), title: w.title }] : []
    })
  }, [works, compareIds, moodScope, verdictScale])
  const [moodRefine, setMoodRefine] = useState<MoodRefine | null>(null)
  /**
   * A lista com o refino aplicado: exclusões tiram obras, o resto reordena pela
   * Prioridade ajustada. Sem refino de lista, é a ordem do servidor intacta.
   *
   * ⚠️ Só o refino de escopo LISTA mexe aqui. O aberto pelo "Comparar" continua
   * ordenando apenas a comparação — mudar isso faria a tabela se reorganizar
   * embaixo de quem só queria comparar cinco obras.
   */
  const listMood = moodScope === "list" ? moodRefine : null
  const moodList = useMemo(
    // Sem faixa ideal: a do perfil está na escala da v32 e não vale para os níveis.
    () => applyMoodToList(works.map((w) => workToMoodWork(w, verdictScale)), listMood, undefined),
    [works, listMood, verdictScale],
  )
  const displayWorks = useMemo(() => {
    if (!moodList.active) return works
    const byId = new Map(works.map((w) => [w.id, w]))
    return moodList.works.flatMap((m) => {
      const w = byId.get(m.id)
      return w ? [w] : []
    })
  }, [works, moodList])
  const hiddenByMood = moodList.active ? works.length - displayWorks.length : 0
  const moodCounts = moodDimensionCount(listMood)
  const openListMood = useCallback(() => {
    setMoodScope("list")
    setMoodDialogOpen(true)
  }, [])
  const clearListMood = useCallback(() => setMoodRefine(null), [])
  const [addGroupOpen, setAddGroupOpen] = useState(false)
  // Desfavoritar em lote passou a esvaziar as pastas (e refavoritar não desfaz), então quando
  // há obra em pasta a ação vira um "confirme": guarda quantas, pra dizer o que se perde.
  const [unfavConfirm, setUnfavConfirm] = useState<{ works: number; memberships: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const updateCompareIds = useCallback(
    (nextIds: string[]) => {
      setCompareIds(nextIds)
      if (typeof window === "undefined") return
      const params = new URLSearchParams(window.location.search)
      params.delete("compare")
      for (const id of nextIds) params.append("compare", id)
      const qs = params.toString()
      const url = qs ? `${basePath}?${qs}` : basePath
      // Preserva o `history.state` do Next (markers internos do App Router). Passar
      // `null` aqui apaga esses markers → o router trata como navegação externa e
      // dá um scrollIntoView na raiz da página (a tela "rola pra cima" na 1ª seleção).
      window.history.replaceState(window.history.state, "", url)
    },
    [basePath]
  )

  const toggleCompare = useCallback(
    (id: string) => {
      preserveScroll(rootRef.current, () => {
        if (selectedSet.has(id)) {
          updateCompareIds(compareIds.filter((x) => x !== id))
        } else {
          updateCompareIds([...compareIds, id])
        }
      })
    },
    [selectedSet, compareIds, updateCompareIds]
  )

  const clearCompare = useCallback(() => {
    preserveScroll(rootRef.current, () => {
      updateCompareIds([])
      setDrawerOpen(false)
      // ⚠️ Limpa o refino do CLUSTER (existe só para aquela comparação) e nunca o
      // da LISTA: desfazer a seleção não pode desfazer a reordenação da tela.
      // (Ler o escopo aqui, e não dentro de um updater de estado: efeito colateral
      // dentro do updater roda duas vezes no StrictMode.)
      if (moodScope !== "list") setMoodRefine(null)
    })
  }, [updateCompareIds, moodScope])

  // IDs na ordem do drawer: ordem visível da tabela por padrão. Com mood ativo,
  // reordena pela Prioridade ajustada (limitada ao MAE) — o mood define a ordem
  // INICIAL; o drag do usuário dentro do drawer sobrepõe depois.
  const drawerIds = useMemo(() => {
    const indexById = new Map(displayWorks.map((w, i) => [w.id, i]))
    const base = [...compareIds].sort(
      (a, b) =>
        (indexById.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (indexById.get(b) ?? Number.MAX_SAFE_INTEGER)
    )
    if (!moodRefine || !isMoodActive(moodRefine)) return base
    // 🔴 Refino de LISTA: `displayWorks` já está na ordem ajustada, calculada sobre
    // a lista inteira — e a ordenação acima acabou de herdá-la. Recalcular aqui,
    // sobre as poucas selecionadas, normalizaria noutro universo e daria outra ordem.
    if (moodScope === "list") return base
    const byId = new Map(works.map((w) => [w.id, w]))
    const moodWorks: MoodWork[] = base.flatMap((id) => {
      const w = byId.get(id)
      return w ? [workToMoodWork(w, verdictScale)] : []
    })
    return sortByMoodAdjusted(moodWorks, moodRefine, undefined).map((w) => w.id)
  }, [compareIds, works, displayWorks, moodRefine, moodScope, verdictScale])

  const allVisibleIds = useMemo(() => works.map((w) => w.id), [works])
  const allSelected =
    allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedSet.has(id))
  const someSelected = !allSelected && selectedSet.size > 0
  const selectAllVisible = useCallback(() => {
    preserveScroll(rootRef.current, () => updateCompareIds(allVisibleIds))
  }, [allVisibleIds, updateCompareIds])

  const favoriteSelectedIds = useMemo(
    () => works.filter((w) => selectedSet.has(w.id) && w.is_favorite).map((w) => w.id),
    [works, selectedSet]
  )

  const runBatchUnfavorite = useCallback(async () => {
    if (favoriteSelectedIds.length === 0) return
    const result = await setFavoriteMany(favoriteSelectedIds, false)
    if (result.error) {
      toast.error("Erro ao desfavoritar")
      return
    }
    const n = favoriteSelectedIds.length
    toast.success(`${n} obra${n !== 1 ? "s" : ""} desfavoritada${n !== 1 ? "s" : ""}`)
    updateCompareIds([])
    refresh()
  }, [favoriteSelectedIds, updateCompareIds, refresh])

  /** Desfavoritar em LOTE sempre confirma. A versão anterior só perguntava quando alguma
   *  selecionada estava em pasta — então fora de um grupo (em /catalog, /ranking e "Todos os
   *  favoritos") 20 favoritas sumiam num clique, sem pergunta. A consulta de pastas continua,
   *  mas agora decide o TEXTO do aviso, não se ele aparece. */
  const handleBatchUnfavorite = useCallback(async () => {
    if (favoriteSelectedIds.length === 0 || busy) return
    setBusy(true)
    try {
      const res = await countSelectedWorksInFolders(favoriteSelectedIds)
      const inFolders = "data" in res ? res.data : { works: 0, memberships: 0 }
      setUnfavConfirm(inFolders)
    } finally {
      setBusy(false)
    }
  }, [favoriteSelectedIds, busy])

  const handleAddedToGroup = useCallback(() => {
    updateCompareIds([])
    refresh()
  }, [updateCompareIds, refresh])

  /** Tira as selecionadas do grupo que a página está exibindo. NÃO desfavorita: elas caem no
   *  "Sem grupo", que é exatamente onde uma favorita sem pasta deve aparecer. */
  const handleRemoveFromGroup = useCallback(async () => {
    if (!currentGroup || compareIds.length === 0 || busy) return
    setBusy(true)
    const group = currentGroup
    const removedIds = [...compareIds]
    try {
      const res = await removeWorksFromList(group.id, removedIds)
      if ("error" in res) {
        toast.error(res.error)
        return
      }
      const n = res.data.count
      // O Desfazer é o que sustenta esta ação NÃO ser vermelha na barra: ela é reversível, e
      // agora em um clique. `addWorksToList` é o mesmo caminho do "Adicionar a grupo".
      toast.success(
        `${n} obra${n !== 1 ? "s" : ""} fora de “${group.name}”. Segue${n !== 1 ? "m" : ""} nos favoritos.`,
        {
          action: {
            label: "Desfazer",
            onClick: async () => {
              const undo = await addWorksToList(group.id, removedIds)
              if ("error" in undo) {
                toast.error(undo.error)
                return
              }
              toast.success(`De volta em “${group.name}”.`)
              refresh()
            },
          },
        }
      )
      updateCompareIds([])
      refresh()
    } finally {
      setBusy(false)
    }
  }, [currentGroup, compareIds, busy, updateCompareIds, refresh])

  const totalPages = Math.ceil(total / pageSize)

  return (
    <div className="space-y-3" ref={rootRef}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {total} obra{total !== 1 ? "s" : ""}
          {totalPages > 1 && (
            <span> · página {page} de {totalPages}</span>
          )}
        </p>
        <div className="flex items-center gap-2">
          {viewMode === "cards" && enableSelectAll && works.length > 0 && (
            // Lista/Heatmap selecionam via checkbox no cabeçalho da tabela — Cards não
            // tem cabeçalho, então precisa do próprio gatilho (mesmo padrão visual do
            // "Selecionar todos" dos cards compactos mobile, abaixo).
            <button
              type="button"
              onClick={() => (allSelected ? clearCompare() : selectAllVisible())}
              className="inline-flex items-center gap-2 rounded-md border border-border/70 bg-card/80 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-card hover:text-foreground"
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-4 shrink-0 place-content-center rounded-[4px] border border-input/90 bg-background/55 shadow-xs",
                  (allSelected || someSelected) && "border-primary bg-primary text-primary-foreground"
                )}
              >
                {allSelected ? (
                  <Check className="size-3.5" />
                ) : someSelected ? (
                  <Minus className="size-3.5" />
                ) : null}
              </span>
              {allSelected ? "Limpar seleção" : "Selecionar todos"}
            </button>
          )}
          <MoodListButton
            active={moodList.active}
            weights={moodCounts.weights}
            exclusions={moodCounts.exclusions}
            hiddenCount={hiddenByMood}
            onOpen={openListMood}
            onClear={clearListMood}
            disabled={works.length === 0}
            disabledTitle="Nada para refinar nesta lista."
          />
          {/* Modo dos níveis (mig 233): o alternador de cor "Catálogo / Minha faixa" pintava as notas da
              v32; as colunas de nível não têm cor por faixa, então ele saiu. */}
          {(viewMode === "list" || viewMode === "heatmap") && (
            <WorkColumnPicker namespace={namespace} />
          )}
          <ViewModeToggle value={viewMode} onChange={setViewModePersisted} enableHeatmap={enableHeatmap} />
        </div>
      </div>

      {works.length === 0 ? (
        <EmptyState searchQuery={searchQuery} />
      ) : viewMode === "cards" ? (
        <WorkCardsView
          works={displayWorks}
          scoreThresholds={scoreThresholds}
          selectedIds={selectedSet}
          onToggleSelect={toggleCompare}
          enableCompare={enableCompare}
        />
      ) : viewMode === "heatmap" ? (
        <WorkHeatmapView
          works={displayWorks}
          selectedIds={selectedSet}
          onToggleSelect={toggleCompare}
          namespace={namespace}
          enableCompare={enableCompare}
          enableSelectAll={enableSelectAll}
          allSelected={allSelected}
          someSelected={someSelected}
          onSelectAll={selectAllVisible}
          onClearAll={clearCompare}
          criterionPrefs={criterionPrefs}
          // O default de coluna do namespace "titles" foi escrito pra LISTA e
          // esconde os 9 critérios; herdado aqui, abria uma matriz de atributos
          // sem atributo nenhum.
          forceCriterionColumns={namespace === "titles"}
        />
      ) : (
        <WorkListView
          works={displayWorks}
          moodAdjustedById={moodList.active ? moodList.adjusted : null}
          verdictScale={verdictScale}
          searchParams={searchParams}
          router={router}
          scoreThresholds={scoreThresholds}
          selectedIds={selectedSet}
          onToggleSelect={toggleCompare}
          namespace={namespace}
          basePath={basePath}
          enableCompare={enableCompare}
          enableSelectAll={enableSelectAll}
          allSelected={allSelected}
          someSelected={someSelected}
          onSelectAll={selectAllVisible}
          onClearAll={clearCompare}
          criterionPrefs={criterionPrefs}
          currentGroup={currentGroup}
          groupsByWorkId={groupsByWorkId}
          defaultSort={defaultSort}
          sortBasis={sortBasis}
          isPaid={isPaid}
        />
      )}

      {totalPages > 1 && works.length > 0 && (
        <Pagination page={page} totalPages={totalPages} router={router} basePath={basePath} />
      )}

      {enableCompare && (
        <>
          <CompareSelectionBar
            count={compareIds.length}
            favoriteCount={favoriteSelectedIds.length}
            onOpen={() => {
              // 🔴 Com um refino de LISTA já aplicado, "Comparar" abre a comparação
              // DIRETO. Perguntar de novo seria pedir a mesma resposta duas vezes: a
              // pessoa acabou de dizer o que quer priorizar, a lista inteira já está
              // ordenada por isso, e o drawer herda essa ordem e esses valores
              // (`moodAdjustedById`). O popup segue existindo para quem NÃO refinou —
              // aí ele ainda é a única chance de desempatar antes de comparar.
              if (moodList.active) {
                setDrawerOpen(true)
                return
              }
              setMoodScope("cluster")
              setMoodDialogOpen(true)
            }}
            onClear={clearCompare}
            onUnfavorite={handleBatchUnfavorite}
            onAddToGroup={groups ? () => setAddGroupOpen(true) : undefined}
            onRemoveFromGroup={currentGroup ? handleRemoveFromGroup : undefined}
            busy={busy}
          />

          <ConfirmDialog
            open={unfavConfirm != null}
            onOpenChange={(o) => !o && setUnfavConfirm(null)}
            title={`Desfavoritar ${favoriteSelectedIds.length} obra${favoriteSelectedIds.length !== 1 ? "s" : ""}?`}
            description={
              unfavConfirm == null
                ? undefined
                : unfavConfirm.works > 0
                  ? `${unfavConfirm.works} dela${unfavConfirm.works !== 1 ? "s" : ""} está${unfavConfirm.works !== 1 ? "ão" : ""} em ${unfavConfirm.memberships} grupo${unfavConfirm.memberships !== 1 ? "s" : ""} e vai sair de todos. Refavoritar depois NÃO devolve a obra ao grupo.`
                  : "Elas saem dos seus favoritos. Pra voltar, é uma a uma."
            }
            confirmText="Desfavoritar"
            onConfirm={async () => {
              setUnfavConfirm(null)
              await runBatchUnfavorite()
            }}
          />

          {groups && (
            <AddToGroupDialog
              open={addGroupOpen}
              onOpenChange={setAddGroupOpen}
              workIds={compareIds}
              groups={groups}
              onDone={handleAddedToGroup}
            />
          )}

          <WorkCompareDrawer
            open={drawerOpen}
            onOpenChange={setDrawerOpen}
            ids={drawerIds}
            moodRefine={moodRefine}
            // 🔴 Refino de lista: valores já calculados sobre a lista inteira. Sem
            // isto o drawer recalcularia sobre as selecionadas — outro universo de
            // normalização, outra ordem, mesma pergunta.
            moodAdjustedById={moodScope === "list" ? moodList.adjusted : null}
            onClear={clearCompare}
            onRemoveId={(id) =>
              updateCompareIds(compareIds.filter((x) => x !== id))
            }
            scoreThresholds={scoreThresholds}
            criterionPrefs={criterionPrefs}
            isPaid={isPaid}
          />

        </>
      )}

      {/* ⚠️ FORA do `enableCompare`: refinar a lista é uma ação de LEITURA e não
          depende de a comparação estar habilitada nesta tela. O mesmo popup
          responde às duas perguntas — o `scope` só troca os textos. */}
      <MoodRefineDialog
        works={moodPreviewWorks}
        ranges={undefined}
        open={moodDialogOpen}
        onOpenChange={setMoodDialogOpen}
        workCount={moodScope === "list" ? works.length : compareIds.length}
        scope={moodScope}
        initialMood={listMood}
        onApply={(mood) => {
          setMoodRefine(mood)
          setMoodDialogOpen(false)
          if (moodScope === "list") return
          // As exclusões tiram a obra da comparação, não só da prévia — senão a
          // prévia promete 3 obras e o drawer abre com 5.
          if (mood.exclude?.length) {
            updateCompareIds(filterMoodWorks(moodPreviewWorks, mood).map((w) => w.id))
          }
          setDrawerOpen(true)
        }}
        onSkip={() => {
          setMoodRefine(null)
          setMoodDialogOpen(false)
          if (moodScope !== "list") setDrawerOpen(true)
        }}
        // Modo dos níveis: a faixa ideal do perfil (escala da v32) não entra no refino — nada a anunciar.
        hasRanges={false}
      />
    </div>
  )
}

function ViewModeToggle({
  value,
  onChange,
  enableHeatmap = true,
}: {
  value: ViewMode
  onChange: (mode: ViewMode) => void
  enableHeatmap?: boolean
}) {
  return (
    <div className="inline-flex items-center rounded-md border border-border/70 bg-background/60 p-0.5">
      <ViewButton
        active={value === "list"}
        onClick={() => onChange("list")}
        ariaLabel="Visualizar em lista"
        icon={<List className="h-3.5 w-3.5" />}
        label="Lista"
      />
      <ViewButton
        active={value === "cards"}
        onClick={() => onChange("cards")}
        ariaLabel="Visualizar em cards"
        icon={<LayoutGrid className="h-3.5 w-3.5" />}
        label="Cards"
      />
      {enableHeatmap && (
        <ViewButton
          active={value === "heatmap"}
          onClick={() => onChange("heatmap")}
          ariaLabel="Visualizar em heatmap"
          icon={<Rows3 className="h-3.5 w-3.5" />}
          label="Heatmap"
        />
      )}
    </div>
  )
}

function ViewButton({
  active,
  onClick,
  ariaLabel,
  icon,
  label,
}: {
  active: boolean
  onClick: () => void
  ariaLabel: string
  icon: React.ReactNode
  label: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={active}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium transition-colors",
        active ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
      )}
    >
      {icon}
      {label}
    </button>
  )
}

function EmptyState({ searchQuery }: { searchQuery?: string }) {
  const searchedTitle = searchQuery?.trim()
  // Stopgap multi-user: adicionar obra é do dono do catálogo → some pra não-admin.
  const isAdmin = useIsAdmin()

  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border/70 bg-card/80 px-4 py-16 text-center text-sm text-muted-foreground shadow-sm">
      <div>
        <p className="font-medium text-foreground">Nenhuma obra encontrada</p>
        {searchedTitle ? (
          <p className="mt-1">
            Não há nenhum título cadastrado para &quot;{searchedTitle}&quot;.
          </p>
        ) : (
          <p className="mt-1">Ajuste os filtros ou adicione uma nova obra.</p>
        )}
      </div>
      {searchedTitle && isAdmin && (
        <Button asChild size="sm">
          <Link href={`/catalog/new?title=${encodeURIComponent(searchedTitle)}`}>
            <Plus className="h-4 w-4" />
            Adicionar &quot;{searchedTitle}&quot;
          </Link>
        </Button>
      )}
    </div>
  )
}

function WorkCardsView({
  works,
  scoreThresholds,
  selectedIds,
  onToggleSelect,
  enableCompare = true,
}: {
  works: WorkWithRelations[]
  scoreThresholds: ColumnThresholds | null
  selectedIds: Set<string>
  onToggleSelect: (id: string) => void
  enableCompare?: boolean
}) {
  // Com seleção ativa a grade entra em "modo seleção": os checks saem do hover (num toque não
  // existe hover, e numa varredura rápida a grade não dizia que dá pra selecionar) e o card
  // inteiro passa a alternar em vez de navegar — a mira de 20px no canto da capa era o atrito.
  const selectionActive = selectedIds.size > 0

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
      {works.map((work) => {
        const slug = titleToSlug(work.title)
        // Candidatas, não a primária: `work_covers` já vem inteiro para o cliente
        // nesta tabela, então o fallback custa ZERO payload aqui.
        const coverUrls = coverCandidates(work.work_covers)
        // A Prevista viva ou, na obra pendente, a ANTERIOR (marcada) — `displayedExpected` decide.
        const expectedScore = displayedExpected(work).score
        const isSelected = selectedIds.has(work.id)

        return (
          <div key={work.id} className="group relative">
            {enableCompare && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onToggleSelect(work.id)
                }}
                role="checkbox"
                aria-checked={isSelected}
                aria-label={isSelected ? "Remover da comparação" : "Adicionar à comparação"}
                className={cn(
                  "absolute left-1.5 top-1.5 z-10 flex size-6 items-center justify-center rounded-md border backdrop-blur transition-opacity",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground opacity-100"
                    : cn(
                        // Fica SOBRE a capa, então o contraste vem de preto/branco — token de
                        // tema aqui sumiria na metade das capas.
                        "border-white/40 bg-black/45 text-white/90",
                        selectionActive
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      )
                )}
              >
                {isSelected && (
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none">
                    <path
                      d="M3.5 8.5l3 3 6-7"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </button>
            )}

            <Link
              href={`/catalog/${slug}`}
              onClick={(e) => {
                if (!enableCompare || !selectionActive) return
                // Cmd/Ctrl/Shift+clique continua abrindo a obra (nova aba/janela): no modo
                // seleção o clique simples alterna, mas tirar a rota de fuga do link seria
                // quebrar um gesto do navegador.
                if (e.metaKey || e.ctrlKey || e.shiftKey) return
                e.preventDefault()
                onToggleSelect(work.id)
              }}
              className="flex flex-col gap-2 text-left transition-transform hover:-translate-y-0.5 focus-visible:-translate-y-0.5 focus-visible:outline-none"
            >
              <div
                className={cn(
                  "relative aspect-[2/3] overflow-hidden rounded-lg border bg-muted/40 shadow-sm transition-shadow",
                  // Moldura SÓLIDA: a versão anterior (borda 70% + anel 30%) desaparecia sobre
                  // capa clara e saturada, e era o único sinal de que a obra estava selecionada.
                  isSelected
                    ? "border-transparent ring-[3px] ring-primary shadow-md shadow-primary/25"
                    : "border-border/65 shadow-black/10 group-hover:border-primary/40 group-hover:shadow-md group-hover:shadow-primary/15"
                )}
              >
                {coverUrls.length > 0 ? (
                  <CoverImage
                    urls={coverUrls}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                    <ImageOff className="size-7 opacity-40" />
                  </div>
                )}
                {expectedScore != null && (
                  <div className="absolute right-1.5 top-1.5">
                    <WorkExpectedBadge work={work} thresholds={scoreThresholds?.expected} />
                  </div>
                )}
                {/* Card estreito (2 col no celular, 7 col no 2xl) não comporta os 3 chips por
                    extenso: o Badge é `shrink-0 whitespace-nowrap`, então o excedente sumia no
                    `overflow-hidden` da capa — e o cortado era sempre o último, o status pessoal.
                    Mesmo tratamento dos cards do /ranking: código curto + símbolo a 10px. O
                    `flex-wrap` é rede de segurança pra rótulo novo mais longo. */}
                <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-end gap-1 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-1.5">
                  <WorkContentChip isAdult={work.is_adult} isMixed={isMixedEditionState(work.edition_state)} className="px-1.5 py-0 text-[10px]" />
                  <PublicationStatusBadge
                    statusId={work.publication_status_id}
                    compact
                    className="px-1.5 py-0 text-[10px]"
                    hiatusKind={work.hiatus_kind ?? null} hiatusKindConfidence={work.hiatus_kind_confidence ?? null} publicationStatusNote={work.publication_status_note ?? null}
                  />
                  <PersonalStatusBadge
                    statusId={work.personal_status_id}
                    iconOnly
                    className="px-1.5 py-0 text-[10px]"
                  />
                </div>
              </div>
              {/* Segundo sinal FORA da capa: lá dentro já disputam nota, 18+, status e a arte. */}
              <div className={cn(isSelected ? "rounded-md bg-primary/15 px-1.5 py-1" : "px-0.5")}>
                <p
                  className={cn(
                    "line-clamp-2 text-xs font-semibold leading-snug",
                    isSelected ? "text-primary" : "text-foreground group-hover:text-primary"
                  )}
                >
                  {work.title}
                </p>
                {(work.chapters_read != null || work.total_chapters != null) && (
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {(() => {
                      const pct = readingProgressPercent(work.chapters_read, work.total_chapters)
                      const base = `Caps ${work.chapters_read ?? "?"}/${work.total_chapters ?? "?"}`
                      return pct != null ? `${base} · ${pct}%` : base
                    })()}
                  </p>
                )}
              </div>
            </Link>
          </div>
        )
      })}
    </div>
  )
}

function WorkListView({
  works,
  moodAdjustedById = null,
  verdictScale = null,
  searchParams,
  router,
  scoreThresholds,
  selectedIds,
  onToggleSelect,
  namespace = "titles",
  basePath = "/catalog",
  enableCompare = true,
  enableSelectAll = false,
  allSelected = false,
  someSelected = false,
  onSelectAll,
  onClearAll,
  criterionPrefs,
  currentGroup,
  groupsByWorkId,
  defaultSort = "expected_score:desc",
  sortBasis = "expected",
  isPaid,
}: {
  works: WorkWithRelations[]
  /**
   * Libera o re-rank por obra na coluna do Veredito ("Rankear" e o ⟳ de desatualizado). Obrigatório:
   * com padrão, a lista oferecia o botão sem saber se a conta pode pagar.
   */
  isPaid: boolean
  /**
   * Prioridade ajustada pelo refino de lista. Quando presente, é ela que a coluna
   * imprime — a lista está ORDENADA por este número, e mostrar a base enquanto se
   * ordena pelo ajustado é a invariante "quem ordena vê o mesmo número da tela".
   */
  moodAdjustedById?: Map<string, number | null> | null
  /** Régua do Veredito — a MESMA do servidor, senão a célula mostra outra conta. */
  verdictScale?: VerdictScale | null
  searchParams: ReturnType<typeof useSearchParams>
  router: ReturnType<typeof useRouter>
  scoreThresholds: ColumnThresholds | null
  selectedIds: Set<string>
  onToggleSelect: (id: string) => void
  namespace?: WorkColumnNamespace
  enableCompare?: boolean
  basePath?: string
  enableSelectAll?: boolean
  allSelected?: boolean
  someSelected?: boolean
  onSelectAll?: () => void
  onClearAll?: () => void
  criterionPrefs?: Record<string, CriterionRange>
  currentGroup?: { id: string; name: string }
  groupsByWorkId?: Record<string, WorkGroupRef[]>
  defaultSort?: string
  sortBasis?: SortBasis
}) {
  const refresh = useRefresh()
  // Stopgap multi-user: o menu "Gerenciar obra" (editar/favoritar/arquivar) muta o
  // catálogo compartilhado → só o dono. Usuário logado não vê a coluna de ações.
  const isAdmin = useIsAdmin()
  // ...exceto "Remover deste grupo": o grupo é DELE (mig 149) e a action é gateada por
  // `own_state`. Por isso a coluna passa a existir também pra não-admin dentro de um grupo —
  // com só esse item dentro.
  const canWriteOwnState = useCanWriteOwnState()
  const canRemoveFromGroup = currentGroup != null && canWriteOwnState
  const colorMode = useSyncExternalStore(subscribeAttrColorMode, readAttrColorMode, () => "catalog" as const)
  const columnConfig = useSyncExternalStore(
    (onChange) => subscribeWorkColumnConfig(onChange, namespace),
    () => readWorkColumnConfig(namespace),
    () => getDefaultWorkColumnConfig(namespace)
  )
  const configuredColumns = getConfiguredWorkColumns(columnConfig).filter(
    (col) => enableCompare || col.key !== "select"
  )

  const sortRaw = searchParams.get("sort") ?? defaultSort
  const [, activeSortDirection = "desc"] = sortRaw.split(",")[0].split(":")
  // O campo que ordena DE FATO: sem modelo, `sort=expected_score` ordena pelo Alinhamento, e é
  // nele que a seta do cabeçalho tem de estar.
  const activeSortField = activeSortFieldFor(sortRaw, sortBasis)

  const sortableColumns: Record<string, { field: string; label: string }> = {
    title: { field: "title", label: "Título" },
    publication_status: { field: "publication_status", label: "Publicação" },
    personal_status: { field: "personal_status", label: "Status pessoal" },
    // Ordenável mesmo empatando muito (são ~5 valores): é justamente como NÍVEL de
    // desempate que ela serve — "Nota Prevista ↓, depois Grupos ↓".
    //
    // 🔴 …mas SÓ onde o dado existe. Sem `groupsByWorkId` (todas as telas fora de
    // /favorites) a whitelist da página não aceita "groups" e o clique no cabeçalho
    // reordenaria por `expected_score` em silêncio — a lista recarrega, a seta some e
    // lê-se "esta coluna não ordena" em vez de "ordena por outra coisa". Cabeçalho sem
    // clique é honesto; cabeçalho que ordena por outro campo, não.
    ...(groupsByWorkId ? { groups: { field: "groups", label: "Grupos de favoritos" } } : {}),
    chapters_total: { field: "chapters_total", label: "Capítulos totais" },
    chapters_read: { field: "chapters_read", label: "Capítulos lidos" },
    year: { field: "year", label: "Ano" },
    synopsis_q: { field: "synopsis_q", label: "Sinopse" },
    synopsis_pred: { field: "synopsis_pred", label: "Interesse IA (previsão)" },
    decision: { field: "decision", label: "Prioridade" },
    expected_score: { field: "expected_score", label: LABELS.expected_score.full },
    user_score: { field: "user_score", label: "Minha nota (Real)" },
    chance_score: { field: "chance_score", label: CHANCE_LABELS.full },
    personal_fit: { field: "personal_fit", label: "Alinhamento" },
    platform_avg: { field: "platform_avg", label: "Nota.M" },
    total_votes: { field: "total_votes", label: "Votos" },
    alignment_score: { field: "alignment_score", label: LABELS.alignment_score.full },
    levels_status: { field: "levels_status", label: "Avaliação dos atributos" },
    updated_at: { field: "updated_at", label: "Atualizado" },
    created_at: { field: "created_at", label: "Data de criação" },
    last_read_at: { field: "last_read_at", label: "Última leitura" },
    ...Object.fromEntries(
      CRITERION_SLUGS.map((slug) => [
        `crit_${slug}`,
        {
          field: `crit_${slug}`,
          label: CRITERIA_INFO[slug]?.emoji ?? slug,
        },
      ])
    ),
    // Níveis (mig 233): só os ORDENADOS ordenam — categoria não tem "mais" nem "menos".
    ...Object.fromEntries(
      LEVEL_ATTRIBUTES.filter((a) => a.tipo === "ordenado").map((a) => [`lv_${a.campo}`, { field: `lv_${a.campo}`, label: a.nome }]),
    ),
  }

  const updateSort = (field: string) => {
    const params = new URLSearchParams(window.location.search)
    const isActive = activeSortField === field
    const nextDirection = isActive && activeSortDirection !== "asc" ? "asc" : "desc"
    params.set("sort", `${field}:${nextDirection}`)
    params.delete("page")
    router.push(`${basePath}?${params.toString()}`)
  }

  const columnRenderers: Record<string, (work: WorkWithRelations) => ReactNode> = {
    select: (work) => (
      <div
        onClick={(e) => {
          e.stopPropagation()
          onToggleSelect(work.id)
        }}
        className="flex h-full w-full cursor-pointer items-center justify-center"
      >
        <Checkbox
          checked={selectedIds.has(work.id)}
          onCheckedChange={() => onToggleSelect(work.id)}
          aria-label={`Selecionar ${work.title}`}
          onClick={(e) => e.stopPropagation()}
        />
      </div>
    ),
    fav: (work) => (
      <FavoriteCell
        workId={work.id}
        workTitle={work.title}
        isFavorite={Boolean(work.is_favorite)}
      />
    ),
    title: (work) => (
      // O 18+ vai NESTA célula, não numa coluna própria: coluna acenderia 24 linhas
      // de vazio pra marcar as ~4 adultas da página, e a classificação é sobre a
      // obra — pertence ao nome dela, como já acontece nos Cards e na prévia.
      <span onClick={(e) => e.stopPropagation()} className="flex max-w-[420px] items-center gap-1.5">
        <WorkTitleLink
          title={work.title}
          workId={work.id}
          className="min-w-0 text-sm font-semibold leading-snug text-foreground line-clamp-2 hover:underline"
        />
        <WorkContentChip isAdult={work.is_adult} isMixed={isMixedEditionState(work.edition_state)} className="shrink-0 px-1.5 py-0 text-[10px]" />
      </span>
    ),
    publication_status: (work) => <PublicationStatusBadge statusId={work.publication_status_id} compact hiatusKind={work.hiatus_kind ?? null} hiatusKindConfidence={work.hiatus_kind_confidence ?? null} publicationStatusNote={work.publication_status_note ?? null} />,
    personal_status: (work) => <PersonalStatusBadge statusId={work.personal_status_id} iconOnly />,
    chapters_total: (work) =>
      work.total_chapters != null ? (
        <span className="text-sm font-mono tabular-nums">{work.total_chapters}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    // Sem `groupsByWorkId` (todas as telas fora de /favorites) a célula é o traço: a coluna
    // nasce oculta lá, então isto só aparece para quem a ligou no seletor de colunas.
    groups: (work) => (
      <GroupCountCell
        groups={groupsByWorkId?.[work.id] ?? []}
        currentGroupId={currentGroup?.id}
      />
    ),
    chapters_read: (work) =>
      work.chapters_read != null ? (
        <span className="text-sm font-mono tabular-nums">{work.chapters_read}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    chapters_progress: (work) => {
      const pct = readingProgressPercent(work.chapters_read, work.total_chapters)
      return pct != null ? (
        <span className="text-sm font-mono tabular-nums">{pct}%</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      )
    },
    year: (work) => {
      const year = (work as { year?: number | null }).year
      return year != null ? (
        <span className="text-sm font-mono tabular-nums">{year}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      )
    },
    synopsis_q: (work) => (
      <ManualInterestCell
        quality={(work as { synopsis_quality?: string | null }).synopsis_quality ?? null}
        fromPrediction={
          (work as { synopsis_quality_source?: string | null }).synopsis_quality_source === "prediction_applied"
        }
      />
    ),
    synopsis_pred: (work) => (
      <SynopsisPredictionCell
        quality={work.predicted_synopsis_quality ?? null}
        stale={work.predicted_synopsis_stale ?? false}
        confidence={work.predicted_synopsis_confidence ?? null}
      />
    ),
    decision: (work) => {
      const cs = work.calculated_scores
      const score = computeDecisionScore({
        expected: cs?.expected_score ?? null,
        alignment: cs?.alignment_score ?? null,
        confidence: (cs?.alignment_payload as { confidence?: number } | null)?.confidence ?? null,
        stale: Boolean((cs as { alignment_stale?: boolean | null } | null)?.alignment_stale),
        verdictScale,
      })
      return (
        <DecisionCell
          score={score}
          affinity={null}
          expected={cs?.expected_score ?? null}
          fitPercentile={
            cs?.personal_fit_percentile ?? (cs?.personal_fit != null ? cs.personal_fit * 100 : null)
          }
          alignment={cs?.alignment_score ?? null}
          moodAdjusted={moodAdjustedById?.get(work.id) ?? null}
        />
      )
    },
    art: (work) => <ArtCell percentile={work.calculated_scores?.art_percentile ?? null} />,
    // Obra pendente: a Prevista ANTERIOR, com a moldura tracejada do Ranking (decisão de 01/01/2027).
    expected_score: (work) => <WorkExpectedBadge work={work} thresholds={scoreThresholds?.expected} />,
    // Sua nota (Real) — MESMA badge sem `thresholds` que a prévia de hover e o card da
    // fila usam pra este número. Passar `scoreThresholds?.expected` aqui coloriria a nota
    // pela distribuição da PREVISTA: duas grandezas, uma régua só.
    user_score: (work) => <ScoreBadge score={work.user_score ?? null} size="sm" />,
    chance_score: (work) => <ChanceCell chanceScore={work.calculated_scores?.chance_score ?? null} />,
    personal_fit: (work) => (
      <AlignmentCell
        value={work.calculated_scores?.personal_fit ?? null}
        percentile={work.calculated_scores?.personal_fit_percentile ?? null}
        // `work.tags` é `work_tags` inteiro (o `WORK_LIST_SELECT` já embute), que é
        // exatamente o conjunto que o `netNameOverlap` itera — zero query a mais.
        // ⚠️ `work.genres` NÃO entra: é outra tabela e o recalc não a lê.
        tagCount={work.tags?.length ?? null}
        showBar={false}
        // /favorites esconde a tooltip do Alinhamento (texto redundante p/ toda obra).
        showTooltip={namespace !== "favorites"}
      />
    ),
    platform_avg: (work) => {
      const v = work.calculated_scores?.platform_avg
      return v != null ? (
        <span className="font-mono text-sm">{Number(v).toFixed(2)}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      )
    },
    total_votes: (work) => {
      const v = work.calculated_scores?.total_votes ?? 0
      return v > 0 ? (
        <span className="font-mono text-xs tabular-nums">{formatVotes(v)}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      )
    },
    alignment_score: (work) => <WorkAlignmentScoreCell work={work} action={{ isPaid }} />,
    levels_status: (work) => <LevelsStatusCell evaluatedAt={work.levels_evaluated_at} />,
    updated_at: (work) => {
      if (!work.updated_at) return <span className="text-muted-foreground">—</span>
      const d = new Date(work.updated_at)
      if (Number.isNaN(d.getTime())) return <span className="text-muted-foreground">—</span>
      return (
        <span
          className="text-xs tabular-nums text-muted-foreground"
          title={formatFullDateTime(d)}
        >
          {formatRelativeDate(d)}
        </span>
      )
    },
    // Data de criação: quando a obra entrou no catálogo. Mesmo formato da "Atual." ao lado.
    created_at: (work) => {
      if (!work.created_at) return <span className="text-muted-foreground">—</span>
      const d = new Date(work.created_at)
      if (Number.isNaN(d.getTime())) return <span className="text-muted-foreground">—</span>
      return (
        <span
          className="text-xs tabular-nums text-muted-foreground"
          title={formatFullDateTime(d)}
        >
          {formatRelativeDate(d)}
        </span>
      )
    },
    last_read_at: (work) => {
      if (!work.last_read_at) return <span className="text-muted-foreground">—</span>
      const d = new Date(`${work.last_read_at}T00:00:00`)
      if (Number.isNaN(d.getTime())) return <span className="text-muted-foreground">—</span>
      return (
        <span
          className="text-xs tabular-nums text-muted-foreground"
          title={d.toLocaleDateString("pt-BR")}
        >
          {formatRelativeDate(d)}
        </span>
      )
    },
    actions: (work) => {
      if (!isAdmin && !canRemoveFromGroup) return null
      const slug = titleToSlug(work.title)
      return (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={(e) => e.stopPropagation()}
                  aria-label="Gerenciar obra"
                >
                  <Settings2 className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="top">Gerenciar</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            {isAdmin && (
              <>
            <DropdownMenuItem asChild>
              <Link
                href={`/catalog/${slug}`}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
              >
                <ExternalLink className="h-4 w-4 mr-2" />
                Abrir em nova aba
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`/catalog/${slug}/edit`} onClick={(e) => e.stopPropagation()}>
                <Pencil className="h-4 w-4 mr-2" />
                Editar
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={async (e) => {
                e.stopPropagation()
                const next = !work.is_favorite
                const result = await toggleFavorite(work.id, next)
                if (result.error) {
                  toast.error("Erro ao alterar favorito")
                } else {
                  toast.success(next ? "Obra favoritada" : "Obra desfavoritada")
                  refresh()
                }
              }}
            >
              {work.is_favorite ? (
                <><HeartOff className="h-4 w-4 mr-2" />Desfavoritar</>
              ) : (
                <><Heart className="h-4 w-4 mr-2" />Favoritar</>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={async (e) => {
                e.stopPropagation()
                const action = work.is_archived ? unarchiveWork : archiveWork
                const result = await action(work.id)
                if (result.error) {
                  toast.error("Erro ao alterar status da obra")
                } else {
                  toast.success(work.is_archived ? "Obra desarquivada" : "Obra arquivada")
                  refresh()
                }
              }}
            >
              {work.is_archived ? (
                <><ArchiveRestore className="h-4 w-4 mr-2" />Desarquivar</>
              ) : (
                <><Archive className="h-4 w-4 mr-2" />Arquivar</>
              )}
            </DropdownMenuItem>
            <RerankMenuItem workId={work.id} workTitle={work.title} />
              </>
            )}
            {/* Nomeia o grupo: numa obra que está em várias pastas, "Remover do grupo" sozinho
                não diz de qual — e a página é a única pista. */}
            {canRemoveFromGroup && (
              <>
                {isAdmin && <DropdownMenuSeparator />}
                {/* NÃO é `variant="destructive"`: sair da pasta é reversível (a obra continua
                    favorita, e o Desfazer recoloca). Mesma régua da barra de seleção — o
                    vermelho fica reservado ao desfavoritar, que esvazia as pastas sem volta. */}
                <DropdownMenuItem
                  onClick={async (e) => {
                    e.stopPropagation()
                    const group = currentGroup!
                    const res = await removeWorksFromList(group.id, [work.id])
                    if ("error" in res) {
                      toast.error(res.error)
                      return
                    }
                    toast.success(`Fora de “${group.name}”. Continua nos favoritos.`, {
                      action: {
                        label: "Desfazer",
                        onClick: async () => {
                          const undo = await addWorksToList(group.id, [work.id])
                          if ("error" in undo) {
                            toast.error(undo.error)
                            return
                          }
                          toast.success(`De volta em “${group.name}”.`)
                          refresh()
                        },
                      },
                    })
                    refresh()
                  }}
                >
                  <CircleMinus className="h-4 w-4 mr-2" />
                  Tirar de “{currentGroup!.name}”
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )
    },
  }

  const columns: ColumnDef<WorkWithRelations>[] = configuredColumns.map((col) => {
    const renderer =
      columnRenderers[col.key] ??
      (col.key.startsWith("lv_")
        ? (work: WorkWithRelations) => <LevelCell levels={work.attribute_levels ?? null} attribute={col.key.slice(3)} />
        : makeCriterionRenderer(col.key, scoreThresholds?.criteria, colorMode, criterionPrefs))
    const defaultSize = DEFAULT_COLUMN_WIDTHS[col.key] ?? (col.key.startsWith("crit_") ? 48 : 100)
    return {
      id: col.key,
      accessorKey: col.key === "title" ? "title" : undefined,
      header: col.label,
      cell: ({ row }) => renderer(row.original),
      size: columnConfig.widths?.[col.key] ?? defaultSize,
      minSize: 40,
      maxSize: 800,
      enableResizing: !["select", "actions"].includes(col.key),
    }
  })

  const persistColumnSizing = useCallback(
    (sizing: ColumnSizingState) => {
      const merged = { ...(columnConfig.widths ?? {}), ...sizing }
      writeWorkColumnConfig(
        normalizeWorkColumnConfig({ ...columnConfig, widths: merged }),
        namespace
      )
    },
    [columnConfig, namespace]
  )

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: works,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    pageCount: Math.ceil(works.length / 50),
    enableColumnResizing: true,
    columnResizeMode: "onChange",
    onColumnSizingChange: (updater) => {
      const next = typeof updater === "function"
        ? updater(table.getState().columnSizing)
        : updater
      persistColumnSizing(next)
    },
  })

  // CSS-based fill: tabela = 100% do container, sem overflow no wrapper, pra
  // manter o sticky header funcionando. Colunas encolhem proporcionalmente em
  // telas estreitas (sem scroll horizontal).
  const totalColumnSize = table.getTotalSize()
  const headerSizes = table.getHeaderGroups()[0]?.headers ?? []
  const columnWidthPercent = (size: number): string =>
    `${((size / totalColumnSize) * 100).toFixed(4)}%`

  const numericCenterClass = "text-center"
  const columnsByKey = useMemo(
    () => new Map(configuredColumns.map((c) => [c.key, c])),
    [configuredColumns]
  )
  const renderHeaderContent = (columnId: string, fallback: ReactNode) => {
    if (columnId === "select" && enableSelectAll) {
      return (
        <Checkbox
          checked={allSelected ? true : someSelected ? "indeterminate" : false}
          onCheckedChange={(value) => {
            if (value) onSelectAll?.()
            else onClearAll?.()
          }}
          aria-label="Selecionar todas as obras visíveis"
        />
      )
    }
    const col = columnsByKey.get(columnId)
    // Sem modelo, clicar em "N. Prevista" ordenaria pelo Alinhamento: o cabeçalho não clica.
    const candidate = sortableColumns[columnId]
    const sortable = candidate && isSortFieldAvailable(candidate.field, sortBasis) ? candidate : undefined

    const slug = columnId.startsWith("crit_") ? columnId.slice(5) : null
    const criterion = slug ? CRITERIA_INFO[slug] : null
    const fullName = criterion?.name ?? col?.configLabel ?? null
    const description = criterion?.description ?? col?.description ?? null

    // Colunas com rótulo no LABELS trocam full → short → abbrev conforme a
    // largura (compartilhado com /ranking). Estruturais/critérios seguem abaixo.
    const forms = col ? headerFormsFor(col) : null
    if (forms) {
      return (
        <ResponsiveHeaderLabel
          forms={forms}
          description={description}
          align={isCenterAligned(columnId) ? "center" : "left"}
          sortable={!!sortable}
          isActive={!!sortable && activeSortField === sortable.field}
          sortDir={activeSortDirection === "asc" ? "asc" : "desc"}
          onSort={() => {
            if (sortable) updateSort(sortable.field)
          }}
        />
      )
    }

    const displayLabel = col?.label ?? sortable?.label ?? ""

    if (!sortable) return fallback

    const isActive = activeSortField === sortable.field
    const isAsc = activeSortDirection === "asc"

    const button = (
      <button
        type="button"
        onClick={() => updateSort(sortable.field)}
        className={cn(
          "inline-flex items-center gap-0.5 rounded-md px-1 py-1 transition-colors hover:bg-background hover:text-foreground",
          isActive && "text-foreground"
        )}
        aria-label={`Ordenar por ${fullName ?? sortable.label}`}
      >
        <span>{displayLabel}</span>
        {isActive ? (
          isAsc ? <ChevronUp className="h-3 w-3 shrink-0" /> : <ChevronDown className="h-3 w-3 shrink-0" />
        ) : (
          <ChevronDown className="hidden h-3 w-3 shrink-0 opacity-40 group-hover/header:inline-block" />
        )}
      </button>
    )

    const showFullName = fullName && fullName !== displayLabel
    if (!showFullName && !description) return button

    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs whitespace-pre-line text-left">
          {showFullName && <span className="font-semibold">{fullName}</span>}
          {description && (
            <span className={cn("block text-xs text-muted-foreground", showFullName && "mt-1")}>
              {description}
            </span>
          )}
        </TooltipContent>
      </Tooltip>
    )
  }

  const isCenterAligned = (key: string) =>
    key === "select" ||
    key === "fav" ||
    key === "chapters_total" ||
    key === "chapters_read" ||
    key === "chapters_progress" ||
    key === "year" ||
    key === "synopsis_q" ||
    key === "platform_avg" ||
    key === "total_votes" ||
    key === "alignment_score" ||
    key === "levels_status" ||
    key === "updated_at" ||
    key === "created_at" ||
    key === "last_read_at" ||
    key === "actions" ||
    key.startsWith("crit_") ||
    key.startsWith("lv_")

  return (
    <TooltipProvider delayDuration={150}>
      {/* Desktop table */}
      <div className="hidden w-full rounded-lg border border-border/70 bg-card/80 shadow-sm shadow-black/5 backdrop-blur md:block">
        <table
          className="caption-bottom text-sm"
          style={{ width: "100%", tableLayout: "fixed" }}
        >
          <colgroup>
            {headerSizes.map((h) => (
              <col key={h.id} style={{ width: columnWidthPercent(h.getSize()) }} />
            ))}
          </colgroup>
          {/* 🔴 Gruda ABAIXO da barra, e o valor tem dono (`--top-nav-h`). Era `-top-5 md:-top-7`:
              o cabeçalho parava em y=-28 e a barra cobre 0..57, então ele ficava INTEIRO atrás
              dela — medido, ~30 das 40 linhas eram lidas sem cabeçalho, nos dois modos. O
              `-top-5` era código morto: a tabela só existe a partir de `md:`/`lg:`. */}
          <TableHeader className="sticky top-[var(--top-nav-h)] z-30 [&_th]:bg-muted [&_tr:first-child_th:first-child]:rounded-tl-lg [&_tr:first-child_th:last-child]:rounded-tr-lg">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="border-b hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={cn(
                      "group/header relative h-11 overflow-hidden whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-muted-foreground",
                      isCenterAligned(header.column.id) && numericCenterClass,
                      header.column.id.startsWith("crit_") && "px-1"
                    )}
                  >
                    {renderHeaderContent(
                      header.column.id,
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                    {header.column.getCanResize() && (
                      <div
                        onDoubleClick={() => header.column.resetSize()}
                        onMouseDown={header.getResizeHandler()}
                        onTouchStart={header.getResizeHandler()}
                        onClick={(e) => e.stopPropagation()}
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Redimensionar coluna ${header.column.id}`}
                        className="group/resize absolute right-0 top-0 z-20 flex h-full w-3 cursor-col-resize touch-none select-none items-center justify-center"
                      >
                        <span
                          className={cn(
                            "block h-4 w-px bg-border transition-colors group-hover/resize:bg-primary",
                            header.column.getIsResizing() && "bg-primary"
                          )}
                        />
                      </div>
                    )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => {
              const isSelected = selectedIds.has(row.original.id)
              return (
                <TableRow
                  key={row.id}
                  data-selected={isSelected ? "true" : undefined}
                  className={cn(
                    "cursor-pointer border-b transition-colors odd:bg-background even:bg-muted/20 hover:bg-primary/5",
                    // Mesma marca da vista Cards, na linguagem da tabela: faixa sólida na borda
                    // esquerda. Só o fundo a 10% se perde na alternância par/ímpar.
                    isSelected &&
                      "bg-primary/12 shadow-[inset_3px_0_0_0_var(--color-primary)] hover:bg-primary/12"
                  )}
                  onClick={() => router.push(`/catalog/${titleToSlug(row.original.title)}`)}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        "h-14 overflow-hidden py-3 align-middle",
                        cell.column.id === "title" && "whitespace-normal",
                        cell.column.id.startsWith("crit_") && "px-1",
                        isCenterAligned(cell.column.id) && numericCenterClass
                      )}
                      onClick={cell.column.id === "select" || cell.column.id === "fav" ? (e) => e.stopPropagation() : undefined}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              )
            })}
          </TableBody>
        </table>
      </div>

      {/* Mobile compact cards */}
      <div className="space-y-3 md:hidden">
        {enableSelectAll && works.length > 0 && (
          <button
            type="button"
            onClick={() => (allSelected ? onClearAll?.() : onSelectAll?.())}
            className="inline-flex items-center gap-2 rounded-md border border-border/70 bg-card/80 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-card hover:text-foreground"
          >
            <span
              aria-hidden
              className={cn(
                "grid size-4 shrink-0 place-content-center rounded-[4px] border border-input/90 bg-background/55 shadow-xs",
                (allSelected || someSelected) && "border-primary bg-primary text-primary-foreground"
              )}
            >
              {allSelected ? (
                <Check className="size-3.5" />
              ) : someSelected ? (
                <Minus className="size-3.5" />
              ) : null}
            </span>
            {allSelected ? "Limpar seleção" : "Selecionar todos"}
          </button>
        )}
        {works.map((work) => {
          const isSelected = selectedIds.has(work.id)
          return (
            <div
              key={work.id}
              className={cn(
                "cursor-pointer space-y-3 rounded-lg border bg-card/80 p-4 shadow-sm shadow-black/5 transition-all hover:bg-card",
                isSelected
                  ? "border-transparent bg-primary/10 ring-2 ring-primary"
                  : "border-border/70 hover:border-primary/30"
              )}
              onClick={() => router.push(`/catalog/${titleToSlug(work.title)}`)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  {enableCompare && (
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={() => onToggleSelect(work.id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Selecionar ${work.title}`}
                      className="mt-0.5"
                    />
                  )}
                  <span onClick={(e) => e.stopPropagation()} className="min-w-0 flex-1">
                    <WorkTitleLink
                      title={work.title}
                      workId={work.id}
                      className="font-medium text-sm line-clamp-2 hover:underline"
                    />
                  </span>
                </div>
                <WorkExpectedBadge work={work} thresholds={scoreThresholds?.expected} />
              </div>
              <div className="flex flex-wrap gap-1">
                <PublicationStatusBadge statusId={work.publication_status_id} hiatusKind={work.hiatus_kind ?? null} hiatusKindConfidence={work.hiatus_kind_confidence ?? null} publicationStatusNote={work.publication_status_note ?? null} />
                <PersonalStatusBadge statusId={work.personal_status_id} />
                {/* O selo da avaliação: o MESMO dado da coluna "Atrib." (a avaliação em níveis). Pendente: nada. */}
                {work.levels_evaluated_at && (
                  <span
                    className="inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"
                    title="Atributos avaliados em níveis"
                  >
                    Atributos ✓
                  </span>
                )}
              </div>
              {(work.chapters_read != null || work.total_chapters != null) && (
                <p className="text-xs text-muted-foreground font-mono">
                  Caps: {work.chapters_read ?? "?"}/{work.total_chapters ?? "?"}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </TooltipProvider>
  )
}

function renderCriterionCell(
  slug: string,
  work: WorkWithRelations,
  thresholds: ScoreColorThresholds | null | undefined,
  colorMode: AttrColorMode,
  range: CriterionRange | null | undefined,
): ReactNode {
  const score = scoreFor(work, slug)
  if (score == null) return <span className="text-muted-foreground">—</span>
  return (
    <span
      className={cn(
        "inline-grid h-8 w-12 place-items-center rounded-md font-mono text-xs font-bold",
        criterionCellClass({ score, slug, mode: colorMode, thresholds, range })
      )}
    >
      {score.toFixed(1)}
    </span>
  )
}

function makeCriterionRenderer(
  columnKey: string,
  criteriaThresholds: Record<string, ScoreColorThresholds> | undefined,
  colorMode: AttrColorMode,
  criterionPrefs: Record<string, CriterionRange> | undefined,
): (work: WorkWithRelations) => ReactNode {
  if (!columnKey.startsWith("crit_")) return renderEmpty
  const slug = columnKey.slice("crit_".length)
  return function renderCriterion(work: WorkWithRelations): ReactNode {
    return renderCriterionCell(slug, work, criteriaThresholds?.[slug], colorMode, criterionPrefs?.[slug])
  }
}

function renderEmpty(): ReactNode {
  return null
}

function formatVotes(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`
  return String(count)
}

function Pagination({
  page,
  totalPages,
  router,
  basePath = "/catalog",
}: {
  page: number
  totalPages: number
  router: ReturnType<typeof useRouter>
  basePath?: string
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border/70 bg-card/70 p-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">
        Página {page} de {totalPages}
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => {
            const params = new URLSearchParams(window.location.search)
            params.set("page", String(page - 1))
            router.push(`${basePath}?${params.toString()}`)
          }}
        >
          Anterior
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => {
            const params = new URLSearchParams(window.location.search)
            params.set("page", String(page + 1))
            router.push(`${basePath}?${params.toString()}`)
          }}
        >
          Próxima
        </Button>
      </div>
    </div>
  )
}
