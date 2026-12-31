// ============================================================
// Filtros por NÍVEL (mig 233) — dono único, puro
// ============================================================
// URL: `nv_<atributo>=<de>-<até>` nos ordenados (posições na tabela, 0 = primeiro nível) e
// `nv_<atributo>=<i>.<j>…` nas categorias (Época, Região, Dinamismo) — "é um de". O valor é o ÍNDICE do
// nível na ferramenta congelada (`niveis-b1`): estável enquanto a versão do prompt for a mesma.
//
// 🔴 Obra PENDENTE nunca passa num filtro por nível (não há nível para comparar) — e ela não some calada:
// `applyLevelFilters` devolve quantas pendentes ficaram de fora, para a tela dizer isso.
// 🔴 Atributo sob lacre não é filtrável (filtrar por ele revelaria o nível obra a obra): o parâmetro é
// ignorado e a tela não oferece o controle.

import { LEVEL_ATTRIBUTES, LEVEL_ATTRIBUTES_BY_FIELD, adultLevelFor, isLevelSealed, sealedLevelAttributes } from "@/lib/attributes/levels"
import type { WorkLevels } from "@/lib/attributes/levels"

export const LEVEL_FILTER_PARAM_PREFIX = "nv_"

/**
 * "Avaliação dos atributos" (coluna "Atrib."): `?atrib=avaliadas` ou `?atrib=pendentes`. Dono único do nome
 * do parâmetro e dos valores — as três páginas e o painel de filtros leem daqui.
 */
export const LEVELS_STATUS_PARAM = "atrib"
export const LEVELS_STATUS_VALUES = { evaluated: "avaliadas", pending: "pendentes" } as const

export function parseLevelsStatus(get: (key: string) => string | null | undefined): "evaluated" | "pending" | undefined {
  const v = get(LEVELS_STATUS_PARAM)
  if (v === LEVELS_STATUS_VALUES.evaluated) return "evaluated"
  if (v === LEVELS_STATUS_VALUES.pending) return "pending"
  return undefined
}

/**
 * Como cada atributo se filtra (mockup dos filtros, decisão 53, 27/12/2026): faixa "a partir de / até" nos
 * ordenados; "é um de" (seleção múltipla) em Época, Região e Dinamismo — e em Opinião, que é ordenada no
 * modelo mas tem três posições que se leem como escolhas.
 */
export const LEVEL_FILTER_KIND: Readonly<Record<string, "range" | "set">> = Object.fromEntries(
  [...LEVEL_ATTRIBUTES_BY_FIELD_ENTRIES()].map(([campo, a]) => [
    campo,
    a.tipo === "categoria" || campo === "opiniao_protagonista" ? "set" : "range",
  ]),
)
function LEVEL_ATTRIBUTES_BY_FIELD_ENTRIES() {
  return LEVEL_ATTRIBUTES_BY_FIELD.entries()
}

/** Os grupos do painel (decisão 53): a ordem em que a tela os mostra. Atributo sob lacre é omitido. */
export const LEVEL_FILTER_GROUPS: ReadonlyArray<{ label: string; attributes: readonly string[] }> = [
  { label: "Romance e relação", attributes: ["romance", "dinamica", "conteudo_adulto"] },
  { label: "Tom", attributes: ["humor", "drama", "tragedia", "angustia"] },
  { label: "Ambientação", attributes: ["epoca", "regiao", "fantasia", "ficcao_cientifica"] },
  { label: "Protagonista, trama e arte", attributes: ["dinamismo", "protagonista_marcante", "opiniao_protagonista", "arte"] },
]

export type LevelFilter =
  | { attribute: string; kind: "range"; from: number; to: number }
  | { attribute: string; kind: "set"; indices: number[] }

/** Nível de UMA obra como as listas o carregam (sem texto). */
export interface ListLevel {
  level: string
  index: number
  ordered: boolean
  lowConfidence: boolean
}
export type ListLevels = Record<string, ListLevel>

/** Lê os filtros de uma query string (URLSearchParams ou objeto). Valor inválido é ignorado. */
export function parseLevelFilters(
  get: (key: string) => string | null | undefined,
  sealed: ReadonlySet<string> = sealedLevelAttributes(),
): LevelFilter[] {
  const out: LevelFilter[] = []
  for (const [campo, a] of LEVEL_ATTRIBUTES_BY_FIELD) {
    if (isLevelSealed(campo, sealed)) continue
    const raw = get(`${LEVEL_FILTER_PARAM_PREFIX}${campo}`)
    if (!raw) continue
    const max = a.niveis.length - 1
    if (LEVEL_FILTER_KIND[campo] === "range") {
      const m = /^(\d+)-(\d+)$/.exec(raw)
      if (!m) continue
      const from = Math.min(Number(m[1]), Number(m[2]))
      const to = Math.max(Number(m[1]), Number(m[2]))
      if (to > max || (from === 0 && to === max)) continue // a escala inteira não filtra nada
      out.push({ attribute: campo, kind: "range", from, to })
    } else {
      const indices = [...new Set(raw.split(".").map(Number))].filter((i) => Number.isInteger(i) && i >= 0 && i <= max).sort((x, y) => x - y)
      if (!indices.length || indices.length === a.niveis.length) continue
      out.push({ attribute: campo, kind: "set", indices })
    }
  }
  return out
}

