import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}))

vi.mock("@/server/actions/ai", () => ({
  triggerAiEvaluation: vi.fn(),
  skipAiEvaluation: vi.fn(),
  prewarmEvaluationContext: vi.fn(),
}))
vi.mock("@/server/actions/ai-evaluation-undo", () => ({ undoAiEvaluation: vi.fn() }))
vi.mock("@/server/actions/comix-resolver", () => ({ getComixHealthStatus: vi.fn(async () => null) }))
vi.mock("@/server/actions/ai-eval-read", () => ({
  markAiEvalRead: vi.fn(),
  unmarkAiEvalRead: vi.fn(),
}))
vi.mock("@/lib/use-refresh", () => ({ useRefresh: () => vi.fn() }))
vi.mock("@/components/cost/cost-confirm", () => ({ useCostConfirm: () => vi.fn(async () => true) }))

import { render, screen } from "@testing-library/react"
import { AiEvaluationPanel } from "@/components/ai-evaluation/ai-evaluation-panel"

/**
 * 🔴 **A confiança sumiu do card** no commit `73a9510` (medido no `/curation/works` em
 * 2026-08-14), quando as ações viraram pilha vertical: a `ConfidencePill` foi apagada e nada
 * entrou no lugar. Ela sobreviveu só DENTRO do chip de confiança baixa. E o seletor "Ordenar"
 * continuou oferecendo "Confiança IA": dava pra ordenar por um número que o card não mostrava.
 *
 * O botão "Revisar" e o estado "Aguardando revisão" saíram com a migration 231: a avaliação
 * entra inteira, e a trava é "Desfazer esta avaliação" na página da obra.
 *
 * Teste de RENDER de propósito. Um teste que lesse o objeto do work passaria verde — o que
 * quebrou foi a árvore desenhada.
 */

function work(over: Record<string, unknown> = {}) {
  return {
    id: "w1",
    title: "Revenge Begins With Marriage",
    publication_status: "Ongoing",
    publication_status_id: 2,
    personal_status: "Reading",
    personal_status_id: 3,
    matchedFilters: ["outdated-reviews"],
    evaluation: {
      confidence: 0.87,
      modelName: "claude-sonnet-5",
      promptVersion: "v22",
      evaluatedAt: "2026-08-08T12:00:00Z",
    },
    ...over,
  }
}

beforeEach(() => vi.clearAllMocks())

describe("card da fila de atributos", () => {
  it("mostra o % de confiança da avaliação", () => {
    render(<AiEvaluationPanel pendingWorks={[work()] as never} />)
    expect(screen.getByText("87%")).toBeTruthy()
  })

  it("não há mais Revisar nem o chip de revisão pendente (migration 231)", () => {
    render(<AiEvaluationPanel pendingWorks={[work()] as never} />)
    expect(screen.queryByRole("button", { name: /^Revisar$/i })).toBeNull()
    expect(screen.queryByText("Aguardando revisão")).toBeNull()
  })

  /**
   * O chip de confiança baixa perdeu o número porque ele passou a viver na linha
   * de procedência. Se voltar ao chip, a mesma confiança aparece duas vezes no
   * mesmo card — e qual das duas sobreviver ao próximo ajuste vira sorte.
   */
  it("não imprime a confiança duas vezes na obra de confiança baixa", () => {
    render(
      <AiEvaluationPanel
        pendingWorks={[work({ matchedFilters: ["low-confidence"], evaluation: { confidence: 0.42, modelName: "claude-sonnet-5", promptVersion: "v22", evaluatedAt: "2026-08-08T12:00:00Z" } })] as never}
      />
    )
    expect(screen.getAllByText(/42%/)).toHaveLength(1)
  })
})
