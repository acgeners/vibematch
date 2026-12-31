import { describe, expect, it } from "vitest"
import { MOOD_PRESETS, MOOD_PRESETS_VISIVEIS, activeMoodPreset } from "@/lib/constants/mood-presets"
import { sealedLevelAttributes } from "@/lib/attributes/levels"

/** Presets de mood no modo dos níveis (combinações decididas pela curadora em 30/12/2026). */
describe("presets de mood em níveis", () => {
  const f = (id: string) => MOOD_PRESETS.find((p) => p.id === id)!.levelFilters
  it("as combinações decididas", () => {
    expect(f("leve")).toEqual([{ attribute: "drama", kind: "range", from: 0, to: 2 }, { attribute: "angustia", kind: "range", from: 0, to: 1 }])
    expect(f("denso")).toEqual([{ attribute: "drama", kind: "range", from: 3, to: 4 }])
    expect(f("romance")).toEqual([{ attribute: "romance", kind: "range", from: 3, to: 4 }])
    expect(f("comedia")).toEqual([
      { attribute: "humor", kind: "range", from: 3, to: 4 },
      { attribute: "drama", kind: "range", from: 0, to: 2 },
      { attribute: "angustia", kind: "range", from: 0, to: 2 },
    ])
  })
  it("Ação fica retirada: some do diálogo e o ?mood=acao não aplica nada", () => {
    expect(MOOD_PRESETS_VISIVEIS.map((p) => p.id)).not.toContain("acao")
    expect(activeMoodPreset("acao")).toBeNull()
    expect(activeMoodPreset("leve")?.id).toBe("leve")
    expect(activeMoodPreset("inexistente")).toBeNull()
  })
  it("nenhum preset filtra, ordena ou fala de atributo sob lacre", () => {
    const lacrados = sealedLevelAttributes()
    for (const p of MOOD_PRESETS_VISIVEIS) {
      for (const lf of p.levelFilters ?? []) expect(lacrados.has(lf.attribute), `${p.id} filtra por ${lf.attribute}`).toBe(false)
      if (p.levelSortField) expect(lacrados.has(p.levelSortField)).toBe(false)
      expect(`${p.description} ${p.userContextSnippet}`).not.toMatch(/protagonista|tragédia/i)
    }
  })
})
