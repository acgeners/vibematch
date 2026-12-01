"use client"

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { Loader2, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  catalogSyncStatusOptions,
  defaultCatalogSyncSelection,
  scopeCatalogSync,
} from "@/lib/catalog/catalog-sync-scope"
import type { CatalogSyncStatusKey, CatalogSyncStatusOption } from "@/lib/catalog/catalog-sync-scope"
import { BatchSizeInput } from "@/components/settings/batch-size-input"
import { LastRunHint } from "@/components/settings/last-run-hint"
import { firstN, latestCheck } from "@/lib/catalog/batch-targets"
import { RunningStrip } from "@/components/settings/running-strip"
import { StatCard } from "@/components/settings/stat-card"
import { useAppTasks } from "@/components/tasks/use-app-tasks"
import { ACCENT_BUTTON } from "@/lib/settings-accent"
import type { SettingsAccent } from "@/lib/settings-accent"
import { runTask, setTaskProgress } from "@/lib/tasks-store"
import { useRefresh } from "@/lib/use-refresh"
import { checkReadingUpdates } from "@/server/actions/reading"
import type { ReadingUpdateResult } from "@/server/actions/reading"
import type { CatalogSyncOverview } from "@/server/queries/catalog-sync"
import { CheckFailuresList } from "@/components/reading/check-failures-list"
import type { CheckFailureItem } from "@/lib/reading/last-check-store"

const TASK_ID = "catalog-sync"
/** Múltiplo do `CHECK_CONCURRENCY = 3` do servidor — o mesmo passo da `/reading`. */
const CHUNK = 6

interface StatusChange {
  title: string
  status: string
}

interface RunSummary {
  checked: number
  newChapters: number
  statusChanges: StatusChange[]
  /** Obras "não verificadas", com o motivo de cada fonte (a mesma lista da `/reading`). */
  failed: CheckFailureItem[]
}

function summarize(results: ReadingUpdateResult[], titleById: Map<string, string>): RunSummary {
  const title = (id: string) => titleById.get(id) ?? id
  return {
    checked: results.length,
    newChapters: results.filter((r) => r.hasNew).length,
    statusChanges: results
      .filter((r) => r.statusApplied)
      .map((r) => ({ title: title(r.workId), status: r.statusApplied as string })),
    failed: results
      .filter((r) => r.failed)
      .map((r) => ({
        workId: r.workId,
        title: title(r.workId),
        failure: r.failure ?? { kind: "whole" as const, reason: "sem motivo registrado" },
      })),
  }
}

function sameSelection(a: ReadonlySet<CatalogSyncStatusKey>, b: readonly CatalogSyncStatusKey[]): boolean {
  return a.size === b.length && b.every((k) => a.has(k))
}

/**
 * Lote do catálogo: checa capítulos e status de publicação das obras dos status escolhidos
 * (padrão: Ongoing, Hiatus, Unknown e sem status — `CATALOG_SYNC_DEFAULT_STATUSES`) com a MESMA
 * checagem da `/reading` (`checkReadingUpdates`), e portanto a mesma regra de capítulos
 * (`pickTotalChapters`) e de status (`decidePublicationStatus`). Grava enquanto roda ⇒ tarefa AZUL
 * (pode navegar).
 *
 * ⚠️ Precisa do bypass do Cloudflare (sidecar + FlareSolverr), que só existe no Mac: rode no
 * localhost:3000. Sem ele a obra falha por fonte e nada dela é gravado.
 */
