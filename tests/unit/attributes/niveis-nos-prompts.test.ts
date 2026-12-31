import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { LEVEL_ATTRIBUTES, sealedLevelAttributes } from "@/lib/attributes/levels"
import type { ListLevels } from "@/lib/attributes/level-filters"
import { levelsPromptLegend, levelsPromptLine } from "@/lib/attributes/levels-prompt"
import { buildRankingUserPromptWithLabel, buildTasteProfileUserPrompt } from "@/lib/ai-recommendation/prompts"
import type { CandidateWorkInput, RatedWorkInput, TasteProfilePayload } from "@/lib/ai-recommendation/types"
import { NO_OWN_ASSESSMENT } from "@/lib/ai-recommendation/own-assessment"

/**
 * Modo dos níveis (mig 233): perfil de gosto, ranker/Veredito, chat e Deep Dive recebem o NÍVEL de cada
 * atributo da avaliação em vigor, nunca as 9 notas da v32. Obra sem avaliação vai como "avaliação
 * pendente" — a v32 não é substituta. E o atributo sob lacre não vai ao prompt: o texto que a IA devolve
 * é mostrado à curadora e citaria o nível escondido.
 *
 * Os dados aqui são SINTÉTICOS (nível escolhido pelo teste, nenhuma obra real).
 */

const SEALED = sealedLevelAttributes()
const visivel = LEVEL_ATTRIBUTES.find((a) => !SEALED.has(a.campo) && a.tipo === "ordenado")!
const lacrado = LEVEL_ATTRIBUTES.find((a) => SEALED.has(a.campo))

function levelsWith(campos: string[]): ListLevels {
  const out: ListLevels = {}
  for (const campo of campos) {
    const a = LEVEL_ATTRIBUTES.find((x) => x.campo === campo)!
    out[campo] = { level: a.niveis[1], index: 1, ordered: a.tipo === "ordenado", lowConfidence: false }
  }
  return out
}

describe("a legenda dos níveis", () => {
  it("é DERIVADA das escalas da ferramenta, atributo por atributo", () => {
    const legenda = levelsPromptLegend()
    for (const a of LEVEL_ATTRIBUTES) {
      if (SEALED.has(a.campo)) continue
      expect(legenda, `escala fora da legenda: ${a.campo}`).toContain(`- ${a.nome}`)
      for (const n of a.niveis) expect(legenda).toContain(n)
    }
  })

  it("não traz os atributos sob lacre", () => {
    expect(SEALED.size, "o lacre padrão tem de esconder alguém").toBeGreaterThan(0)
    for (const a of LEVEL_ATTRIBUTES.filter((x) => SEALED.has(x.campo))) {
      expect(levelsPromptLegend()).not.toContain(`- ${a.nome}`)
    }
  })

  it("explica a avaliação pendente sem mandar presumir nível", () => {
    expect(levelsPromptLegend()).toMatch(/avaliação pendente/)
    expect(levelsPromptLegend()).toMatch(/NÃO presuma nível/)
  })
})

describe("a linha de atributos de uma obra", () => {
  it("sem avaliação é 'avaliação pendente', nunca um número", () => {
    expect(levelsPromptLine(null)).toBe("avaliação pendente")
    expect(levelsPromptLine(undefined)).toBe("avaliação pendente")
    expect(levelsPromptLine({})).toBe("avaliação pendente")
  })

  it("imprime o nível em palavra", () => {
    expect(levelsPromptLine(levelsWith([visivel.campo]))).toBe(`${visivel.nome}: ${visivel.niveis[1]}`)
  })

  it("não imprime o atributo lacrado mesmo que ele chegue no mapa", () => {
    if (!lacrado) return
    const linha = levelsPromptLine(levelsWith([visivel.campo, lacrado.campo]))
    expect(linha).not.toContain(lacrado.nome)
    expect(linha).toContain(visivel.nome)
  })
})

describe("os prompts de usuário", () => {
  const rated: RatedWorkInput = {
    id: "w1",
    title: "Obra sintética",
    userScore: 8,
    ownAssessment: NO_OWN_ASSESSMENT,
    personalStatus: null,
    synopsis: null,
    categoryScores: {},
    levels: levelsWith([visivel.campo]),
    tags: [],
  }
  const pendente: RatedWorkInput = { ...rated, id: "w2", title: "Pendente sintética", levels: null }

  it("o perfil manda níveis e a pendente como pendente, sem `category_scores`", () => {
    const texto = buildTasteProfileUserPrompt([rated, pendente])
    expect(texto).toContain(`atributos: ${visivel.nome}: ${visivel.niveis[1]}`)
    expect(texto).toContain("atributos: avaliação pendente")
    expect(texto).not.toMatch(/category_scores/)
  })

  it("o ranker também", () => {
    const candidato: CandidateWorkInput = {
      id: "c1",
      title: "Candidata sintética",
      isAdult: false,
      isMixed: false,
      synopsis: null,
      categoryScores: {},
      levels: null,
      tags: [],
      platformAvg: null,
      totalVotes: null,
      expectedScore: null,
      fitScore: null,
      reviewSummary: null,
      reviewDigest: null,
    } as CandidateWorkInput
    const { tailBlock } = buildRankingUserPromptWithLabel({} as TasteProfilePayload, [candidato], "teste")
    expect(tailBlock).toContain("atributos: avaliação pendente")
    expect(tailBlock).not.toMatch(/category_scores/)
  })
})

describe("os carregadores não leem mais a v32", () => {
  // As notas da v32 não vão aos prompts nem como reserva da pendente — o select não as pede.
  it.each(["server/queries/recommendations.ts", "server/queries/deep-dive.ts"])("%s", (arquivo) => {
    const src = readFileSync(arquivo, "utf8")
    expect(src).not.toMatch(/category_scores\(/)
    expect(src).toMatch(/loadCurrentLevels/)
    expect(src).toMatch(/levelsUsable/)
  })
})
