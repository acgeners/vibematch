import { vi, describe, it, expect, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

/**
 * O botão da avaliação em níveis na ficha: a 1ª chamada só ESTIMA (o servidor não chama o provider sem teto
 * confirmado), o custo aparece antes, e só a confirmação dispara a tarefa paga — com o teto que a curadora viu.
 * Action, store de tarefas e toast são falsos: nada é chamado de verdade.
 */
const spies = vi.hoisted(() => ({ action: vi.fn(), runTask: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/use-refresh", () => ({ useRefresh: () => vi.fn() }))
vi.mock("@/lib/tasks-store", () => ({ runTask: spies.runTask }))
vi.mock("@/components/tasks/use-app-tasks", () => ({ useAppTasks: () => [] }))
vi.mock("@/server/actions/attribute-levels", () => ({ evaluateWorkLevelsAction: spies.action }))

import { EvaluateLevelsButton } from "@/components/titles/evaluate-levels-button"

beforeEach(() => {
  spies.action.mockReset()
  spies.runTask.mockReset()
})

describe("botão Avaliar/Reavaliar com IA (níveis)", () => {
  it("🔴 o 1º clique só estima: mostra o custo e as reviews, sem disparar a tarefa paga", async () => {
    spies.action.mockResolvedValue({ kind: "needs_cost_confirmation", expectedUsd: 0.21, maxUsd: 0.35, reviewsRead: 30 })
    render(<EvaluateLevelsButton workId="w1" workTitle="Obra" evaluated label="Reavaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: "Reavaliar com IA" }))
    await waitFor(() => expect(screen.getByText(/Só é cobrado se você confirmar/)).toBeTruthy())
    expect(spies.action).toHaveBeenCalledTimes(1)
    expect(spies.action.mock.calls[0][1].confirmedMaxUsd).toBeUndefined()
    expect(screen.getByText(/lê 30 reviews/)).toBeTruthy()
    expect(spies.runTask).not.toHaveBeenCalled()
  })

  it("🔴 confirmar dispara UMA tarefa com o teto que apareceu na tela", async () => {
    spies.action.mockResolvedValue({ kind: "needs_cost_confirmation", expectedUsd: 0.21, maxUsd: 0.35, reviewsRead: 30 })
    render(<EvaluateLevelsButton workId="w1" workTitle="Obra" evaluated label="Reavaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: "Reavaliar com IA" }))
    fireEvent.click(await screen.findByRole("button", { name: "Reavaliar" }))
    expect(spies.runTask).toHaveBeenCalledTimes(1)
    const spec = spies.runTask.mock.calls[0][0]
    expect(spec.id).toBe("levels-eval:w1")
    // a tarefa chama a action com o teto confirmado
    spies.action.mockResolvedValue({ kind: "done", evaluationId: "e1", situation: "valida", problems: [], costUsd: 0.2, becameCurrent: true })
    await spec.run()
    expect(spies.action).toHaveBeenLastCalledWith("w1", { confirmedMaxUsd: 0.35, proceedWithoutReviews: false })
  })

  it("cancelar não cobra nada", async () => {
    spies.action.mockResolvedValue({ kind: "needs_cost_confirmation", expectedUsd: 0.21, maxUsd: 0.35, reviewsRead: 3 })
    render(<EvaluateLevelsButton workId="w1" workTitle="Obra" evaluated={false} label="Avaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: "Avaliar com IA" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    expect(spies.runTask).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Avaliar com IA" })).toBeTruthy()
  })

  it("🔴 a tarefa LANÇA quando a action devolve erro (senão o indicador diria “pronto” para uma falha)", async () => {
    spies.action.mockResolvedValue({ kind: "needs_cost_confirmation", expectedUsd: 0.21, maxUsd: 0.35, reviewsRead: 3 })
    render(<EvaluateLevelsButton workId="w1" workTitle="Obra" evaluated={false} label="Avaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: "Avaliar com IA" }))
    fireEvent.click(await screen.findByRole("button", { name: "Avaliar" }))
    const spec = spies.runTask.mock.calls[0][0]
    spies.action.mockResolvedValue({ kind: "error", error: "níveis: falhou" })
    await expect(spec.run()).rejects.toThrow("níveis: falhou")
  })

  it("resposta inválida: avisa que a avaliação anterior continua, sem toast de sucesso", async () => {
    spies.action.mockResolvedValue({ kind: "needs_cost_confirmation", expectedUsd: 0.21, maxUsd: 0.35, reviewsRead: 3 })
    render(<EvaluateLevelsButton workId="w1" workTitle="Obra" evaluated label="Reavaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: "Reavaliar com IA" }))
    fireEvent.click(await screen.findByRole("button", { name: "Reavaliar" }))
    const spec = spies.runTask.mock.calls[0][0]
    const invalida = { kind: "done", evaluationId: "e2", situation: "invalida", problems: ["drama sem nível"], costUsd: 0.2, becameCurrent: false }
    expect(spec.successToast(invalida)).toBeNull()
    spec.onDone(invalida)
    await waitFor(() => expect(screen.getByText(/A avaliação anterior continua em vigor/)).toBeTruthy())
  })
})
