"use client"

import type { ReactNode } from "react"
import { formatProvenanceWhen } from "@/lib/date-utils"

/**
 * Coluna "Atrib." (decisão da curadora, 31/12/2026; temporária): a obra já tem a avaliação dos atributos
 * em níveis? ✓ discreto quando tem, com a data no tooltip; célula VAZIA quando ainda não tem — sem ícone
 * de pendência. Mesmo componente no Catálogo, nos Favoritos e no Ranking.
 */
export function LevelsStatusCell({ evaluatedAt }: { evaluatedAt: string | null | undefined }) {
  if (!evaluatedAt) return null
  const quando = formatProvenanceWhen(evaluatedAt)
  return (
    <span
      className="text-sm text-muted-foreground"
      title={quando ? `Atributos avaliados em níveis: ${quando}` : "Atributos avaliados em níveis"}
      aria-label="Atributos avaliados"
    >
      ✓
    </span>
  )
}

export const PRE_LEVELS_EXPECTED_HINT =
  "Nota Prevista anterior (de 31/12, do modelo antigo): esta obra ainda não tem a avaliação nova dos atributos. Quando for avaliada, entra a nota nova."

/**
 * Moldura tracejada da Nota Prevista ANTERIOR (obra pendente, no Ranking, no Catálogo e nos Favoritos). A cor da nota fica — ela
 * diz a faixa; o tracejado diz que o número não é o do modelo de hoje. Mesma convenção da Prioridade
 * refinada pelo mood: borda tracejada = "este número não é o calculado agora".
 */
export function PreLevelsExpectedFrame({ children }: { children: ReactNode }) {
  return (
    // CONTORNO (outline) e não borda: não ocupa largura. No modo Agrupar a coluna tem 58px, e uma moldura com
    // borda + respiro empurrava a nota para fora da célula (medido em 31/12/2026: "8.0" cortado à direita).
    <span
      className="inline-flex rounded-md outline-1 outline-offset-2 outline-dashed outline-foreground/55"
      title={PRE_LEVELS_EXPECTED_HINT}
    >
      {children}
    </span>
  )
}
