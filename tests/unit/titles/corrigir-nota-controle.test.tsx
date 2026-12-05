import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }))

const correctCriterionScore = vi.fn(async (..._a: unknown[]) => ({ ok: true as const }))
const retireCriterionCorrection = vi.fn(async (..._a: unknown[]) => ({ ok: true as const }))
vi.mock("@/server/actions/criterion-corrections", () => ({
  correctCriterionScore: (...a: unknown[]) => correctCriterionScore(...a),
  retireCriterionCorrection: (...a: unknown[]) => retireCriterionCorrection(...a),
}))

import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { CriterionCorrection } from "@/components/titles/criterion-correction"

/**
 * O controle "Corrigir a nota" / "Retirar correção" do painel de cada critério.
 *
 * Teste de RENDER de propósito: a régua já tem teste próprio (`correcao-de-nota.test.ts`); o que
 * regride aqui é o componente deixar de consultá-la antes de chamar a action, ou mandar à action
 * outro critério, outra nota ou o motivo errado.
 */
const props = {
  workId: "w1",
  slug: "romance",
  aiSuggested: 7.5,
  currentScore: 7.5,
  corrected: false,
  restoreTo: 7.5,
  blockedReason: null,
}

beforeEach(() => {
  correctCriterionScore.mockClear()
  retireCriterionCorrection.mockClear()
  refresh.mockClear()
})

describe("controle de correção de nota", () => {
  it("motivo curto não chega à action, e a tela diz por quê", () => {
    render(<CriterionCorrection {...props} currentScore={9} />)
    fireEvent.click(screen.getByRole("button", { name: "Corrigir a nota" }))
    fireEvent.change(screen.getByLabelText("Motivo da correção"), { target: { value: "curto" } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }))
    expect(screen.getByText(/o que a IA leu errado/i)).toBeTruthy()
    expect(correctCriterionScore).not.toHaveBeenCalled()
  })

  it("pedido completo vai à action com a obra, o critério, a nota e o motivo", async () => {
    render(<CriterionCorrection {...props} currentScore={9} />)
    fireEvent.click(screen.getByRole("button", { name: "Corrigir a nota" }))
    const motivo = "O romance é o eixo da obra; a IA o leu como secundário."
    fireEvent.change(screen.getByLabelText("Motivo da correção"), { target: { value: motivo } })
    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }))
    await waitFor(() => expect(correctCriterionScore).toHaveBeenCalledTimes(1))
    expect(correctCriterionScore.mock.calls[0][0]).toEqual({ workId: "w1", slug: "romance", score: 9, reason: motivo })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it("nota igual à da IA é recusada antes da action", () => {
    render(<CriterionCorrection {...props} />)
    fireEvent.click(screen.getByRole("button", { name: "Corrigir a nota" }))
    fireEvent.change(screen.getByLabelText("Motivo da correção"), {
      target: { value: "Um motivo com tamanho suficiente." },
    })
    fireEvent.click(screen.getByRole("button", { name: "Salvar correção" }))
    expect(screen.getByText(/igual à da IA/)).toBeTruthy()
    expect(correctCriterionScore).not.toHaveBeenCalled()
  })

  it("corrigida: oferece retirar, diz para qual nota volta e chama a retirada", async () => {
    render(<CriterionCorrection {...props} currentScore={9} corrected restoreTo={7} />)
    expect(screen.queryByRole("button", { name: "Corrigir a nota" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retirar correção" }))
    expect(screen.getByText(/volta para 7\.0/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Retirar" }))
    await waitFor(() => expect(retireCriterionCorrection).toHaveBeenCalledTimes(1))
    expect(retireCriterionCorrection.mock.calls[0][0]).toMatchObject({ workId: "w1", slug: "romance" })
  })

  it("sem nota da IA para voltar, a retirada fica desabilitada", () => {
    render(<CriterionCorrection {...props} corrected restoreTo={null} />)
    fireEvent.click(screen.getByRole("button", { name: "Retirar correção" }))
    expect((screen.getByRole("button", { name: "Retirar" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("bloqueado (obra mixed, Conteúdo Adulto): mostra o motivo e não oferece corrigir", () => {
    render(<CriterionCorrection {...props} slug="adult_content" blockedReason="Nesta obra há duas versões." />)
    expect(screen.getByText("Nesta obra há duas versões.")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
