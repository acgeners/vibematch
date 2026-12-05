"use client"

import { useState } from "react"
import { useRefresh } from "@/lib/use-refresh"
import { useIsAdmin } from "@/components/layout/admin-context"
import { Info, Loader2, Pencil, Sparkles, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { triggerAiEvaluation } from "@/server/actions/ai"
import { runTask } from "@/lib/tasks-store"
import { useAppTasks } from "@/components/tasks/use-app-tasks"
import { useCostConfirm } from "@/components/cost/cost-confirm"
import { previewCascade } from "@/lib/cost-preview/catalog"
import {
  getEvaluationInputs,
  updatePrimarySynopsis,
} from "@/server/actions/manual-reviews"
import { AiEvaluationResult } from "@/components/ai-evaluation/ai-evaluation-result"
import { UndoEvaluationDialog } from "@/components/ai-evaluation/undo-evaluation-dialog"
import {
  clearAiEvaluationResult,
  setAiEvaluationResult,
  useAiEvaluationResult,
} from "@/lib/ai-evaluation/evaluation-result-store"
import type { EvaluationInForce } from "@/server/queries/evaluation-in-force"
import type { EvaluationSignal } from "@/lib/ai-evaluation/eval-signals"
import { ExternalManualReviewsSection } from "@/components/titles/external-manual-reviews-section"
import type { ExternalManualReviewDisplayRow } from "@/server/queries/external-manual-reviews"
import { Button } from "@/components/ui/button"
import { SaveButton } from "@/components/ui/save-button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { NO_REVIEWS_REASON_LABEL } from "@/lib/ai-evaluation/no-reviews"
import { WORK_ACTION_LABELS } from "@/lib/ui/work-action-labels"
import type { NoReviewsReason } from "@/lib/ai-evaluation/no-reviews"

interface AiEvaluationButtonProps {
  workId: string
  workTitle: string
  hasCriteriaScores: boolean
  coverUrl?: string | null
  /** Variante visual. "cta" (default) = botão grande dentro da aba; "compact" = botão pequeno. */
  variant?: "cta" | "compact"
  /**
   * A avaliação em vigor, para onde "Desfazer esta avaliação" volta (migration 231) e os sinais
   * dela (PR 3b). `null` = a obra não tem avaliação concluída: não há o que desfazer.
   */
  evaluationInForce?: EvaluationInForce | null
  /** Gate local aberto? Habilita o editor de reviews EXTERNAS manuais no diálogo. */
  externalEditorEnabled?: boolean
  externalReviews?: ExternalManualReviewDisplayRow[]
}

export function AiEvaluationButton({
  workId,
  workTitle,
  hasCriteriaScores,
  coverUrl,
  variant = "cta",
  evaluationInForce = null,
  externalEditorEnabled = false,
  externalReviews = [],
}: AiEvaluationButtonProps) {
  // Stopgap multi-user: avaliação IA é CURADORIA do catálogo (admin/operador) →
  // some pro usuário logado. O bloqueio real é server-side.
  const isAdmin = useIsAdmin()
  const refresh = useRefresh()
  const confirmCost = useCostConfirm()
  // Lê o store global pra refletir, no próprio botão, uma avaliação desta obra
  // rodando em segundo plano (sobrevive à navegação — se voltar à página, ainda
  // mostra "Avaliando…").
  const evalTaskId = `ai-eval:${workId}`
  const tasks = useAppTasks()
  const myEvalRunning = tasks.some((t) => t.id === evalTaskId && t.status === "running")
  // 🔴 O resultado vive num store de MÓDULO, não em estado de componente. Este botão mora
  // dentro de `<TabsContent value="ai">`, e o Radix DESMONTA a aba inativa — trocar de aba (ou
  // navegar) durante os ~17,5s da avaliação destruía o resultado, e o `onDone` virava no-op
  // silencioso. A presença no store É o "aberto": um `open` local traria o bug de volta pela
  // outra metade. (As notas já entraram de qualquer jeito: perder isto só perde a tela.)
  const result = useAiEvaluationResult(workId)
  const [undoOpen, setUndoOpen] = useState(false)
  const [noReviewConfirm, setNoReviewConfirm] = useState<NoReviewsReason | null | "none">(null)
  // Editor de entradas (sinopse + reviews EXTERNAS manuais) antes de rodar a IA. As reviews
  // externas são persistidas pelo próprio ExternalManualReviewsSection (imediato); aqui só a
  // sinopse é draft/salva no "Avaliar". A avaliação lê as reviews externas do banco.
  const [inputsOpen, setInputsOpen] = useState(false)
  const [inputsLoading, setInputsLoading] = useState(false)
  const [savingInputs, setSavingInputs] = useState(false)
  const [synopsisDraft, setSynopsisDraft] = useState("")
  // Sinopse como veio do banco, pra saber se o "Salvar" (só sinopse) tem o que gravar.
  const [synopsisLoaded, setSynopsisLoaded] = useState("")
  const synopsisDirty = synopsisDraft !== synopsisLoaded

  const openInputsEditor = async () => {
    setInputsOpen(true)
    setInputsLoading(true)
    const inputs = await getEvaluationInputs(workId)
    setSynopsisDraft(inputs.synopsis)
    setSynopsisLoaded(inputs.synopsis)
    setInputsLoading(false)
  }

  // Persiste a sinopse primária. Retorna false em erro. (Reviews externas já são persistidas
  // pelo editor inline, independentemente.)
  const persistInputs = async (): Promise<boolean> => {
    const synRes = await updatePrimarySynopsis(workId, synopsisDraft)
    if (synRes.error) {
      toast.error(`Falha ao salvar sinopse: ${synRes.error}`)
      return false
    }
    return true
  }

  const handleSaveInputs = async () => {
    setSavingInputs(true)
    const ok = await persistInputs()
    setSavingInputs(false)
    if (ok) {
      toast.success("Entradas salvas")
      setInputsOpen(false)
      refresh()
    }
  }

  const handleSaveInputsAndEvaluate = async () => {
    if (!(await confirmEvalCost())) return
    setSavingInputs(true)
    const ok = await persistInputs()
    setSavingInputs(false)
    if (!ok) return
    setInputsOpen(false)
    dispatchEvaluation()
  }

  // Dispara a avaliação em SEGUNDO PLANO via store global. Não bloqueia a UI: o indicador
  // mostra "Avaliando…", você pode navegar, e as notas entram sozinhas ao terminar (migration
  // 231). Se você ainda estiver nesta página, a tela de resultado abre com "antes → agora".
  const dispatchEvaluation = (opts?: { proceedWithoutReviews?: boolean }) => {
    runTask({
      id: evalTaskId,
      kind: "ai-eval",
      label: `Avaliando: ${workTitle}`,
      href: `/catalog/${workId}`,
      run: () => triggerAiEvaluation(workId, opts),
      successToast: (result) => {
        if ("data" in result && result.data?.evaluation) {
          const reviewsUsed = result.data.reviewsUsed ?? 0
          return {
            message:
              reviewsUsed === 0
                ? `Avaliação de "${workTitle}" aplicada (sem reviews externas)`
                : `Avaliação de "${workTitle}" aplicada (${reviewsUsed} review${reviewsUsed === 1 ? "" : "s"})`,
            action: { label: "Ver", href: `/catalog/${workId}` },
          }
        }
        return null // gate ("sem reviews") ou erro → sem toast de sucesso
      },
      onDone: (result) => {
        // Gate: sem reviews externas, confirma antes de chamar o LLM.
        if ("needsReviewConfirmation" in result && result.needsReviewConfirmation) {
          setNoReviewConfirm(result.noReviewsReason ?? "none")
          return
        }
        if (("error" in result && result.error) || !("data" in result) || !result.data?.evaluation) {
          toast.error(`Erro na avaliação IA: ${("error" in result && result.error) || "resposta vazia"}`)
          return
        }
        // As notas já entraram: a página precisa reler. O resultado vai pro store de módulo e
        // abre agora se a aba estiver montada, ou espera por ela se não estiver.
        refresh()
        setAiEvaluationResult(workId, {
          evaluation: result.data.evaluation,
          currentScores: result.data.currentScores ?? {},
          currentEvaluation: result.data.currentEvaluation ?? null,
          appliedScores: result.data.appliedScores ?? {},
        })
      },
    })
  }

  // Custo real de "✨ Avaliar": a avaliação (Sonnet) + resumo (Haiku) + digest
  // (Sonnet) embutidos em triggerAiEvaluation quando o pool de reviews muda.
  const confirmEvalCost = async (): Promise<boolean> => {
    const cascade = previewCascade([
      { action: "ai_evaluation", label: "Avaliação dos 9 critérios" },
      { action: "review_summary", label: "Resumo de reviews" },
      { action: "review_digest", label: "Digest de reviews" },
    ])
    return confirmCost({
      estimate: {
        likelyUsd: cascade.likelyUsd,
        upperBoundUsd: cascade.upperBoundUsd,
        etaSeconds: cascade.etaSeconds,
        background: true,
        scale: 1,
      },
      steps: cascade.steps,
      title: hasCriteriaScores ? `Reavaliar "${workTitle}" com IA?` : `Avaliar "${workTitle}" com IA?`,
      description:
        "Roda a avaliação dos 9 critérios e, se as reviews externas mudarem, gera resumo + digest.",
      confirmLabel: hasCriteriaScores ? "Reavaliar" : "Avaliar",
    })
  }

  const handleAiEvaluation = async () => {
    if (!(await confirmEvalCost())) return
    dispatchEvaluation()
  }

  const busy = myEvalRunning
  const label = busy
    ? "Avaliando..."
    : hasCriteriaScores
    ? WORK_ACTION_LABELS.reevaluate
    : "Avaliar com IA"

  if (!isAdmin) return null

  return (
    <>
      {variant === "cta" ? (
        <div className="flex flex-col gap-2 rounded-lg border bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              {hasCriteriaScores ? "Atualizar avaliação IA" : "Gerar avaliação IA"}
            </p>
            <p className="text-xs text-muted-foreground">
              {hasCriteriaScores
                ? "Busca reviews externas e gera nova avaliação. As notas entram na hora; se vier errada, desfaça."
                : "Busca reviews externas e cria a avaliação inicial. As notas entram na hora; se vier errada, desfaça."}
            </p>
            <EvaluationSignalsList signals={evaluationInForce?.signals ?? []} />
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button onClick={() => void handleAiEvaluation()} disabled={busy}>
              <Sparkles className="h-4 w-4" />
              {label}
            </Button>
            <Button
              variant="outline"
              onClick={() => void openInputsEditor()}
              disabled={busy}
              title="Edite a sinopse usada pela IA e adicione reviews suas antes de avaliar."
            >
              <Pencil className="h-4 w-4" />
              Editar entradas
            </Button>
            {evaluationInForce && (
              <Button
                variant="outline"
                onClick={() => setUndoOpen(true)}
                disabled={busy}
                title="Volta às notas e justificativas da avaliação anterior, inteiras."
              >
                <Undo2 className="h-4 w-4" />
                Desfazer esta avaliação
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleAiEvaluation()} disabled={busy}>
            <Sparkles className="h-4 w-4" />
            {label}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void openInputsEditor()}
            disabled={busy}
            title="Edite a sinopse usada pela IA e adicione reviews suas antes de avaliar."
          >
            <Pencil className="h-4 w-4" />
            Editar entradas
          </Button>
          {evaluationInForce && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setUndoOpen(true)}
              disabled={busy}
              title="Volta às notas e justificativas da avaliação anterior, inteiras."
            >
              <Undo2 className="h-4 w-4" />
              Desfazer esta avaliação
            </Button>
          )}
        </div>
      )}

      <Dialog
        open={result != null}
        onOpenChange={(open) => {
          // Fechar não perde nada: as notas já entraram.
          if (!open) clearAiEvaluationResult(workId)
        }}
      >
        {/* 🔴 `sm:` obrigatório: o `DialogContent` traz `sm:max-w-lg`, e a variante
            responsiva VENCE a classe base acima de 640px — com `max-w-4xl` (sem
            `sm:`) este diálogo ficava em **512px** numa tela de 1512.

            🔴 **E largura NÃO é "quanto mais melhor": ela satura.** Medido no
            browser em 2026-08-18, mesma obra, janela de 1035px, somando as linhas
            das NOVE justificativas:

              512px → 20 linhas · 672px → 18 · 768px → 18 · 896px → 17 · 971px → 17

            42rem é onde o texto já cabe. O `min()` em vez de `sm:max-w-2xl` seco é
            MARGEM: qualquer `sm:max-w-*` vence o `max-w-[calc(100%-2rem)]` da base,
            então sem o clamp o diálogo encosta nas duas bordas em janela estreita. */}
        <DialogContent className="max-h-[90vh] sm:max-w-[min(42rem,calc(100vw-4rem))] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Avaliação IA aplicada</DialogTitle>
            <DialogDescription>
              As notas novas já valem na obra. Confira o que mudou; se a avaliação veio errada, desfaça.
            </DialogDescription>
          </DialogHeader>
          {result && (
            <AiEvaluationResult
              evaluation={result.evaluation}
              workId={workId}
              workTitle={workTitle}
              coverUrl={coverUrl}
              currentScores={result.currentScores}
              currentEvaluation={result.currentEvaluation}
              appliedScores={result.appliedScores}
              onUndone={() => {
                clearAiEvaluationResult(workId)
                refresh()
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {evaluationInForce && (
        <UndoEvaluationDialog
          open={undoOpen}
          onOpenChange={setUndoOpen}
          workId={workId}
          workTitle={workTitle}
          evaluationId={evaluationInForce.evaluationId}
          previous={evaluationInForce.previous}
          onUndone={refresh}
        />
      )}

      {/* Editor de entradas: sinopse usada pela IA + reviews manuais. */}
      <Dialog open={inputsOpen} onOpenChange={(open) => !open && !savingInputs && setInputsOpen(false)}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Editar entradas da avaliação IA</DialogTitle>
            <DialogDescription>
              {`Ajuste a sinopse e adicione reviews suas sobre "${workTitle}". São salvas na obra e reusadas em toda reavaliação.`}
            </DialogDescription>
          </DialogHeader>

          {inputsLoading ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Carregando entradas…
            </div>
          ) : (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor="ai-synopsis">Sinopse usada pela IA</Label>
                <Textarea
                  id="ai-synopsis"
                  value={synopsisDraft}
                  disabled={savingInputs}
                  onChange={(e) => setSynopsisDraft(e.target.value)}
                  placeholder="Sinopse da obra. Editar aqui define a sinopse primária (manual) — autoridade máxima no prompt."
                  className="min-h-[140px]"
                />
                <p className="text-xs text-muted-foreground">
                  Vira a sinopse primária da obra (mesma que aparece na página). Vazia = sem sinopse (a IA baixa a confidence).
                </p>
              </div>

              {externalEditorEnabled ? (
                <ExternalManualReviewsSection workId={workId} reviews={externalReviews} />
              ) : (
                <p className="text-xs text-muted-foreground">
                  Reviews externas manuais só podem ser adicionadas em ambiente local (gate).
                </p>
              )}
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="ghost" onClick={() => setInputsOpen(false)} disabled={savingInputs}>
              Cancelar
            </Button>
            {/* "Salvar" só grava a sinopse → gateado pela mudança dela. "Salvar e
                avaliar" roda a IA de qualquer jeito, então não é gateado. */}
            <SaveButton
              variant="outline"
              onClick={() => void handleSaveInputs()}
              disabled={savingInputs || inputsLoading || !synopsisDirty}
              disabledReason={
                !inputsLoading && !synopsisDirty ? "Nenhuma alteração para salvar" : undefined
              }
            >
              {savingInputs ? "Salvando…" : "Salvar"}
            </SaveButton>
            <Button onClick={() => void handleSaveInputsAndEvaluate()} disabled={savingInputs || inputsLoading}>
              <Sparkles className="h-4 w-4" />
              Salvar e avaliar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Gate: sem reviews externas, confirma antes de chamar o LLM. */}
      <ConfirmDialog
        open={noReviewConfirm != null}
        onOpenChange={(open) => !open && setNoReviewConfirm(null)}
        title="Sem reviews externas"
        description={`Não há reviews externas para "${workTitle}"${
          noReviewConfirm && noReviewConfirm !== "none"
            ? ` (${NO_REVIEWS_REASON_LABEL[noReviewConfirm]})`
            : ""
        }. A avaliação vai usar só sinopse, tags e gêneros. Avaliar mesmo assim?`}
        confirmText="Avaliar mesmo assim"
        cancelText="Cancelar"
        onConfirm={() => {
          setNoReviewConfirm(null)
          dispatchEvaluation({ proceedWithoutReviews: true })
        }}
      />
    </>
  )
}

/**
 * Os sinais da avaliação em vigor (PR 3b, `lib/ai-evaluation/eval-signals.ts`). Informação, não
 * bloqueio: dizem quando vale olhar a avaliação e talvez desfazê-la. Texto visível, não tooltip —
 * no toque o tooltip não abre. Sem cor de alarme: âmbar já é "desatualizado" nesta base.
 */
export function EvaluationSignalsList({ signals }: { signals: EvaluationSignal[] }) {
  if (signals.length === 0) return null
  return (
    <ul className="mt-2 space-y-1" aria-label="Sinais da avaliação em vigor">
      {signals.map((s) => (
        <li key={s.key} className="flex items-start gap-1.5 text-xs">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            <span className="font-medium text-foreground">{s.label}.</span>{" "}
            <span className="text-muted-foreground">{s.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
