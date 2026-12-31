import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { LEVEL_ATTRIBUTES, isLevelSealed } from "@/lib/attributes/levels"
import type { ListLevels } from "@/lib/attributes/level-filters"
import { INTEREST_NONE } from "@/lib/interest-sentinels"
import {
  READING_ATTRIBUTE_FIELDS,
  READING_NOTE_FIELDS,
  READING_SCORE_FIELDS,
  activeReadingFilterCount,
  clearedReadingFilterParams,
  countReadingWorks,
  matchesReadingFilters,
  parseReadingFilters,
  passesReadingAdultFilter,
  readingEditionFor,
  readingFilterChips,
  readingLevelsFor,
  readingPendingExcludedByLevel,
  readingScoreValue,
} from "@/lib/reading/reading-filters"
import type { ReadingFilterFields, ReadingFilters } from "@/lib/reading/reading-filters"

const obra = (over: Partial<ReadingFilterFields> = {}): ReadingFilterFields => ({
  isAdult: false,
  isMixed: false,
  synopsisQuality: null,
  readEdition: null,
  defaultEdition: null,
  expectedScore: null,
  alignmentScore: null,
  criterionScores: {},
  byEdition: null,
  ...over,
})

const mixed = (over: Partial<ReadingFilterFields> = {}) =>
  obra({
    isMixed: true,
    defaultEdition: "r18",
    criterionScores: { adult_content: 9.5 }, // a nota MISTURADA: nunca pode ser lida
    byEdition: {
      normal: { expectedScore: 8, adultContent: 6 },
      r18: { expectedScore: 7, adultContent: 9.5 },
    },
    ...over,
  })

const filtros = (over: Partial<ReadingFilters> = {}): ReadingFilters => ({
  adult: "all",
  interest: new Set(),
  ranges: {},
  ...over,
})

const campo = (key: string) => READING_SCORE_FIELDS.find((f) => f.key === key)!

/** Níveis SINTÉTICOS (modo dos níveis, mig 233): `{ campo: índice }` → ListLevels. */
const nv = (pairs: Record<string, number>): ListLevels => {
  const out: ListLevels = {}
  for (const [k, i] of Object.entries(pairs)) {
    const a = LEVEL_ATTRIBUTES.find((x) => x.campo === k)!
    out[k] = { level: a.niveis[i], index: i, ordered: a.tipo === "ordenado", lowConfidence: false }
  }
  return out
}
const nivel = (k: string, i: number) => LEVEL_ATTRIBUTES.find((x) => x.campo === k)!.niveis[i]

describe("18+ na lista de leitura: a obra R19 segue a versão que a pessoa lê", () => {
  it("lida na R18 sai de Ocultar e entra em Só 18+", () => {
    const w = mixed({ readEdition: "r18" })
    expect(passesReadingAdultFilter(w, "hide")).toBe(false)
    expect(passesReadingAdultFilter(w, "only")).toBe(true)
  })

  it("lida na normal fica em Ocultar e sai de Só 18+", () => {
    const w = mixed({ readEdition: "normal" })
    expect(passesReadingAdultFilter(w, "hide")).toBe(true)
    expect(passesReadingAdultFilter(w, "only")).toBe(false)
  })

  it("sem versão marcada fica nos dois lados: não dá para afirmar nenhum", () => {
    const w = mixed()
    expect(passesReadingAdultFilter(w, "hide")).toBe(true)
    expect(passesReadingAdultFilter(w, "only")).toBe(true)
  })

  it("obra sem versão segue o gate da obra, e read_edition solta não a muda de lado", () => {
    expect(passesReadingAdultFilter(obra({ isAdult: true }), "hide")).toBe(false)
    expect(passesReadingAdultFilter(obra({ isAdult: true }), "only")).toBe(true)
    expect(passesReadingAdultFilter(obra(), "hide")).toBe(true)
    expect(passesReadingAdultFilter(obra(), "only")).toBe(false)
    expect(passesReadingAdultFilter(obra({ readEdition: "r18" }), "hide")).toBe(true)
  })

  it("Tudo não corta ninguém", () => {
    for (const w of [mixed({ readEdition: "r18" }), obra({ isAdult: true }), obra()]) {
      expect(passesReadingAdultFilter(w, "all")).toBe(true)
    }
  })

  it("reproduz a lista medida em 01/11/2026: 52 obras, 32 em Ocultar e 21 em Só 18+", () => {
    const lista = [
      ...Array.from({ length: 31 }, () => obra()),
      ...Array.from({ length: 12 }, () => obra({ isAdult: true })),
      ...Array.from({ length: 8 }, () => mixed({ readEdition: "r18" })),
      mixed(),
    ]
    expect(lista).toHaveLength(52)
    expect(countReadingWorks(lista, filtros({ adult: "hide" }))).toBe(32)
    expect(countReadingWorks(lista, filtros({ adult: "only" }))).toBe(21)
    expect(countReadingWorks(lista, filtros())).toBe(52)
  })
})

