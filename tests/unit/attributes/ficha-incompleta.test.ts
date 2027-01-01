import { describe, expect, it } from "vitest"
import { isAwaitingFirstEvaluation } from "@/lib/attributes/levels"
import type { WorkLevels } from "@/lib/attributes/levels"

/**
 * "Ficha incompleta — esperando o curador" é a obra NUNCA avaliada. O status antigo (`ai_eval_status`, da v32) não
 * muda com a avaliação em níveis: em 31/12/2026, 12 das 25 obras ativas `pending` já tinham níveis em vigor e mostravam
 * a faixa por engano (ex.: Tricked into Becoming the Heroine's Stepmother).
 */
const niveis = { twoVersions: false } as unknown as WorkLevels

describe("ficha incompleta = nunca avaliada (nem na v32 nem em níveis)", () => {
  it("🔴 status antigo pending COM avaliação em níveis em vigor: não está incompleta", () => {
    expect(isAwaitingFirstEvaluation("pending", niveis)).toBe(false)
  })
  it("status antigo pending e sem níveis: incompleta (a faixa e a trava dos pedidos continuam)", () => {
    expect(isAwaitingFirstEvaluation("pending", null)).toBe(true)
  })
  it("avaliada na v32 (done ou skipped), com ou sem níveis: não está incompleta", () => {
    for (const s of ["done", "skipped"]) {
      expect(isAwaitingFirstEvaluation(s, null)).toBe(false)
      expect(isAwaitingFirstEvaluation(s, niveis)).toBe(false)
    }
  })
  it("status ausente não vira incompleta (a régua é o pending explícito)", () => {
    expect(isAwaitingFirstEvaluation(null, null)).toBe(false)
    expect(isAwaitingFirstEvaluation(undefined, null)).toBe(false)
  })
})

describe("a ficha usa o dono, não uma régua própria", () => {
  it("🔴 a faixa da página da obra é ligada por uma variável que vem de isAwaitingFirstEvaluation", async () => {
    const fs = await import("node:fs")
    const src = fs.readFileSync("app/catalog/[id]/page.tsx", "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")
    // captura o identificador que liga a faixa, em vez de fixar o nome dele
    const gate = src.match(/\{\s*(\w+)\s*&&\s*<IncompleteWorkBanner\b/)?.[1]
    expect(gate, "a faixa não aparece mais ligada por uma variável").toBeTruthy()
    expect(src).toMatch(new RegExp(`const ${gate} = isAwaitingFirstEvaluation\\(`))
  })
})
