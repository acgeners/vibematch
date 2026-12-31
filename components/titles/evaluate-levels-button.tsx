"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { evaluateWorkLevelsAction } from "@/server/actions/attribute-levels"
import type { EvaluateLevelsOutcome } from "@/server/attributes/evaluate-levels"
import { useAppTasks } from "@/components/tasks/use-app-tasks"
import { runTask } from "@/lib/tasks-store"
import { formatUsd, makeUsdScale } from "@/lib/format/money"
import { useRefresh } from "@/lib/use-refresh"

/**
 * "Avaliar com IA" / "Reavaliar com IA" no cartão Atributos — a avaliação dos 15 atributos em NÍVEIS
 * (configuração B). Só renderizado pela página quando a avaliação pelo app está LIGADA e quem olha é a
 * curadoria.
 *
 * Duas etapas, e só a segunda custa:
 *   1. a estimativa (âmbar, nesta tela): busca as reviews atuais, monta a mensagem e devolve o custo — o
 *      servidor não chama o provider sem um teto confirmado;
 *   2. a avaliação (azul, `runTask`): grava no banco, então segue viva se você sair da página.
 * Antes da 1ª, se a obra não tem review nenhuma, a pergunta é essa (como na v32).
 */
export function EvaluateLevelsButton({
  workId,
  workTitle,
  label,
  evaluated,
}: {
  workId: string
  workTitle: string
  label: string
  /** A obra já tem uma avaliação em níveis em vigor (o texto do resultado inválido muda). */
  evaluated: boolean
}) {
  const refresh = useRefresh()
  const [estimating, start] = useTransition()
  const taskId = `levels-eval:${workId}`
  const running = useAppTasks().some((t) => t.id === taskId && t.status === "running")
  const [pergunta, setPergunta] = useState<
    null | { tipo: "custo"; esperado: number; maximo: number; reviews: number } | { tipo: "reviews" }
  >(null)
  const [semReviews, setSemReviews] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  const confirmLabel = evaluated ? "Reavaliar" : "Avaliar"

  /** Trata a resposta que pede uma decisão (custo ou reviews); devolve `true` se tratou. */
  const perguntar = (r: EvaluateLevelsOutcome): boolean => {
    if (r.kind === "needs_cost_confirmation") {
      setPergunta({ tipo: "custo", esperado: r.expectedUsd, maximo: r.maxUsd, reviews: r.reviewsRead })
      return true
    }
    if (r.kind === "needs_review_confirmation") {
      setPergunta({ tipo: "reviews" })
      return true
    }
    return false
  }

  // Etapa 1: a estimativa. Nada é cobrado — o servidor recusa chamar o provider sem teto confirmado.
  const estimar = (proceedWithoutReviews = semReviews) =>
    start(async () => {
      setAviso(null)
      const r = await evaluateWorkLevelsAction(workId, { proceedWithoutReviews })
      if (perguntar(r)) return
      setPergunta(null)
      setAviso(r.kind === "disabled" ? r.message : r.kind === "error" ? r.error : "Resposta inesperada: nada foi cobrado.")
    })

  // Etapa 2: a avaliação paga, com o teto que você viu. Tarefa durável (grava no banco).
  const avaliar = (confirmedMaxUsd: number) => {
    setPergunta(null)
    setAviso(null)
    runTask<EvaluateLevelsOutcome>({
      id: taskId,
      kind: "levels-eval",
      label: `Avaliando atributos: ${workTitle}`,
      href: `/catalog/${workId}`,
      run: async () => {
        const r = await evaluateWorkLevelsAction(workId, { confirmedMaxUsd, proceedWithoutReviews: semReviews })
        // As actions daqui devolvem o erro em vez de lançar: sem o throw, o indicador diria "pronto" para uma falha.
        if (r.kind === "error") throw new Error(r.error)
        if (r.kind === "disabled") throw new Error(r.message)
        return r
      },
      successToast: (r) =>
        r.kind === "done" && r.becameCurrent
          ? {
              message: `Atributos de "${workTitle}" atualizados (${formatUsd(r.costUsd)})`,
              action: { label: "Ver", href: `/catalog/${workId}` },
            }
          : null,
      onDone: (r) => {
        // O custo mudou entre a estimativa e a confirmação (as reviews mudaram): pergunta de novo, sem cobrar.
        if (perguntar(r)) return
        if (r.kind !== "done") return
        if (r.becameCurrent) {
          setAviso(
            `Atributos atualizados (custou ${formatUsd(r.costUsd)}). A Nota Prevista e a Chance mudam no próximo recálculo (“Recalcular notas”, sem custo).`,
          )
        } else {
          const msg =
            `A resposta da IA foi recusada pela conferência (${r.problems.slice(0, 2).join("; ")}). Custou ${formatUsd(r.costUsd)}. ` +
            (evaluated ? "A avaliação anterior continua em vigor." : "A obra continua com a avaliação pendente.")
          setAviso(msg)
          toast.error(msg)
        }
        refresh()
      },
      onError: (err) => setAviso(err instanceof Error ? err.message : String(err)),
    })
  }

  return (
    <div className="space-y-2 text-sm">
      {pergunta?.tipo === "custo" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            {/* Esperado e teto lado a lado: UMA régua (regra do dinheiro). */}
            {(() => {
              const r = makeUsdScale(pergunta.esperado, pergunta.maximo)
              const lidas = `${pergunta.reviews} ${pergunta.reviews === 1 ? "review" : "reviews"}`
              return `Avaliar os 15 atributos em níveis (lê ${lidas}) custa por volta de ${r.format(pergunta.esperado)}, no máximo ${r.format(pergunta.maximo)}. Só é cobrado se você confirmar.`
            })()}
          </span>
          <Button size="sm" disabled={running} onClick={() => avaliar(pergunta.maximo)}>{confirmLabel}</Button>
          <Button size="sm" variant="ghost" onClick={() => setPergunta(null)}>Cancelar</Button>
        </div>
      ) : pergunta?.tipo === "reviews" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Sem reviews externas: a avaliação se apoia só na sinopse e nas tags.</span>
          <Button size="sm" disabled={estimating} onClick={() => { setSemReviews(true); estimar(true) }}>Continuar mesmo assim</Button>
          <Button size="sm" variant="ghost" onClick={() => setPergunta(null)}>Cancelar</Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" disabled={estimating || running} onClick={() => estimar()}>
          {running ? "Avaliando…" : estimating ? "Calculando o custo…" : label}
        </Button>
      )}
      {estimating && (
        <p className="text-xs text-muted-foreground">Buscando as reviews atuais para calcular o custo. Pode levar até um minuto; nada é cobrado nesta etapa.</p>
      )}
      {aviso && <p className="text-xs text-muted-foreground">{aviso}</p>}
    </div>
  )
}