/** O valor de URL de um filtro (o inverso de `parseLevelFilters`). `null` = sem filtro. */
export function levelFilterParam(f: LevelFilter): string {
  return f.kind === "range" ? `${f.from}-${f.to}` : f.indices.join(".")
}

export function matchesLevelFilters(levels: ListLevels | null, filters: readonly LevelFilter[]): boolean {
  if (!filters.length) return true
  if (!levels) return false
  for (const f of filters) {
    const v = levels[f.attribute]
    if (!v) return false
    if (f.kind === "range" ? v.index < f.from || v.index > f.to : !f.indices.includes(v.index)) return false
  }
  return true
}

/**
 * Aplica os filtros e conta as PENDENTES que ficaram de fora só por não terem nível (as que cairiam por
 * outro filtro já foram tiradas antes — quem chama aplica isto por último entre os filtros de obra).
 */
export function applyLevelFilters<T>(
  entries: readonly T[],
  levelsOf: (e: T) => ListLevels | null,
  filters: readonly LevelFilter[],
): { kept: T[]; pendingExcluded: number } {
  if (!filters.length) return { kept: [...entries], pendingExcluded: 0 }
  let pendingExcluded = 0
  const kept: T[] = []
  for (const e of entries) {
    const lv = levelsOf(e)
    if (!lv) {
      pendingExcluded++
      continue
    }
    if (matchesLevelFilters(lv, filters)) kept.push(e)
  }
  return { kept, pendingExcluded }
}

/** Texto do resumo de um filtro ("Romance: Forte a Central"), para chips e avisos. */
export function describeLevelFilter(f: LevelFilter): string {
  const a = LEVEL_ATTRIBUTES_BY_FIELD.get(f.attribute)
  if (!a) return f.attribute
  if (f.kind === "range") {
    const de = a.niveis[f.from]
    const ate = a.niveis[f.to]
    return f.from === f.to ? `${a.nome}: ${de}` : `${a.nome}: ${de} a ${ate}`
  }
  return `${a.nome}: ${f.indices.map((i) => a.niveis[i]).join(" ou ")}`
}

/**
 * Os níveis de UMA obra como as listas os carregam: sem texto e SEM os atributos sob lacre (eles não
 * chegam nem ao cliente). Obra com duas versões: o Conteúdo Adulto da edição de contexto.
 */
export function listLevelsFrom(levels: WorkLevels, edition: "normal" | "r18" | null, sealed = sealedLevelAttributes()): ListLevels {
  const out: ListLevels = {}
  for (const a of LEVEL_ATTRIBUTES) {
    if (isLevelSealed(a.campo, sealed)) continue
    const v = a.campo === "conteudo_adulto" ? adultLevelFor(levels, levels.twoVersions ? edition ?? "normal" : null) : levels.attrs[a.campo]
    if (!v) continue
    out[a.campo] = { level: v.level, index: a.niveis.indexOf(v.level), ordered: a.tipo === "ordenado", lowConfidence: v.lowConfidence }
  }
  return out
}

/** O nível ORDENADO em degraus iguais de 0 a 10 (o "nível → número" do plano); categoria ⇒ null. */
export function levelDegree(v: ListLevel | null | undefined, attribute?: string): number | null {
  if (!v || !v.ordered) return null
  const a = attribute ? LEVEL_ATTRIBUTES_BY_FIELD.get(attribute) : undefined
  const total = a ? a.niveis.length : null
  if (total != null) return (v.index / (total - 1)) * 10
  return null
}

/** Os ordenados que podem aparecer como "o que distingue esta obra das vizinhas" (sem os lacrados). */
export const DIFFERENTIATOR_ATTRIBUTES: readonly string[] = LEVEL_ATTRIBUTES.filter(
  (a) => a.tipo === "ordenado" && !isLevelSealed(a.campo),
).map((a) => a.campo)

/**
 * O diferencial em PALAVRA, para chip e texto: "Romance: Central". O `diff` é a distância em degraus
 * (0–10) só para ORDENAR os diferenciais — nunca é impresso, porque "+2,5" leria como nota da v32.
 */
export function differentiatorText(
  slug: string,
  levels: ListLevels | null | undefined,
): { name: string; level: string } | null {
  const a = LEVEL_ATTRIBUTES_BY_FIELD.get(slug)
  const v = levels?.[slug]
  if (!a || !v || isLevelSealed(slug)) return null
  return { name: a.nome, level: v.level }
}

/**
 * Os atributos ORDENADOS em degraus (0–10) por campo — o que o refino por mood e o comparador usam para
 * ORDENAR. Nunca é impresso; obra pendente devolve `{}` (dimensão neutra no mood).
 */
export function levelDegreeMap(levels: ListLevels | null | undefined): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  if (!levels) return out
  for (const [campo, v] of Object.entries(levels)) out[campo] = levelDegree(v, campo)
  return out
}