describe("a nota de uma edição nunca vem da outra", () => {
  it("a edição em contexto segue o filtro; sem filtro, a versão lida; sem versão lida, o padrão", () => {
    expect(readingEditionFor(mixed({ readEdition: "r18" }), "hide")).toBe("normal")
    expect(readingEditionFor(mixed({ readEdition: "normal" }), "only")).toBe("r18")
    expect(readingEditionFor(mixed({ readEdition: "normal" }), "all")).toBe("normal")
    expect(readingEditionFor(mixed({ defaultEdition: "normal" }), "all")).toBe("normal")
    expect(readingEditionFor(obra(), "all")).toBeNull()
  })

  // Modo dos níveis (mig 233): o Conteúdo Adulto de uma mixed vem do nível DA VERSÃO.
  const porVersao = { normal: nv({ conteudo_adulto: 2, drama: 1 }), r18: nv({ conteudo_adulto: 6, drama: 1 }) }

  it("conteúdo adulto de uma mixed é o da versão, nunca o da outra", () => {
    const lidaNormal = mixed({ readEdition: "normal", levels: nv({ conteudo_adulto: 6 }), levelsByEdition: porVersao })
    const lidaR18 = mixed({ readEdition: "r18", levels: nv({ conteudo_adulto: 6 }), levelsByEdition: porVersao })
    expect(readingLevelsFor(lidaNormal, "all")?.conteudo_adulto?.level).toBe(nivel("conteudo_adulto", 2))
    expect(readingLevelsFor(lidaR18, "all")?.conteudo_adulto?.level).toBe(nivel("conteudo_adulto", 6))
    // Ocultar 18+ olha a normal mesmo que a pessoa leia a R18.
    expect(readingLevelsFor(lidaR18, "hide")?.conteudo_adulto?.level).toBe(nivel("conteudo_adulto", 2))
  })

  it("versão sem níveis é AUSÊNCIA: o filtro corta, em vez de herdar a outra", () => {
    const w = mixed({
      readEdition: "normal",
      levels: nv({ conteudo_adulto: 6 }),
      levelsByEdition: { normal: null, r18: nv({ conteudo_adulto: 6 }) },
      byEdition: { normal: { expectedScore: null, adultContent: null }, r18: { expectedScore: 7, adultContent: 9.5 } },
    })
    expect(readingScoreValue(w, campo("expected"), "all")).toBeNull()
    const f = filtros({ levelFilters: [{ attribute: "conteudo_adulto", kind: "range", from: 0, to: 6 }] })
    expect(matchesReadingFilters(w, f)).toBe(false)
  })

  it("a Nota Prevista de uma mixed é a da edição, não a coluna da edição padrão", () => {
    const w = mixed({ readEdition: "normal", expectedScore: 7 })
    expect(readingScoreValue(w, campo("expected"), "all")).toBe(8)
  })

  it("o limiar da Prevista olha o número da tela", () => {
    const w = obra({ expectedScore: 7.96 })
    expect(matchesReadingFilters(w, filtros({ ranges: { expected: { min: 8 } } }))).toBe(true)
  })
})

describe("obra sem nota", () => {
  it("sem avaliação (pendente) sai da lista num filtro por nível, nos dois sentidos", () => {
    // A nota da v32 não substitui o nível: obra só com `criterionScores` é pendente.
    const w = obra({ criterionScores: { romance: 8 }, levels: null })
    expect(matchesReadingFilters(w, filtros({ levelFilters: [{ attribute: "angustia", kind: "range", from: 3, to: 4 }] }))).toBe(false)
    expect(matchesReadingFilters(w, filtros({ levelFilters: [{ attribute: "angustia", kind: "range", from: 0, to: 1 }] }))).toBe(false)
  })

  it("continua na lista no filtro de Veredito, como no /ranking", () => {
    expect(matchesReadingFilters(obra(), filtros({ ranges: { align: { min: 80 } } }))).toBe(true)
    expect(matchesReadingFilters(obra({ alignmentScore: 50 }), filtros({ ranges: { align: { min: 80 } } }))).toBe(false)
  })

  it("Ø casa só quem não marcou interesse", () => {
    const f = filtros({ interest: new Set([INTEREST_NONE]) })
    expect(matchesReadingFilters(obra(), f)).toBe(true)
    expect(matchesReadingFilters(obra({ synopsisQuality: "♥♥" }), f)).toBe(false)
  })
})

describe("as contagens são de quantas obras SOBRARIAM", () => {
  const lista = [
    obra({ synopsisQuality: "♥♥♥♥", levels: nv({ drama: 1 }) }),
    obra({ synopsisQuality: "♥♥♥♥", isAdult: true, levels: nv({ drama: 1 }) }),
    obra({ synopsisQuality: "♥♥", levels: nv({ drama: 4 }) }),
    obra({ synopsisQuality: "♥♥♥♥", levels: null }),
  ]
  const poucoDrama = filtros({ levelFilters: [{ attribute: "drama", kind: "range", from: 0, to: 2 }] })

  it("a opção de uma dimensão respeita os filtros das outras", () => {
    expect(countReadingWorks(lista, { ...poucoDrama, adult: "hide" })).toBe(1)
    expect(countReadingWorks(lista, { ...poucoDrama, adult: "only" })).toBe(1)
    expect(countReadingWorks(lista, { ...poucoDrama, interest: new Set(["♥♥"]) })).toBe(0)
  })

  it("as pendentes que o filtro por nível tira são contadas à parte (a tela diz o número)", () => {
    expect(readingPendingExcludedByLevel(lista, poucoDrama)).toBe(1)
    expect(readingPendingExcludedByLevel(lista, { ...poucoDrama, interest: new Set(["♥♥"]) })).toBe(0)
    expect(readingPendingExcludedByLevel(lista, filtros())).toBe(0)
  })
})

