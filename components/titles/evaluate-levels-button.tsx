"use client"

import { useState } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { evaluateWorkLevelsAction } from "@/server/actions/attribute-levels"
import type { EvaluateLevelsOutcome } from "@/server/attributes/evaluate-levels"
import { useAppTasks } from "@/components/tasks/use-app-tasks"
import { runTask } from "@/lib/tasks-store"
import { formatUsd, makeUsdScale } from "@/lib/format/money"
import { useRefresh } from "@/lib/use-refresh"

/** Esperado e teto lado a lado: UMA régua (regra do dinheiro). Serve ao botão e à pergunta de custo. */
function reguaDeCusto(esperado: number, maximo: number) {
  const r = makeUsdScale(esperado, maximo)
  return { esperado: r.format(esperado), maximo: r.format(maximo) }
}

/**
 * "Avaliar com IA" / "Reavaliar com IA" no cartão Atributos — a avaliação dos 15 atributos em NÍVEIS
 * (configuração B). Só renderizado pela página quando a avaliação pelo app está LIGADA e quem olha é a
 * curadoria.
 *
 * Um clique só (decisão da curadora, 31/12/2026): o botão mostra o custo aproximado e já dispara a avaliação
 * (azul, `runTask`: grava no banco, então segue viva se você sair da página), confirmando o teto FIXO
 * (`NIVEIS_TETO_AVULSO_USD`, que a página passa). Até 31/12 havia uma etapa antes, só para calcular o custo da obra;
 * ela saiu porque o custo quase não varia entre obras. O servidor continua recusando chamar o provider sem teto
 * confirmado: se o máximo desta obra passar do teto fixo, ou se ela não tiver review nenhuma, ele devolve a pergunta
 * antes de cobrar, e ela aparece aqui.
 */
export function EvaluateLevelsButton({
  workId,
  workTitle,
  label,
  evaluated,
  approxUsd,
  ceilingUsd,
}: {
  workId: string
  workTitle: string
  label: string
  /** A obra já tem uma avaliação em níveis em vigor (o texto do resultado inválido muda). */
  evaluated: boolean
  /** Custo aproximado de uma avaliação avulsa (`custoAproximadoAvulso`). */
  approxUsd: number
  /** Teto fixo confirmado pelo clique (`NIVEIS_TETO_AVULSO_USD`). */
  ceilingUsd: number
}) {
  const refresh = useRefresh()
  const taskId = `levels-eval:${workId}`
  const running = useAppTasks().some((t) => t.id === taskId && t.status === "running")
  const [pergunta, setPergunta] = useState<
    null | { tipo: "custo"; esperado: number; maximo: number; reviews: number } | { tipo: "reviews" }
  >(null)
  const [semReviews, setSemReviews] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  const confirmLabel = evaluated ? "Reavaliar" : "Avaliar"
  const custo = reguaDeCusto(approxUsd, ceilingUsd)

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

  // A avaliação paga, com o teto confirmado. Tarefa durável (grava no banco).
  const avaliar = (confirmedMaxUsd: number, proceedWithoutReviews: boolean) => {
    setPergunta(null)
    setAviso(null)
    runTask<EvaluateLevelsOutcome>({
      id: taskId,
      kind: "levels-eval",
      label: `Avaliando atributos: ${workTitle}`,
      href: `/catalog/${workId}`,
      run: async () => {
        const r = await evaluateWorkLevelsAction(workId, { confirmedMaxUsd, proceedWithoutReviews })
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
        // O máximo desta obra passou do teto, ou ela não tem review: pergunta, sem ter cobrado nada.
        if (perguntar(r)) return
        if (r.kind !== "done") return
        if (r.becameCurrent) {
          // Salva e em vigor, mas um passo depois dela falhou: avisa sem chamar de erro (a avaliação vale).
          if (r.warning) toast.warning(r.warning)
          setAviso(
            `Atributos atualizados (custou ${formatUsd(r.costUsd)}). A Nota Prevista e a Chance mudam no próximo recálculo (“Recalcular notas”, sem custo).` +
              (r.warning ? ` ${r.warning}` : ""),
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
            {(() => {
              const r = reguaDeCusto(pergunta.esperado, pergunta.maximo)
              const lidas = `${pergunta.reviews} ${pergunta.reviews === 1 ? "review" : "reviews"}`
              return `Esta obra passa do teto de ${formatUsd(ceilingUsd)}: avaliar (lê ${lidas}) custa por volta de ${r.esperado}, no máximo ${r.maximo}. Só é cobrado se você confirmar.`
            })()}
          </span>
          <Button size="sm" disabled={running} onClick={() => avaliar(pergunta.maximo, semReviews)}>{confirmLabel}</Button>
          <Button size="sm" variant="ghost" onClick={() => setPergunta(null)}>Cancelar</Button>
        </div>
      ) : pergunta?.tipo === "reviews" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Sem reviews externas: a avaliação se apoia só na sinopse e nas tags.</span>
          <Button size="sm" disabled={running} onClick={() => { setSemReviews(true); avaliar(ceilingUsd, true) }}>Continuar mesmo assim</Button>
          <Button size="sm" variant="ghost" onClick={() => setPergunta(null)}>Cancelar</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {/* A identidade dos botões que chamam a IA (a de "Analisar abertura" e do "Avaliar com IA" da v32): ✨ na cor
              do botão junto do verbo, e o custo FORA do botão, uma vez só, em texto pequeno ao lado. */}
          <Button size="sm" variant="outline" disabled={running} onClick={() => avaliar(ceilingUsd, semReviews)}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {running ? "Avaliando…" : label}
          </Button>
          <span className="text-[11px] text-muted-foreground/80">
            {running
              ? "Buscando as reviews atuais e avaliando. Pode levar alguns minutos; pode sair da página."
              : `~${custo.esperado} · até ${custo.maximo} (acima disso, pergunta antes)`}
          </span>
        </div>
      )}
      {aviso && <p className="text-xs text-muted-foreground">{aviso}</p>}
    </div>
  )
}
