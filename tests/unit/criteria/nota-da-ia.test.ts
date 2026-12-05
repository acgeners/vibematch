// @vitest-environment node
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, it, expect } from "vitest"
import { notaDaIa } from "@/lib/criteria/nota-autor"

/**
 * Os instrumentos de qualidade da IA leem a SUGESTÃO, nunca a nota corrigida
 * (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, seção 3 e PR 4).
 *
 * Desde a migration 230 a correção da curadoria vence a sugestão em `category_scores`. Um
 * instrumento que medisse a IA por ali creditaria ao modelo o acerto da curadora — e regride
 * calado, porque o número só fica um pouco melhor.
 */
const sugestoes: Record<string, number> = { "ev1|romance": 6, "ev1|drama": 4 }
const sug = (ev: string, slug: string) => sugestoes[`${ev}|${slug}`]

describe("notaDaIa", () => {
  it("nota da IA (ai_accepted) é a do catálogo", () => {
    expect(notaDaIa({ score: "7.5", source: "ai_accepted", ai_evaluation_id: "ev1", criterion_slug: "romance" }, sug)).toBe(7.5)
  })

  it("🔴 nota corrigida pela curadoria vale a SUGESTÃO da avaliação vinculada", () => {
    expect(notaDaIa({ score: 9, source: "curator_corrected", ai_evaluation_id: "ev1", criterion_slug: "romance" }, sug)).toBe(6)
  })

  it("a revisão antiga (ai_edited) também é decisão humana", () => {
    expect(notaDaIa({ score: 9, source: "ai_edited", ai_evaluation_id: "ev1", criterion_slug: "drama" }, sug)).toBe(4)
  })

  it("nota manual não tem nota da IA", () => {
    expect(notaDaIa({ score: 8, source: "manual", ai_evaluation_id: null, criterion_slug: "romance" }, sug)).toBeNull()
  })

  it("corrigida sem a sugestão à mão fica fora, nunca vira a nota corrigida", () => {
    expect(notaDaIa({ score: 9, source: "curator_corrected", ai_evaluation_id: null, criterion_slug: "romance" }, sug)).toBeNull()
    expect(notaDaIa({ score: 9, source: "curator_corrected", ai_evaluation_id: "ev1", criterion_slug: "humor" }, sug)).toBeNull()
  })
})

describe("os instrumentos não medem a IA pela nota corrigida", () => {
  const src = (p: string) =>
    readFileSync(resolve(__dirname, "../../..", p), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")

  it("gold-mae compara com a sugestão em vigor, não com category_scores", () => {
    const gold = src("scripts/gold-mae.ts")
    expect(gold).not.toMatch(/from\(\s*["']category_scores["']\s*\)/)
    expect(gold).toMatch(/from\(\s*["']ai_evaluations["']\s*\)[\s\S]{0,200}suggested_score/)
  })

  it("o painel de consistência passa a dispersão por notaDaIa", () => {
    const painel = src("scripts/consistency-panel.ts")
    expect(painel).toMatch(/notaDaIa\(/)
  })
})
