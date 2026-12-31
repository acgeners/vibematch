"use client"

import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import { LEVEL_ATTRIBUTES_BY_FIELD, isLevelSealed, sealedLevelAttributes } from "@/lib/attributes/levels"
import {
  LEVEL_FILTER_GROUPS,
  LEVEL_FILTER_KIND,
  LEVEL_FILTER_PARAM_PREFIX,
  LEVELS_STATUS_PARAM,
  LEVELS_STATUS_VALUES,
  levelFilterParam,
  parseLevelFilters,
  parseLevelsStatus,
} from "@/lib/attributes/level-filters"
import { filterSegmentClass, filterSegmentRole } from "@/lib/ui/filter-segment-tone"
import type { LevelFilter } from "@/lib/attributes/level-filters"

/**
 * Os filtros por NÍVEL dos atributos (mig 233), no lugar dos limiares em pontos da v32. Estrutura do
 * mockup aprovado (decisão 53): quatro grupos; faixa de duas alças nos ordenados (passo = um nível) e
 * seleção múltipla nas categorias e na Opinião; "Qualquer" quando nada está escolhido.
 *
 * Escreve no RASCUNHO do painel (`updateParams`), como todo controle daqui — só "Aplicar filtros" navega.
 * Atributo sob lacre não aparece (filtrar por ele revelaria o nível obra a obra).
 */
export function LevelFilterControls({
  searchParams,
  updateParams,
}: {
  searchParams: Pick<URLSearchParams, "get">
  updateParams: (updates: Record<string, string | null>) => void
}) {
  const sealed = sealedLevelAttributes()
  const ativos = new Map(parseLevelFilters((k) => searchParams.get(k), sealed).map((f) => [f.attribute, f]))
  const gravar = (campo: string, f: LevelFilter | null) =>
    updateParams({ [`${LEVEL_FILTER_PARAM_PREFIX}${campo}`]: f ? levelFilterParam(f) : null })
  // "Avaliação dos atributos" (a coluna "Atrib."): Todas · Avaliadas · Pendentes. Com "Pendentes" os filtros
  // por nível ficam desligados — pendente não tem nível — e o servidor também os ignora.
  const status = parseLevelsStatus((k) => searchParams.get(k))
  const soPendentes = status === "pending"
  const opcoes: Array<[string | null, string, string]> = [
    [null, "Todas", "Todas as obras, com e sem a avaliação nova dos atributos."],
    [LEVELS_STATUS_VALUES.evaluated, "Avaliadas", "Só as obras que já têm a avaliação dos atributos em níveis."],
    [LEVELS_STATUS_VALUES.pending, "Pendentes", "Só as obras que ainda não têm a avaliação nova dos atributos."],
  ]
  const ativa = (v: string | null) => (v == null ? status == null : status != null && LEVELS_STATUS_VALUES[status] === v)

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Obras com a avaliação dos atributos pendente ficam de fora de qualquer filtro por atributo — a lista diz quantas.
      </p>
      <div className="flex flex-wrap items-center gap-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80">Avaliação dos atributos</p>
        <div className="inline-flex rounded-md border border-border/70 bg-background/60 p-0.5" role="group" aria-label="Avaliação dos atributos">
          {opcoes.map(([v, rotulo, dica]) => (
            <button
              key={rotulo}
              type="button"
              aria-pressed={ativa(v)}
              title={dica}
              className={filterSegmentClass(ativa(v), filterSegmentRole(v))}
              onClick={() => updateParams({ [LEVELS_STATUS_PARAM]: v })}
            >
              {rotulo}
            </button>
          ))}
        </div>
      </div>
      {soPendentes && (
        <p className="text-xs text-sky-600 dark:text-sky-300">
          Obras pendentes não têm níveis: os filtros por atributo abaixo ficam desligados enquanto “Pendentes” estiver marcado.
        </p>
      )}
      <div className={cn("space-y-4", soPendentes && "pointer-events-none opacity-45")} aria-disabled={soPendentes || undefined}>
      {LEVEL_FILTER_GROUPS.map((g) => {
        const attrs = g.attributes.filter((c) => !isLevelSealed(c, sealed) && LEVEL_ATTRIBUTES_BY_FIELD.has(c))
        if (!attrs.length) return null
        return (
          <div key={g.label} className="space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80">{g.label}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {attrs.map((campo) => {
                const a = LEVEL_ATTRIBUTES_BY_FIELD.get(campo)!
                const f = ativos.get(campo) ?? null
                return LEVEL_FILTER_KIND[campo] === "set" ? (
                  <SetControl key={campo} nome={a.nome} niveis={a.niveis} filtro={f} onChange={(next) => gravar(campo, next && { attribute: campo, kind: "set", indices: next })} />
                ) : (
                  <RangeControl key={campo} nome={a.nome} niveis={a.niveis} filtro={f} onChange={(de, ate) =>
                    gravar(campo, de === 0 && ate === a.niveis.length - 1 ? null : { attribute: campo, kind: "range", from: de, to: ate })} />
                )
              })}
            </div>
          </div>
        )
      })}
      </div>
    </div>
  )
}

function RangeControl({ nome, niveis, filtro, onChange }: {
  nome: string
  niveis: readonly string[]
  filtro: LevelFilter | null
  onChange: (de: number, ate: number) => void
}) {
  const max = niveis.length - 1
  const [de, ate] = filtro && filtro.kind === "range" ? [filtro.from, filtro.to] : [0, max]
  const qualquer = de === 0 && ate === max
  return (
    <div className="rounded-md border border-border/60 px-3 py-2.5">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{nome}</span>
        <span className={cn("truncate text-xs", qualquer ? "text-muted-foreground" : "font-semibold text-foreground")}>
          {qualquer ? "Qualquer" : de === ate ? niveis[de] : `${niveis[de]} a ${niveis[ate]}`}
        </span>
      </div>
      <Slider min={0} max={max} step={1} value={[de, ate]} minStepsBetweenThumbs={0} onValueChange={(v) => onChange(v[0], v[1])} aria-label={`${nome}: faixa de níveis`} />
      <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
        <span className="truncate">{niveis[0]}</span>
        <span className="truncate">{niveis[max]}</span>
      </div>
    </div>
  )
}

function SetControl({ nome, niveis, filtro, onChange }: {
  nome: string
  niveis: readonly string[]
  filtro: LevelFilter | null
  onChange: (indices: number[] | null) => void
}) {
  const marcados = new Set(filtro && filtro.kind === "set" ? filtro.indices : [])
  const alternar = (i: number) => {
    const next = new Set(marcados)
    if (next.has(i)) next.delete(i)
    else next.add(i)
    onChange(next.size === 0 || next.size === niveis.length ? null : [...next].sort((x, y) => x - y))
  }
  return (
    <div className="rounded-md border border-border/60 px-3 py-2.5">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{nome}</span>
        {marcados.size === 0 && <span className="text-xs text-muted-foreground">Qualquer</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {niveis.map((n, i) => (
          <button
            key={n}
            type="button"
            onClick={() => alternar(i)}
            aria-pressed={marcados.has(i)}
            className={cn(
              "rounded-md border px-2 py-1 text-xs transition-colors",
              marcados.has(i) ? "border-primary bg-primary/15 font-medium text-foreground" : "border-border/70 text-muted-foreground hover:bg-muted/50",
            )}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  )
}
