import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, it, expect, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { render, screen } from "@testing-library/react"
import {
  evaluationSignals,
  hasFewReviews,
  readFewerThanPrevious,
  FEWER_THAN_PREVIOUS_MIN_PREVIOUS,
} from "@/lib/ai-evaluation/eval-signals"
import { MIN_USEFUL_REVIEWS_FOR_EVAL } from "@/lib/ai-evaluation/eval-evidence"
import { MIN_USEFUL_REVIEW_LENGTH } from "@/lib/reviews/useful-review"
import { EvaluationSignalsList } from "@/components/titles/ai-evaluation-button"

/**
 * Os sinais da avaliação em vigor (PR 3b). Informação, não bloqueio — e por isso a régua tem de
 * ser estreita: sinal que acende sempre não é lido. Medido em 05/12/2026: 10%, 8,5% e 1 obra.
 */
const base = { usefulRead: 20, previousUsefulRead: 20, confidence: 0.85, lowConfidenceThreshold: 0.7 }

describe("a régua dos sinais", () => {
  it("avaliação normal não acende nada", () => {
    expect(evaluationSignals(base)).toEqual([])
  })

  it("leu menos de 4 reviews úteis acende; 4 não acende", () => {
    expect(hasFewReviews(MIN_USEFUL_REVIEWS_FOR_EVAL - 1)).toBe(true)
    expect(hasFewReviews(MIN_USEFUL_REVIEWS_FOR_EVAL)).toBe(false)
    expect(evaluationSignals({ ...base, usefulRead: 2 }).map((s) => s.key)).toContain("few-reviews")
  })

  it("🔴 sem contexto gravado (null) não acende: não sabemos não é 'leu zero'", () => {
    expect(hasFewReviews(null)).toBe(false)
    expect(evaluationSignals({ ...base, usefulRead: null, previousUsefulRead: null })).toEqual([])
  })

  it("leu menos da metade da anterior, quando a anterior leu 8+", () => {
    expect(readFewerThanPrevious(5, 24)).toBe(true)
    expect(readFewerThanPrevious(12, 24)).toBe(false) // metade exata não acende
    expect(readFewerThanPrevious(3, FEWER_THAN_PREVIOUS_MIN_PREVIOUS - 1)).toBe(false) // anterior já era fraca
    expect(readFewerThanPrevious(5, null)).toBe(false) // sem anterior
  })

  it("confiança abaixo do limiar configurado acende; no limiar não", () => {
    expect(evaluationSignals({ ...base, confidence: 0.69 }).map((s) => s.key)).toEqual(["low-confidence"])
    expect(evaluationSignals({ ...base, confidence: 0.7 })).toEqual([])
    expect(evaluationSignals({ ...base, confidence: null })).toEqual([])
  })

  it("o texto diz o número que acendeu", () => {
    const [s] = evaluationSignals({ ...base, usefulRead: 5, previousUsefulRead: 24 })
    expect(s.key).toBe("fewer-than-previous")
    expect(s.detail).toContain("5 reviews úteis")
    expect(s.detail).toContain("leu 24")
  })
})

describe("a lista na página da obra", () => {
  it("mostra rótulo e explicação em texto visível (no toque, tooltip não abre)", () => {
    render(<EvaluationSignalsList signals={evaluationSignals({ ...base, usefulRead: 1, confidence: 0.6 })} />)
    expect(screen.getByText("Leu poucas reviews.")).toBeTruthy()
    expect(screen.getByText(/A avaliação leu 1 review útil/)).toBeTruthy()
    expect(screen.getByText("Confiança baixa.")).toBeTruthy()
  })

  it("sem sinal, não desenha nada", () => {
    const { container } = render(<EvaluationSignalsList signals={[]} />)
    expect(container.innerHTML).toBe("")
  })
})

describe("a contagem no banco usa a régua do app", () => {
  it("o 40 da migration 232 é o MIN_USEFUL_REVIEW_LENGTH", () => {
    const sql = readFileSync(
      resolve(__dirname, "../../..", "supabase/migrations/232_reviews_lidas_pela_avaliacao.sql"),
      "utf8",
    ).replace(/--.*$/gm, "")
    const m = sql.match(/length\(btrim\(coalesce\(r ->> 'text', ''\)\)\) >= (\d+)/)
    expect(m?.[1]).toBe(String(MIN_USEFUL_REVIEW_LENGTH))
  })
})
