import { describe, expect, it } from "vitest"

import {
  LEVEL_ATTRIBUTES,
  LEVEL_MODEL_ATTRIBUTES,
  LEVEL_MODEL_FEATURES,
  adultByLevel,
  adultLevelFor,
  groupWorkLevels,
  isExplicitAdultLevel,
  isLevelSealed,
  levelFeatureMap,
  levelsUsable,
  parseLevelFeature,
  sealedLevelAttributes,
  trainingAdultEdition,
  visibleLevelAttributes,
} from "@/lib/attributes/levels"
import type { LevelEvaluationRow, LevelRow, WorkLevels } from "@/lib/attributes/levels"
import {
  DIFFERENTIATOR_ATTRIBUTES,
  applyLevelFilters,
  describeLevelFilter,
  differentiatorText,
  levelDegree,
  listLevelsFrom,
  matchesLevelFilters,
  parseLevelFilters,
} from "@/lib/attributes/level-filters"
import { niveisExplicitosDeConteudoAdulto } from "@/lib/ai-evaluation/niveis/atributos"

/**
 * Os donos dos níveis (mig 233): leitura do banco, versões, 18+, modelo, lacre e filtros. Tudo com
 * dados SINTÉTICOS — nenhuma obra real, nenhum nível dos protegidos de obra alguma.
 */

const evalRow = (workId: string, twoVersions = false): LevelEvaluationRow => ({
  id: `e-${workId}`,
  work_id: workId,
  evaluated_at: "2026-12-30T00:00:00Z",
  evidence_as_of: "2026-12-29T00:00:00Z",
  evidence_source: "teste",
  evidence_flags: null,
  prompt_version: "niveis-b1",
  config_id: "teste",
  two_versions: twoVersions,
  summary: null,
})

const rowsFor = (workId: string, index = 1, skip: string[] = []): LevelRow[] =>
  LEVEL_ATTRIBUTES.filter((a) => !skip.includes(a.campo)).map((a) => ({
    work_id: workId,
    attribute: a.campo,
    edition: "obra",
    level: a.niveis[Math.min(index, a.niveis.length - 1)],
    level_index: Math.min(index, a.niveis.length - 1),
    ordered: a.tipo === "ordenado",
    low_confidence: false,
    origin: "ia",
  }))

const adulto = LEVEL_ATTRIBUTES.find((a) => a.campo === "conteudo_adulto")!
const explicitos = niveisExplicitosDeConteudoAdulto()
const naoExplicito = adulto.niveis.find((n) => !explicitos.includes(n))!
const explicito = explicitos[0]

const normalRow = (workId: string, level: string): LevelRow => ({
  work_id: workId,
  attribute: "conteudo_adulto",
  edition: "normal",
  level,
  level_index: adulto.niveis.indexOf(level),
  ordered: true,
  low_confidence: false,
  origin: "ia",
})

function oneWork(workId: string, rows: LevelRow[], two = false): WorkLevels {
  return groupWorkLevels([evalRow(workId, two)], rows).get(workId)!
}

describe("groupWorkLevels — a leitura falha ALTO em vez de completar", () => {
  it("monta os 15 atributos de uma obra", () => {
    const w = oneWork("a", rowsFor("a"))
    expect(Object.keys(w.attrs).sort()).toEqual(LEVEL_ATTRIBUTES.map((a) => a.campo).sort())
    expect(w.adultNormal).toBeNull()
  })

  it("obra corrente sem um atributo é defeito, não pendente", () => {
    expect(() => groupWorkLevels([evalRow("a")], rowsFor("a", 1, ["humor"]))).toThrow(/sem humor/)
  })

  it("obra de duas versões sem o Conteúdo Adulto da normal é defeito", () => {
    expect(() => groupWorkLevels([evalRow("a", true)], rowsFor("a"))).toThrow(/versão normal/)
  })

  it("linha de obra sem avaliação em vigor é ignorada (ela é pendente)", () => {
    const m = groupWorkLevels([evalRow("a")], [...rowsFor("a"), ...rowsFor("orfa")])
    expect([...m.keys()]).toEqual(["a"])
  })
})

