import { describe, expect, it } from "vitest"

import { LEVEL_ATTRIBUTES } from "@/lib/attributes/levels"
import { buildLevelDefinitions } from "@/lib/attributes/definitions"
import { LEVEL_PRECISION, PRECISION_LABEL } from "@/lib/attributes/precision"
import { versionForSeal } from "@/lib/attributes/levels-prompt"
import { isPreLevelsDeepDive, isPreLevelsRanking, isPreLevelsTasteProfile, profileForLevelsPrompt } from "@/lib/attributes/pre-levels"

/** Os donos da preparação da publicação (níveis, mig 233). Dados sintéticos; nenhum nível por obra. */

describe("a versão dos prompts com níveis acompanha o lacre", () => {
  it("lacre padrão = a versão base; qualquer outro ganha o sufixo", () => {
    expect(versionForSeal("v8")).toBe("v8")
    expect(versionForSeal("v8", new Set())).toBe("v8+lacre=nenhum")
    expect(versionForSeal("v8", new Set(["tragedia"]))).toBe("v8+lacre=tragedia")
    expect(versionForSeal("v8", new Set(["tragedia", "protagonista_marcante"]))).toBe("v8")
  })
})

describe("conteúdo produzido antes dos níveis", () => {
  it("a régua é a versão do prompt; desconhecida conta como anterior", () => {
    expect(isPreLevelsRanking("v7")).toBe(true)
    expect(isPreLevelsRanking("v8")).toBe(false)
    expect(isPreLevelsRanking("v8+lacre=nenhum")).toBe(false)
    expect(isPreLevelsRanking(null)).toBe(true)
    expect(isPreLevelsTasteProfile("v8")).toBe(true)
    expect(isPreLevelsTasteProfile("v9")).toBe(false)
    expect(isPreLevelsDeepDive("deep-dive-v8")).toBe(true)
    expect(isPreLevelsDeepDive("deep-dive-v9")).toBe(false)
  })

  it("o perfil vai aos prompts de níveis sem as faixas por critério da v32, e o resto intacto", () => {
    const p = { summary: "s", loved_tags: [{ name: "Kiss" }], criterion_preferences: { romance: { ideal_min: 7, ideal_max: 9, weight: 1 } } }
    const out = profileForLevelsPrompt(p)
    expect(out.criterion_preferences).toEqual({})
    expect(out.summary).toBe("s")
    expect(out.loved_tags).toEqual([{ name: "Kiss" }])
    expect(p.criterion_preferences).not.toEqual({}) // não muta o original
  })
})

describe("o guia", () => {
  it("as definições saem do sistema congelado, com a tabela batendo com os níveis da ferramenta", () => {
    const defs = buildLevelDefinitions()
    expect(defs.map((d) => d.campo)).toEqual(LEVEL_ATTRIBUTES.map((a) => a.campo))
    for (const d of defs) {
      expect(d.pergunta.length, d.campo).toBeGreaterThan(10)
      expect(d.niveis.map((n) => n.nivel)).toEqual(LEVEL_ATTRIBUTES.find((a) => a.campo === d.campo)!.niveis)
      for (const n of d.niveis) expect(n.quando.length, `${d.campo}/${n.nivel}`).toBeGreaterThan(3)
    }
  })

  it("todo atributo tem a precisão oficial, com rótulo conhecido", () => {
    for (const a of LEVEL_ATTRIBUTES) {
      const p = LEVEL_PRECISION[a.campo]
      expect(p, a.campo).toBeDefined()
      expect(PRECISION_LABEL[p.classe]).toBeTruthy()
      expect(p.texto.length).toBeGreaterThan(10)
    }
  })
})
