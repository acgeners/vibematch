import { describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { render, screen } from "@testing-library/react"
import { VERDICT_ADJUSTS_PRIORITY, computeDecisionScore } from "@/lib/calculations/decision"
import { buildDecisionBreakdown } from "@/lib/calculations/decision-breakdown"
import { DecisionBreakdownPanel } from "@/components/titles/decision-breakdown-panel"

/**
 * Interruptor da transição para os níveis (30/12/2026): com `VERDICT_ADJUSTS_PRIORITY = false` a Prioridade é a Nota
 * Prevista em todo lugar e o Veredito fica guardado e visível. Os casos passam o valor explicitamente: o teste vale com
 * o interruptor em qualquer posição.
 */
const SCALE = { mean: 54.2, sd: 17.8, expectedSd: 0.9 }
const obra = { expected: 8.0, alignment: 90, confidence: 1, stale: false, verdictScale: SCALE }

describe("Veredito fora da Prioridade (interruptor da transição)", () => {
  it(`hoje está ${VERDICT_ADJUSTS_PRIORITY ? "LIGADO (o Veredito ajusta)" : "DESLIGADO (Prioridade = Prevista)"}`, () => {
    expect(typeof VERDICT_ADJUSTS_PRIORITY).toBe("boolean")
  })
  it("desligado, a Prioridade é a Prevista mesmo com Veredito alto; ligado, o Veredito ajusta", () => {
    expect(computeDecisionScore(obra, { verdict: false })).toBe(8.0)
    expect(computeDecisionScore(obra, { verdict: true })!).toBeGreaterThan(8.0)
    expect(computeDecisionScore({ ...obra, expected: null }, { verdict: false })).toBeNull()
  })
  it("o painel que explica a Prioridade segue o interruptor: peso zero e a frase da transição", () => {
    const b = buildDecisionBreakdown({
      expected: 8.0, alignment: 90, alignmentConfidence: 1, alignmentStale: false, verdictScale: SCALE,
      personalFitPercentile: 50, interestManual: null, platformAvg: 7.5, totalVotes: 100, levelsEvaluated: true, verdictInPriority: false,
    })
    expect(b.total).toBe(8.0)
    expect(b.alignWeight).toBe(0)
    expect(b.verdictOff).toBe(true)
    render(<DecisionBreakdownPanel breakdown={b} />)
    expect(screen.getByText(/o Veredito IA fica fora da Prioridade/)).toBeTruthy()
    expect(screen.queryByText(/peso \d+%/)).toBeNull()
  })
  it("ninguém calcula a Prioridade por fora: todo uso de verdictScale.expectedSd mora em decision.ts", () => {
    const arquivos = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "lib", "server", "components", "app"], { encoding: "utf8" })
      .split("\n").filter((f) => /\.(ts|tsx)$/.test(f))
    const fora = arquivos.filter((f) => f !== "lib/calculations/decision.ts" && /expectedSd\s*\*/.test(readFileSync(resolve(process.cwd(), f), "utf8")))
    expect(fora).toEqual([])
  })
})