describe("a URL fala a língua do /ranking", () => {
  const de = (q: string) => parseReadingFilters(new URLSearchParams(q))

  it("lê limiar de nota em pontos, nível por atributo, ♥ e 18+", () => {
    const f = de("adult=hide&synopsis_q=%E2%99%A5%E2%99%A5%E2%99%A5%E2%99%A5,none&nv_drama=0-1&min_expected=8")
    expect(f.adult).toBe("hide")
    expect([...f.interest]).toEqual(["♥♥♥♥", INTEREST_NONE])
    expect(f.ranges).toEqual({ expected: { min: 8 } })
    expect(f.levelFilters).toEqual([{ attribute: "drama", kind: "range", from: 0, to: 1 }])
    expect(activeReadingFilterCount(f)).toBe(4)
  })

  it("ignora o que não é filtro: limiar da v32, atributo sob lacre, escala inteira, adult inválido, ♥ inventado", () => {
    const f = de("adult=x&synopsis_q=lixo,unknown&max_tragedy=3&nv_tragedia=0-1&nv_drama=0-4&max_align=100&min_nada=4")
    expect(f).toEqual({ adult: "all", interest: new Set(), ranges: {}, levelFilters: [] })
    expect(activeReadingFilterCount(f)).toBe(0)
  })

  it("os parâmetros de nota são os que o /ranking lê", () => {
    const pagina = readFileSync(join(process.cwd(), "app/ranking/page.tsx"), "utf-8")
    for (const f of READING_NOTE_FIELDS) {
      expect(pagina).toContain(`"${f.minKey}"`)
      expect(pagina).toContain(`"${f.maxKey}"`)
    }
    expect(pagina).toContain('"synopsis_q"')
  })

  it("limpar zera todos os parâmetros que o painel grava", () => {
    const limpos = clearedReadingFilterParams()
    for (const f of READING_SCORE_FIELDS) {
      expect(limpos).toHaveProperty(f.minKey, null)
      expect(limpos).toHaveProperty(f.maxKey, null)
    }
    expect(limpos).toHaveProperty("adult", null)
    expect(limpos).toHaveProperty("synopsis_q", null)
    // Os filtros por nível também: sem isto o "Limpar filtros" deixava o `nv_` cortando a lista.
    for (const a of LEVEL_ATTRIBUTES) expect(limpos).toHaveProperty(`nv_${a.campo}`, null)
  })
})

describe("o painel cobre todo atributo visível, em níveis", () => {
  it("os limiares em pontos da v32 saíram; todo atributo visível tem filtro por nível com URL própria", () => {
    expect(READING_ATTRIBUTE_FIELDS).toEqual([])
    for (const a of LEVEL_ATTRIBUTES) {
      const valor = a.tipo === "ordenado" && a.campo !== "opiniao_protagonista" ? "0-1" : "0"
      const f = parseReadingFilters(new URLSearchParams(`nv_${a.campo}=${valor}`))
      expect(f.levelFilters?.length, a.campo).toBe(isLevelSealed(a.campo) ? 0 : 1)
    }
  })

  it("todo campo tem nome e emoji: sem isso o chip imprimiria o slug cru", () => {
    for (const f of READING_SCORE_FIELDS) {
      expect(f.label).not.toBe(f.key)
      expect(f.emoji).not.toBe("")
    }
  })
})

describe("cada chip sabe como se desfazer", () => {
  it("tirar um ♥ mantém os outros", () => {
    const chips = readingFilterChips(filtros({ interest: new Set(["♥♥♥♥", "♥♥♥"]) }))
    const quatro = chips.find((c) => c.label === "♥♥♥♥")!
    expect(quatro.clear).toEqual({ synopsis_q: "♥♥♥" })
  })

  it("tirar o último ♥ apaga o parâmetro, e o limiar leva as duas pontas", () => {
    const f = filtros({ interest: new Set(["♥"]), ranges: { expected: { min: 7, max: 8 } } })
    const [heart, faixa] = readingFilterChips(f)
    expect(heart!.clear).toEqual({ synopsis_q: null })
    expect(faixa!.clear).toEqual({ min_expected: null, max_expected: null })
  })

  it("o chip do nível diz a faixa em palavras e apaga só o parâmetro dele", () => {
    const f = filtros({ levelFilters: [{ attribute: "drama", kind: "range", from: 0, to: 1 }] })
    const [chip] = readingFilterChips(f)
    expect(chip!.label).toBe(`Drama: ${nivel("drama", 0)} a ${nivel("drama", 1)}`)
    expect(chip!.clear).toEqual({ nv_drama: null })
  })
})
