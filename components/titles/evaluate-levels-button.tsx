"use client"

import { useState, useTransition } from "react"
import { Button } from "@/components/ui/button"
import { evaluateWorkLevelsAction } from "@/server/actions/attribute-levels"
import { makeUsdScale } from "@/lib/format/money"
import { useRefresh } from "@/lib/use-refresh"

/**
 * "Avaliar atributos (níveis)" — só renderizado pela página quando a avaliação pelo app está LIGADA e quem
 * olha é a curadoria. Duas perguntas antes de gastar, como a v32: sem reviews, e o custo (o teto vem do
 * servidor, pelas fórmulas do avaliador validado).
 */
export function EvaluateLevelsButton({ workId, label }: { workId: string; label: string }) {
  const refresh = useRefresh()
  const [pending, start] = useTransition()
  const [pergunta, setPergunta] = useState<null | { tipo: "custo"; esperado: number; maximo: number } | { tipo: "reviews" }>(null)
  const [semReviews, setSemReviews] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  const rodar = (confirmedMaxUsd?: number, proceedWithoutReviews = semReviews) =>
    start(async () => {
      setAviso(null)
      const r = await evaluateWorkLevelsAction(workId, { confirmedMaxUsd, proceedWithoutReviews })
      if (r.kind === "needs_cost_confirmation") setPergunta({ tipo: "custo", esperado: r.expectedUsd, maximo: r.maxUsd })
      else if (r.kind === "needs_review_confirmation") setPergunta({ tipo: "reviews" })
      else {
        setPergunta(null)
        if (r.kind === "done") {
          setAviso(r.becameCurrent ? "Avaliação nova em vigor. A Nota Prevista aparece no próximo recálculo." : `A resposta foi recusada pela conferência (${r.problems.slice(0, 2).join("; ")}). Nada mudou na obra.`)
          refresh()
        } else setAviso(r.kind === "disabled" ? r.message : r.error)
      }
    })

  return (
    <div className="space-y-2 text-sm">
      {pergunta?.tipo === "custo" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            {/* Esperado e teto lado a lado: UMA régua (regra do dinheiro). */}
            {(() => {
              const r = makeUsdScale(pergunta.esperado, pergunta.maximo)
              return `Custa por volta de ${r.format(pergunta.esperado)} (até ${r.format(pergunta.maximo)}).`
            })()}
          </span>
          <Button size="sm" disabled={pending} onClick={() => rodar(pergunta.maximo)}>Avaliar</Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setPergunta(null)}>Cancelar</Button>
        </div>
      ) : pergunta?.tipo === "reviews" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Sem reviews externas: a avaliação se apoia só na sinopse e nas tags.</span>
          <Button size="sm" disabled={pending} onClick={() => { setSemReviews(true); rodar(undefined, true) }}>Avaliar mesmo assim</Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setPergunta(null)}>Cancelar</Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => rodar()}>
          {pending ? "Avaliando…" : label}
        </Button>
      )}
      {aviso && <p className="text-xs text-muted-foreground">{aviso}</p>}
    </div>
  )
}