describe("estrutura de versões e Conteúdo Adulto", () => {
  const dupla = oneWork("m", [...rowsFor("m"), normalRow("m", naoExplicito)], true)

  it("a avaliação só vale se a estrutura de versões for a mesma de quando foi feita", () => {
    expect(levelsUsable(dupla, "mixed").ok).toBe(true)
    expect(levelsUsable(dupla, "single").ok).toBe(false)
    expect(levelsUsable(oneWork("a", rowsFor("a")), "mixed").ok).toBe(false)
    expect(levelsUsable(oneWork("a", rowsFor("a")), null).ok).toBe(true)
  })

  it("o Conteúdo Adulto de cada versão vem da versão, nunca da outra", () => {
    expect(adultLevelFor(dupla, "normal")?.level).toBe(naoExplicito)
    expect(adultLevelFor(dupla, "r18")?.attribute).toBe("conteudo_adulto")
    expect(adultLevelFor(dupla, "r18")).not.toBe(dupla.adultNormal)
  })

  it("o rótulo do treino usa a versão LIDA (normal ⇒ a normal; senão, a adulta)", () => {
    expect(trainingAdultEdition(dupla, "normal")).toBe("normal")
    expect(trainingAdultEdition(dupla, "r18")).toBe("r18")
    expect(trainingAdultEdition(dupla, null)).toBe("r18")
    expect(trainingAdultEdition(oneWork("a", rowsFor("a")), "normal")).toBeNull()
  })
})

describe("18+ pelo nível: só SOMA ao gate de hoje", () => {
  const comAdulto = (workId: string, level: string) =>
    oneWork(
      workId,
      rowsFor(workId).map((r) => (r.attribute === "conteudo_adulto" ? { ...r, level, level_index: adulto.niveis.indexOf(level) } : r)),
    )

  it("os níveis explícitos são os da tabela da ferramenta", () => {
    expect(explicitos.length).toBeGreaterThan(0)
    expect(isExplicitAdultLevel(explicito)).toBe(true)
    expect(isExplicitAdultLevel(naoExplicito)).toBe(false)
    expect(isExplicitAdultLevel(null)).toBe(false)
  })

  it("obra de uma versão com nível explícito liga; sem nível explícito não liga", () => {
    expect(adultByLevel(comAdulto("a", explicito), null)).toBe(true)
    expect(adultByLevel(comAdulto("b", naoExplicito), null)).toBe(false)
  })

  it("pendente, ou com a estrutura mudada, fica no gate de hoje (false)", () => {
    expect(adultByLevel(null, null)).toBe(false)
    expect(adultByLevel(comAdulto("a", explicito), "mixed")).toBe(false)
  })

  it("obra mixed decide pela versão NORMAL", () => {
    const m = oneWork("m", [...rowsFor("m"), normalRow("m", explicito)], true)
    expect(adultByLevel(m, "mixed")).toBe(true)
    const m2 = oneWork("m2", [...rowsFor("m2"), normalRow("m2", naoExplicito)], true)
    expect(adultByLevel(m2, "mixed")).toBe(false)
  })
})

