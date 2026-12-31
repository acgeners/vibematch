import { cn } from "@/lib/utils"
import { LEVEL_ATTRIBUTES_BY_FIELD } from "@/lib/attributes/levels"
import type { ListLevel, ListLevels } from "@/lib/attributes/level-filters"

/**
 * A célula de UM atributo em nível nas tabelas (Ranking, Catálogo, Favoritos). Mesma densidade da antiga
 * célula de critério: os ordenados viram uma barra de degraus (a posição, nunca um número), as categorias
 * uma palavra curta; o nome do nível vai no `title`. Obra pendente mostra "—" dizendo por quê.
 */
export function LevelCell({ levels, attribute }: { levels: ListLevels | null | undefined; attribute: string }) {
  const a = LEVEL_ATTRIBUTES_BY_FIELD.get(attribute)
  if (!levels) {
    return (
      <span className="text-xs text-muted-foreground/60" title="Avaliação dos atributos pendente">
        —
      </span>
    )
  }
  const v: ListLevel | undefined = levels[attribute]
  if (!v || !a) return <span className="text-xs text-muted-foreground/60">—</span>
  const titulo = `${a.nome}: ${v.level}${v.lowConfidence ? " (baixa confiança)" : ""}`
  if (!v.ordered) {
    return (
      <span className="block truncate text-[11px] text-foreground/80" title={titulo}>
        {v.level}
      </span>
    )
  }
  const total = a.niveis.length
  return (
    // A baixa confiança fica só no texto de ajuda: a marca da B aparece na maioria das respostas, e um
    // "?" em quase toda célula viraria ruído (o plano: mostrar por atributo, na ficha).
    <span className="mx-auto flex w-10 flex-col items-center gap-0.5" title={titulo} aria-label={titulo}>
      <span className="grid w-full gap-px" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
        {Array.from({ length: total }, (_, k) => (
          <span
            key={k}
            className={cn(
              "h-1.5 rounded-[1px]",
              k === v.index ? "bg-foreground/75" : k < v.index ? "bg-foreground/30" : "bg-foreground/10",
            )}
          />
        ))}
      </span>
    </span>
  )
}
