import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const undoAiEvaluation = vi.fn(async (..._a: unknown[]) => ({ ok: true as const, restored: true }))
vi.mock("@/server/actions/ai-evaluation-undo", () => ({
  undoAiEvaluation: (...a: unknown[]) => undoAiEvaluation(...a),
}))

import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { AiEvaluationResult } from "@/components/ai-evaluation/ai-evaluation-result"
import type { AiEvaluation } from "@/types/domain"

/**
 * A tela que substituiu o formulário de revisão (migration 231): a avaliação JÁ entrou, e a tela
 * mostra "antes → agora" com a nota que VALE, diz quem manteve a nota quando ela não é a sugestão,
 * e oferece "Desfazer esta avaliação".
 *
 * Teste de RENDER de propósito: um teste que lesse o objeto da avaliação passaria verde com a tela
 * mostrando a SUGESTÃO no lugar da nota corrigida — o defeito que este arranjo existe para evitar.
 */
const evaluation = {
  id: "eval-novo",
  work_id: "w1",
  status: "completed",
  model_name: "claude-sonnet-5",
  prompt_version: "v32",
  confidence: 0.8,
  summary: "Vilã regressora numa corte imperial.",
  created_at: "2026-12-05T12:00:00.000Z",
  raw_response: {},
  ai_evaluation_scores: [
    { criterion_slug: "romance", suggested_score: 8, justification: "Faixa 7-8: romance central." },
    { criterion_slug: "drama", suggested_score: 6, justification: "Faixa 4-6: drama pontual." },
    { criterion_slug: "humor", suggested_score: 5, justification: "Faixa 4-6." },
    { criterion_slug: "tragedy", suggested_score: 3, justification: "Faixa 0-3." },
  ],
} as unknown as AiEvaluation

const before = {
  confidence: 0.7,
  modelName: "claude-sonnet-5",
  promptVersion: "v26",
  evaluatedAt: "2026-08-01T12:00:00.000Z",
  justifications: {},
}

function renderResult(extra: Partial<Parameters<typeof AiEvaluationResult>[0]> = {}) {
  return render(
    <AiEvaluationResult
      evaluation={evaluation}
      workId="w1"
      workTitle="A Vilã Regressora"
      currentScores={{ romance: 7, drama: 6, humor: 4, tragedy: 2 }}
      currentEvaluation={before}
      appliedScores={{
        romance: { score: 8, source: "ai_accepted" },
        drama: { score: 6, source: "ai_accepted" },
        // a curadoria corrigiu humor para 4,0: a sugestão 5 não entrou
        humor: { score: 4, source: "curator_corrected" },
        // tragédia tem nota manual 2,0
        tragedy: { score: 2, source: "manual" },
      }}
      {...extra}
    />,
  )
}

beforeEach(() => undoAiEvaluation.mockClear())

describe("tela de resultado da avaliação", () => {
  it("mostra antes → agora no critério que mudou", () => {
    renderResult()
    const linha = screen.getByText(/Romance/).closest("div.rounded-md") as HTMLElement
    expect(linha.textContent).toContain("7.0")
    expect(linha.textContent).toContain("→")
    expect(linha.textContent).toContain("8.0")
  })

  it("critério corrigido mostra a CORREÇÃO, não a sugestão, e diz quem manteve", () => {
    renderResult()
    const linha = screen.getByText(/Humor/).closest("div.rounded-md") as HTMLElement
    expect(linha.textContent).toContain("Correção da curadoria mantida · a IA sugeriu 5.0")
    expect(linha.textContent).not.toContain("→")
    expect(linha.querySelector(".font-bold")?.textContent).toBe("4.0")
  })

  it("nota manual fica, e a linha diz isso", () => {
    renderResult()
    const linha = screen.getByText(/Tragédia/).closest("div.rounded-md") as HTMLElement
    expect(linha.textContent).toContain("Nota manual mantida · a IA sugeriu 3.0")
    expect(linha.querySelector(".font-bold")?.textContent).toBe("2.0")
  })

  it("conta quantas mudaram e quantas ficaram", () => {
    renderResult()
    expect(screen.getByText(/1 de 4/)).toBeTruthy()
    expect(screen.getByText(/2 notas ficaram como estavam/)).toBeTruthy()
  })

  it("primeira avaliação da obra não finge um 'antes'", () => {
    renderResult({ currentScores: {}, currentEvaluation: null })
    expect(screen.getByText(/Primeira avaliação da obra/)).toBeTruthy()
    expect(screen.queryByText("→")).toBeNull()
  })

  it("contraprova: a escolha por critério e o Salvar do formulário antigo não existem mais", () => {
    renderResult()
    expect(screen.queryByRole("button", { name: /Salvar/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /Sugerido/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /Atual/ })).toBeNull()
  })

  it("Desfazer pede confirmação dizendo para onde volta, e chama a action com a avaliação certa", async () => {
    const onUndone = vi.fn()
    renderResult({ onUndone })
    fireEvent.click(screen.getByRole("button", { name: /Desfazer esta avaliação/ }))
    expect(screen.getByText(/voltam às da avaliação de 01\/08\/2026/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Por que/), { target: { value: "reviews de outra obra" } })
    fireEvent.click(screen.getByRole("button", { name: /^Desfazer$/ }))
    await waitFor(() => expect(undoAiEvaluation).toHaveBeenCalledTimes(1))
    expect(undoAiEvaluation.mock.calls[0][0]).toEqual({
      workId: "w1",
      evaluationId: "eval-novo",
      reason: "reviews de outra obra",
    })
    await waitFor(() => expect(onUndone).toHaveBeenCalledTimes(1))
  })

  it("sem avaliação anterior, a confirmação diz que as notas da IA saem", () => {
    renderResult({ currentScores: {}, currentEvaluation: null })
    fireEvent.click(screen.getByRole("button", { name: /Desfazer esta avaliação/ }))
    expect(screen.getByText(/única avaliação da obra: as notas da IA saem/)).toBeTruthy()
  })
})