export function CatalogSyncPanel({
  accent,
  overview,
  staleDays,
  available,
}: {
  accent: SettingsAccent
  overview: CatalogSyncOverview
  staleDays: number
  /** Este servidor tem o contorno do Cloudflare (`hasCfBypassConfigured`)? Sem ele o botão fica desabilitado. */
  available: boolean
}) {
  const allTargets = overview.targets
  const tasks = useAppTasks()
  const isRunning = tasks.some((t) => t.id === TASK_ID && t.status === "running")
  const [summary, setSummary] = useState<RunSummary | null>(null)
  const [limit, setLimit] = useState<number | null>(null)
  const [defaultSelection] = useState(defaultCatalogSyncSelection)
  const [selected, setSelected] = useState<ReadonlySet<CatalogSyncStatusKey>>(() => new Set(defaultSelection))
  const refresh = useRefresh()

  const options = useMemo(() => catalogSyncStatusOptions(allTargets), [allTargets])
  // Contagens, "N primeiras" e última checagem saem da MESMA lista que o botão percorre.
  const { targets, neverChecked, checkedLongAgo } = useMemo(
    () => scopeCatalogSync(allTargets, selected),
    [allTargets, selected],
  )
  const terminalSelected = options.filter((o) => o.terminal && selected.has(o.key))

  const toggle = (key: CatalogSyncStatusKey) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const handleRun = () => {
    // As N primeiras = as checadas há mais tempo (a lista chega nessa ordem).
    const ids = firstN(targets, limit).map((t) => t.id)
    const total = ids.length
    if (total === 0) return
    const titleById = new Map(targets.map((t) => [t.id, t.title]))

    runTask({
      id: TASK_ID,
      kind: "catalog-sync",
      label: `Verificando capítulos e status: ${total} obras`,
      run: async () => {
        setTaskProgress(TASK_ID, 0, total)
        const all: ReadingUpdateResult[] = []
        for (let i = 0; i < total; i += CHUNK) {
          const res = await checkReadingUpdates(ids.slice(i, i + CHUNK))
          // 🔴 A action devolve `[]` sem lançar quando o gate de admin recusa. Sem o throw, o
          // indicador anunciaria "pronto" para uma checagem que não aconteceu.
          if (res.length === 0) {
            throw new Error("nenhuma obra foi verificada (sem permissão ou sessão expirada)")
          }
          all.push(...res)
          setTaskProgress(TASK_ID, Math.min(i + CHUNK, total), total)
        }
        return all
      },
      onDone: (results) => {
        const s = summarize(results, titleById)
        setSummary(s)
        refresh()
        const parts = [
          `${s.newChapters} com capítulo novo`,
          `${s.statusChanges.length} mudança(s) de status`,
        ]
        if (s.failed.length > 0) parts.push(`${s.failed.length} não verificada(s)`)
        const notify = s.failed.length > 0 ? toast.warning : toast.success
        notify(`Catálogo verificado: ${s.checked} obras`, { description: parts.join(" · ") })
      },
      // O desfecho tem dois tons (tudo verificado / com falhas); quem emite é o `onDone`.
      successToast: () => null,
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-2xl space-y-1 text-sm text-muted-foreground">
          <p>
            Atualiza o <strong className="font-semibold text-foreground">último capítulo disponível</strong> e o{" "}
            <strong className="font-semibold text-foreground">status de publicação</strong> das obras nos status
            marcados abaixo, com a mesma checagem da página Acompanhamento (Comix, Mangago e MangaUpdates). Não chama
            IA.
          </p>
          <p className="text-xs">
            Rode no localhost:3000: Mangago e Comix dependem do bypass do Cloudflare, que só existe no Mac. Leva
            alguns minutos (~1,5 s por obra); pode navegar enquanto roda. As obras checadas há mais tempo vão primeiro.
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <BatchSizeInput value={limit} onChange={setLimit} total={targets.length} disabled={isRunning} />
          <Button
            onClick={handleRun}
            disabled={isRunning || targets.length === 0 || !available}
            className={ACCENT_BUTTON[accent]}
          >
            {isRunning ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}
            {isRunning ? "Verificando…" : "Verificar capítulos e status"}
          </Button>
          {!available && (
            <span className="text-[11px] text-muted-foreground">Indisponível neste servidor.</span>
          )}
          {/* A checagem mais recente entre as obras do lote (pedido de 16/11/2026). Também conta a
              checagem da /reading, que é a mesma: as duas gravam `chapters_checked_at`. */}
          <LastRunHint iso={latestCheck(targets)} label="Última checagem" showDateTime />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-muted-foreground">Status incluídos</span>
          {options.map((o) => (
            <StatusToggle
              key={String(o.key)}
              option={o}
              on={selected.has(o.key)}
              disabled={isRunning}
              onToggle={() => toggle(o.key)}
            />
          ))}
          {!sameSelection(selected, defaultSelection) && (
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setSelected(new Set(defaultSelection))}
              className="ml-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
            >
              Voltar ao padrão
            </button>
          )}
        </div>
        {terminalSelected.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {terminalSelected.map((o) => o.label).join(" e ")}: o capítulo é atualizado por qualquer fonte, mas o
            status só muda pelo MangaUpdates. Obra sem vínculo com o MangaUpdates fica com o status que tem. Pela regra
            da tradução, obra com capítulos ainda por traduzir passa a Ongoing, mesmo concluída ou cancelada no
            original.
          </p>
        )}
      </div>

      <RunningStrip accent={accent} label="Verificando capítulos e status do catálogo" running={isRunning} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Obras no lote" value={targets.length} hint="nos status marcados" />
        <StatCard label="Nunca verificadas" value={neverChecked} hint="sem checagem de capítulos" />
        <StatCard label={`Há mais de ${staleDays} dias`} value={checkedLongAgo} hint="última checagem antiga" />
      </div>

      {summary && (
        <div className="space-y-2 rounded-md border border-border p-3 text-xs">
          <p className="font-medium text-foreground">
            Última execução: {summary.checked} obras · {summary.newChapters} com capítulo novo ·{" "}
            {summary.statusChanges.length} mudança(s) de status
            {summary.failed.length > 0 ? ` · ${summary.failed.length} não verificada(s)` : ""}
          </p>
          {summary.statusChanges.length > 0 && (
            <ul className="space-y-0.5 text-muted-foreground">
              {summary.statusChanges.map((c, i) => (
                <li key={i}>
                  {c.title} → <span className="text-foreground">{c.status}</span>
                </li>
              ))}
            </ul>
          )}
          {summary.failed.length > 0 && (
            <div className="space-y-2">
              <p className="text-muted-foreground">Não verificadas (nenhuma fonte de capítulo respondeu):</p>
              <CheckFailuresList items={summary.failed} limit={10} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function StatusToggle({
  option,
  on,
  disabled,
  onToggle,
}: {
  option: CatalogSyncStatusOption
  on: boolean
  disabled: boolean
  onToggle: () => void
}) {
  return (
    <button type="button" onClick={onToggle} disabled={disabled} aria-pressed={on} className="shrink-0 disabled:opacity-50">
      <Badge
        variant={on ? "default" : "outline"}
        className="cursor-pointer gap-1 rounded-full px-2.5 py-1 text-xs transition-transform hover:-translate-y-px"
      >
        {option.symbol && <span aria-hidden>{option.symbol}</span>}
        {option.label}
        <span className={on ? "opacity-75" : "text-muted-foreground"}>{option.count}</span>
      </Badge>
    </button>
  )
}
