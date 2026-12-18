import { describe, it, expect } from "vitest"
import {
  buildOwnAssessment,
  formatOwnAssessment,
  isEmptyOwnAssessment,
  OWN_ASSESSMENT_PROMPT_RULE,
  type TasteCategoryInput,
} from "@/lib/ai-recommendation/own-assessment"

/**
 * A regra de `own-assessment.ts` (17/12/2026): as categorias de gosto são a fonte principal; o Final
 * entra só quando avaliado; a avaliação antiga de QUALIDADE é reserva, só quando as categorias não
 * estão completas, e nunca aparece como se fosse a mesma régua.
 */

const SETE = ["Female Lead", "Male Lead", "Casal e Interações", "Ambientação & Premissa", "Tom & Emoção", "Arte", "Ritmo"]
const CHAVES = ["like_female_lead_score", "like_male_lead_score", "like_couple_score", "like_setting_score", "like_tone_score", "like_art_score", "like_pacing_score"]

function gosto(valores: Array<number | null>, final: number | null = null): TasteCategoryInput[] {
  return [
    ...SETE.map((label, i) => ({ key: CHAVES[i], label, value: valores[i] ?? null, required: true })),
    { key: "like_ending_score", label: "Final", value: final, required: false },
  ]
}

const ANTIGA = [
  { key: "post_story_score", label: "História", value: 8 },
  { key: "post_fl_score", label: "Female Lead", value: 4 },
  { key: "post_pacing_score", label: "Ritmo", value: 10 },
]

describe("a regra", () => {
  it("as 7 completas: só as categorias — a avaliação antiga não vai, mesmo existindo", () => {
    const a = buildOwnAssessment(gosto([8, 8, 10, 6.5, 8, 10, 4]), ANTIGA)
    expect(a.taste?.scores.map((s) => s.label)).toEqual(SETE)
    expect(a.taste?.notRated).toEqual([])
    expect(a.legacyQuality).toBeNull()
  })

  it("o Final entra quando avaliado", () => {
    const a = buildOwnAssessment(gosto([8, 8, 8, 8, 8, 8, 8], 2), [])
    expect(a.taste?.scores.at(-1)).toEqual({ key: "like_ending_score", label: "Final", stars: 1 })
  })

  it("o Final ausente não aparece nem como 'não avaliado' (só existe para obra terminada)", () => {
    const a = buildOwnAssessment(gosto([8, 8, 8, 8, 8, 8, 8], null), [])
    expect(a.taste?.scores.map((s) => s.label)).not.toContain("Final")
    expect(a.taste?.notRated).toEqual([])
  })

  it("incompletas: as preenchidas, as que faltam nomeadas, e a antiga como reserva", () => {
    const a = buildOwnAssessment(gosto([8, null, 10, 6.5, 8, null, 4]), ANTIGA)
    expect(a.taste?.scores.map((s) => s.label)).toEqual(["Female Lead", "Casal e Interações", "Ambientação & Premissa", "Tom & Emoção", "Ritmo"])
    expect(a.taste?.notRated).toEqual(["Male Lead", "Arte"])
    expect(a.legacyQuality?.map((s) => s.label)).toEqual(["História", "Female Lead", "Ritmo"])
  })

  it("sem categorias: só a antiga", () => {
    const a = buildOwnAssessment(gosto([]), ANTIGA)
    expect(a.taste).toBeNull()
    expect(a.legacyQuality).toHaveLength(3)
  })

  it("sem nada: vazia (vai só a nota)", () => {
    const a = buildOwnAssessment(gosto([]), [{ key: "post_story_score", label: "História", value: null }])
    expect(isEmptyOwnAssessment(a)).toBe(true)
    expect(formatOwnAssessment(a)).toEqual([])
  })

  it("as estrelas: 2 · 4 · 6,5 · 8 · 10 → 1 a 5", () => {
    const a = buildOwnAssessment(gosto([2, 4, 6.5, 8, 10, 8, 8]), [])
    expect(a.taste?.scores.slice(0, 5).map((s) => s.stars)).toEqual([1, 2, 3, 4, 5])
  })
})

describe("o texto", () => {
  it("nota baixa e 'não avaliada' saem diferentes", () => {
    const baixa = formatOwnAssessment(buildOwnAssessment(gosto([8, 8, 8, 8, 8, 2, 8]), [])).join("\n")
    const ausente = formatOwnAssessment(buildOwnAssessment(gosto([8, 8, 8, 8, 8, null, 8]), [])).join("\n")
    expect(baixa).toContain("Arte 1/5")
    expect(baixa).not.toContain("não avaliadas")
    expect(ausente).not.toContain("Arte 1/5")
    expect(ausente).toContain("não avaliadas: Arte")
  })

  it("a antiga sai rotulada como OUTRA régua (qualidade), numa linha própria", () => {
    const linhas = formatOwnAssessment(buildOwnAssessment(gosto([8, null]), ANTIGA))
    expect(linhas).toHaveLength(2)
    expect(linhas[0]).toMatch(/^quanto gostou \(categorias de gosto/)
    expect(linhas[1]).toMatch(/^avaliação antiga de QUALIDADE \(outra régua/)
    // O mesmo nome nas duas linhas, cada um sob o seu rótulo — nunca misturados numa linha só.
    expect(linhas[0]).toContain("Female Lead 4/5")
    expect(linhas[1]).toContain("Female Lead 2/5")
  })

  it("a regra de leitura explica as duas réguas e o 'não avaliada'", () => {
    expect(OWN_ASSESSMENT_PROMPT_RULE).toContain("sinal PRINCIPAL")
    expect(OWN_ASSESSMENT_PROMPT_RULE).toContain("nunca a leia como nota baixa")
    expect(OWN_ASSESSMENT_PROMPT_RULE).toContain("Não a trate como equivalente")
  })
})
