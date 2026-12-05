import { describe, expect, it } from "vitest"
import {
  CORRECTION_REASON_MAX,
  CORRECTION_REASON_MIN,
  CORRECTION_SCORES,
  correctionBlockedReason,
  correctionError,
  scoreToRestore,
} from "@/lib/criteria/correction"
import type { AdultContentBounds } from "@/lib/ai-evaluation/adult-content-rules"

/**
 * Regras da correção de nota pela curadoria (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 2).
 * A tela e a action decidem pela mesma função; o banco (migration 230) é a última barreira, e o
 * mínimo do motivo e a grade de meio ponto aqui são os mesmos CHECKs de lá.
 */
const MOTIVO = "O romance é o eixo da obra; a IA o leu como secundário."
const base = { slug: "romance", score: 9, reason: MOTIVO, aiSuggested: 7.5, isMixedWork: false, bounds: null }
const limite = (floor: number | null, ceiling: number | null, reasons: string[] = []): AdultContentBounds => ({
  floor,
  ceiling,
  reasons,
  explicitSignals: [],
  hasEditionMarkerOnly: false,
  conflict: false,
})

describe("correção de nota: o que pode ser corrigido", () => {
  it("aceita um pedido completo", () => {
    expect(correctionError(base)).toBeNull()
  })

  it("recusa critério que a ficha não mostra (o legado fantasy_nobility)", () => {
    expect(correctionBlockedReason({ slug: "fantasy_nobility", isMixedWork: false, aiSuggested: 7 })).toMatch(/não aparece/)
    expect(correctionError({ ...base, slug: "inventado" })).not.toBeNull()
  })

  it("em obra mixed, Conteúdo Adulto é por versão e não se corrige por aqui; os outros critérios, sim", () => {
    expect(correctionBlockedReason({ slug: "adult_content", isMixedWork: true, aiSuggested: 6 })).toMatch(/versão/)
    expect(correctionBlockedReason({ slug: "romance", isMixedWork: true, aiSuggested: 6 })).toBeNull()
  })

  it("sem nota da IA não há o que corrigir", () => {
    expect(correctionBlockedReason({ slug: "romance", isMixedWork: false, aiSuggested: null })).toMatch(/não deu nota/)
  })
})

describe("correção de nota: o valor e o motivo", () => {
  it("a nota é da grade de meio ponto, de 0 a 10", () => {
    for (const score of [7.3, -0.5, 10.5, Number.NaN]) {
      expect(correctionError({ ...base, score }), String(score)).toMatch(/meio em meio/)
    }
    expect(CORRECTION_SCORES).toHaveLength(21)
    expect(CORRECTION_SCORES.at(0)).toBe(0)
    expect(CORRECTION_SCORES.at(-1)).toBe(10)
  })

  it("nota igual à da IA não é correção", () => {
    expect(correctionError({ ...base, score: 7.5 })).toMatch(/igual à da IA/)
  })

  it("o motivo tem o mínimo do banco, contado sem espaço nas pontas", () => {
    const curto = "x".repeat(CORRECTION_REASON_MIN - 1)
    expect(correctionError({ ...base, reason: `   ${curto}   ` })).toMatch(/motivo/)
    expect(correctionError({ ...base, reason: "x".repeat(CORRECTION_REASON_MIN) })).toBeNull()
  })

  it("motivo acima do teto é recusado, não cortado", () => {
    expect(correctionError({ ...base, reason: "x".repeat(CORRECTION_REASON_MAX + 1) })).toMatch(/passa de/)
  })
})

describe("correção de nota: o limite de Conteúdo Adulto", () => {
  const adulto = { ...base, slug: "adult_content", aiSuggested: 9 }

  it("não fura o piso nem o teto, e a mensagem diz a faixa e o porquê", () => {
    const erro = correctionError({ ...adulto, score: 6, bounds: limite(9, null, ["tag Explicit Sex"]) })
    expect(erro).toMatch(/9\.0 a 10\.0/)
    expect(erro).toMatch(/tag Explicit Sex/)
    expect(correctionError({ ...adulto, score: 8, aiSuggested: 5, bounds: limite(null, 6) })).toMatch(/0\.0 a 6\.0/)
  })

  it("dentro do limite passa", () => {
    expect(correctionError({ ...adulto, score: 9.5, bounds: limite(9, null) })).toBeNull()
  })

  it("o limite só vale para Conteúdo Adulto", () => {
    expect(correctionError({ ...base, score: 2, bounds: limite(9, null) })).toBeNull()
  })
})

describe("a nota que volta ao retirar", () => {
  it("é a sugestão da IA, com o limite de HOJE em Conteúdo Adulto", () => {
    expect(scoreToRestore({ slug: "adult_content", aiSuggested: 6, bounds: limite(7, null) })).toBe(7)
    expect(scoreToRestore({ slug: "adult_content", aiSuggested: 6, bounds: null })).toBe(6)
    expect(scoreToRestore({ slug: "romance", aiSuggested: 6, bounds: limite(7, null) })).toBe(6)
  })
})