describe("codificação do modelo", () => {
  const w = oneWork("a", rowsFor("a", 2))

  it("um indicador por nível, menos o primeiro (referência)", () => {
    const esperado = LEVEL_MODEL_ATTRIBUTES.reduce((n, a) => n + a.niveis.length - 1, 0)
    expect(LEVEL_MODEL_FEATURES).toHaveLength(esperado)
  })

  it("1 no nível da obra, 0 nos outros", () => {
    const m = levelFeatureMap(w, null)!
    for (const a of LEVEL_MODEL_ATTRIBUTES) {
      const marcados = Object.entries(m).filter(([k, v]) => k.startsWith(`x_${a.campo}_`) && v === 1)
      const idx = Math.min(2, a.niveis.length - 1)
      expect(marcados.map(([k]) => k)).toEqual(idx === 0 ? [] : [`x_${a.campo}_${idx}`])
    }
  })

  it("o nome da coluna volta ao atributo e ao nível", () => {
    expect(parseLevelFeature("x_romance_2")).toEqual({ attribute: "romance", index: 2, level: LEVEL_ATTRIBUTES.find((a) => a.campo === "romance")!.niveis[2] })
    expect(parseLevelFeature("x_romance_0")).toBeNull()
    expect(parseLevelFeature("platform_avg")).toBeNull()
  })
})

describe("lacre de exibição", () => {
  const sealed = sealedLevelAttributes()
  const lacrado = [...sealed][0]!

  it("padrão: os dois protegidos", () => {
    expect([...sealed].sort()).toEqual(["protagonista_marcante", "tragedia"])
    expect(sealedLevelAttributes("")).toEqual(new Set())
  })

  it("lacrado não aparece em lista, filtro, diferencial nem atributos visíveis", () => {
    const w = oneWork("a", rowsFor("a"))
    expect(listLevelsFrom(w, null)).not.toHaveProperty(lacrado)
    expect(visibleLevelAttributes().map((a) => a.campo)).not.toContain(lacrado)
    expect(DIFFERENTIATOR_ATTRIBUTES).not.toContain(lacrado)
    expect(parseLevelFilters((k) => (k === `nv_${lacrado}` ? "0-1" : null))).toEqual([])
    expect(differentiatorText(lacrado, { [lacrado]: { level: "x", index: 1, ordered: true, lowConfidence: false } })).toBeNull()
    expect(isLevelSealed(lacrado)).toBe(true)
  })
})

describe("filtros por nível", () => {
  const drama = LEVEL_ATTRIBUTES.find((a) => a.campo === "drama")!
  const lista = (i: number) => ({ drama: { level: drama.niveis[i], index: i, ordered: true, lowConfidence: false } })

  it("faixa e conjunto pela URL; escala inteira e valor inválido não filtram", () => {
    const de = (q: string) => parseLevelFilters((k) => new URLSearchParams(q).get(k))
    expect(de("nv_drama=3-1")).toEqual([{ attribute: "drama", kind: "range", from: 1, to: 3 }])
    expect(de(`nv_drama=0-${drama.niveis.length - 1}`)).toEqual([])
    expect(de("nv_drama=lixo")).toEqual([])
    expect(de("nv_dinamismo=2.0.2")).toEqual([{ attribute: "dinamismo", kind: "set", indices: [0, 2] }])
  })

  it("pendente nunca passa num filtro por nível, e é contada à parte", () => {
    const f = [{ attribute: "drama", kind: "range" as const, from: 0, to: 1 }]
    expect(matchesLevelFilters(null, f)).toBe(false)
    expect(matchesLevelFilters(lista(1), f)).toBe(true)
    expect(matchesLevelFilters(lista(3), f)).toBe(false)
    const r = applyLevelFilters([{ levels: lista(1) }, { levels: lista(3) }, { levels: null }, { levels: null }], (x) => x.levels, f)
    expect(r.kept).toHaveLength(1)
    expect(r.pendingExcluded).toBe(2)
  })

  it("o texto diz a faixa em palavras", () => {
    expect(describeLevelFilter({ attribute: "drama", kind: "range", from: 1, to: 1 })).toBe(`Drama: ${drama.niveis[1]}`)
  })

  it("o degrau é 0–10 só nos ordenados; categoria não tem degrau", () => {
    expect(levelDegree(lista(0).drama, "drama")).toBe(0)
    expect(levelDegree(lista(drama.niveis.length - 1).drama, "drama")).toBe(10)
    expect(levelDegree({ level: "x", index: 1, ordered: false, lowConfidence: false }, "dinamismo")).toBeNull()
  })
})
