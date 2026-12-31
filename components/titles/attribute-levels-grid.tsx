"use client"

import { useState } from "react"
import { cn } from "@/lib/utils"

/**
 * Os 15 atributos em NÍVEIS, na mesma grade compacta das antigas "Notas por critério"
 * (`criteria-grid.tsx`): a lista mostra nome, nível e uma barra discreta; o detalhe de UM atributo abre
 * por vez — ao lado (card largo) ou logo abaixo da linha (card estreito). Mesmo componente, mesma
 * régua de altura: não é reformulação visual, é a troca do conteúdo.
 *
 * ⚠️ O nível é PALAVRA, nunca número: "Forte" não vira "7,5". Os ordenados ganham a barra de k
 * degraus (posição, não valor); as três categorias (Época, Região, Dinamismo) não têm barra — não há
 * "mais" nem "menos" entre elas.
 *
 * 🔴 Atributo sob LACRE: a linha diz só o nome e "sob lacre"; o nível, a justificativa e a escala
 * NÃO chegam ao cliente (o servidor nem os manda).
 */

export interface AttributeLevelItem {
  campo: string
  nome: string
  /** `null` quando o atributo está sob lacre. */
  nivel: string | null
  /** Ordenados: posição 1..total. Categorias e lacrados: null. */
  posicao: number | null
  total: number | null
  categoria: boolean
  baixaConfianca: boolean
  selado: boolean
  /** O detalhe, pronto do servidor (escala, justificativa, versões, procedência). */
}

export function AttributeLevelsGrid({ items, detalhes }: { items: AttributeLevelItem[]; detalhes: React.ReactNode[] }) {
  const [aberto, setAberto] = useState<number>(() => Math.max(0, items.findIndex((i) => !i.selado)))

  return (
    <div className="@container">
      <div className="grid gap-4 @2xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)] @2xl:items-start">
        <ul className="flex flex-col">
          {items.map((c, i) => {
            const ativo = aberto === i
            return (
              <li key={c.campo} className="border-b border-border/40 last:border-b-0">
                <button
                  type="button"
                  onClick={() => setAberto(ativo ? -1 : i)}
                  aria-expanded={ativo}
                  aria-controls={`atributo-${c.campo}`}
                  className={cn(
                    "grid w-full grid-cols-[1fr_auto] items-center gap-x-2.5 gap-y-1 rounded-md px-2 py-2 text-left",
                    "transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    ativo && "bg-muted/40",
                  )}
                >
                  <span className="truncate text-sm font-medium text-foreground">{c.nome}</span>
                  <span
                    className={cn(
                      "flex shrink-0 items-center gap-1 text-right text-xs",
                      c.selado ? "italic text-muted-foreground" : "font-semibold text-foreground/90",
                    )}
                  >
                    {c.selado ? "sob lacre" : c.nivel}
                    {c.baixaConfianca && !c.selado && (
                      <span
                        className="grid h-4 w-4 place-items-center rounded-full border border-border text-[10px] font-bold text-muted-foreground"
                        title="A IA marcou baixa confiança neste atributo"
                        aria-label="baixa confiança"
                      >
                        ?
                      </span>
                    )}
                  </span>
                  {c.posicao != null && c.total != null && !c.selado ? (
                    <NivelBarra posicao={c.posicao} total={c.total} nivel={c.nivel} />
                  ) : (
                    <span className="col-span-2 h-1" aria-hidden />
                  )}
                </button>
                {ativo && (
                  <div id={`atributo-${c.campo}`} className="px-2 pb-3 @2xl:hidden">
                    {detalhes[i]}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <div className="hidden @2xl:block @2xl:sticky @2xl:top-4">
          {aberto >= 0 && items[aberto] ? (
            <div className="rounded-lg border bg-muted/20 p-4">{detalhes[aberto]}</div>
          ) : (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              Escolha um atributo para ler a justificativa.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/** Os k degraus do atributo, com o do nível destacado. Acromática, como a barra de faixa antiga. */
function NivelBarra({ posicao, total, nivel }: { posicao: number; total: number; nivel: string | null }) {
  return (
    <span className="col-span-2 grid gap-0.5" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
      {Array.from({ length: total }, (_, k) => (
        <span
          key={k}
          className={cn(
            "h-1 rounded-sm",
            k === posicao - 1 ? "bg-foreground/70" : k < posicao - 1 ? "bg-foreground/25" : "bg-foreground/10",
          )}
        />
      ))}
      {nivel && <span className="sr-only">{`Nível ${posicao} de ${total}: ${nivel}`}</span>}
    </span>
  )
}
