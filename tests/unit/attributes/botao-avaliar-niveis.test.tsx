import { vi, describe, it, expect, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

/**
 * O botão da avaliação em níveis na ficha: UM clique (decisão da curadora, 31/12/2026). Ele mostra o custo aproximado e
 * já dispara a tarefa paga, confirmando o teto fixo; o servidor só devolve a pergunta quando o máximo da obra passa do
 * teto ou quando ela não tem review. Action, store de tarefas e toast são falsos: nada é chamado de verdade.
 */
const spies = vi.hoisted(() => ({ action: vi.fn(), runTask: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock("sonner", () => ({ toast: toasts }))
vi.mock("@/lib/use-refresh", () => ({ useRefresh: () => vi.fn() }))
vi.mock("@/lib/tasks-store", () => ({ runTask: spies.runTask }))
vi.mock("@/components/tasks/use-app-tasks", () => ({ useAppTasks: () => [] }))
vi.mock("@/server/actions/attribute-levels", () => ({ evaluateWorkLevelsAction: spies.action }))

import { EvaluateLevelsButton } from "@/components/titles/evaluate-levels-button"
import { NIVEIS_TETO_AVULSO_USD, custoAproximadoAvulso } from "@/lib/ai-evaluation/niveis/pedido"

beforeEach(() => {
  spies.action.mockReset()
  spies.runTask.mockReset()
  for (const f of Object.values(toasts)) f.mockClear()
})

const props = { workId: "w1", workTitle: "Obra", approxUsd: 0.22, ceilingUsd: 0.65 }
/** Roda a tarefa que o clique disparou, com a action devolvendo `r`, e entrega o desfecho ao onDone. */
async function rodarTarefa(r: unknown) {
  const spec = spies.runTask.mock.calls.at(-1)![0]
  spies.action.mockResolvedValue(r)
  const out = await spec.run()
  spec.onDone(out)
  return spec
}

describe("botão Avaliar/Reavaliar com IA (níveis): um clique", () => {
  it("🔴 mostra o custo aproximado e o teto, e o clique já dispara a tarefa paga com o teto fixo — sem etapa de estimativa", async () => {
    render(<EvaluateLevelsButton {...props} evaluated={false} label="Avaliar com IA" />)
    // ✨ na cor do botão junto do verbo; o custo fica FORA do botão, uma vez só (a identidade dos botões de IA)
    const botao = screen.getByRole("button", { name: "Avaliar com IA" })
    expect(botao.querySelector("svg.lucide-sparkles")).toBeTruthy()
    expect(botao.textContent).not.toMatch(/\$/)
    expect(screen.getAllByText(/~\$0,22 · até \$0,65 \(acima disso, pergunta antes\)/)).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: /Avaliar com IA/ }))
    expect(spies.action).not.toHaveBeenCalled() // nada é chamado fora da tarefa
    expect(spies.runTask).toHaveBeenCalledTimes(1)
    const spec = spies.runTask.mock.calls[0][0]
    expect(spec.id).toBe("levels-eval:w1")
    spies.action.mockResolvedValue({ kind: "done", evaluationId: "e1", situation: "valida", problems: [], costUsd: 0.2, becameCurrent: true })
    await spec.run()
    expect(spies.action).toHaveBeenCalledTimes(1)
    expect(spies.action).toHaveBeenLastCalledWith("w1", { confirmedMaxUsd: 0.65, proceedWithoutReviews: false })
  })

  it("🔴 obra cujo máximo passa do teto: o servidor devolve a pergunta, e só confirmar dispara de novo, com o máximo dela", async () => {
    render(<EvaluateLevelsButton {...props} evaluated label="Reavaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: /Reavaliar com IA/ }))
    await rodarTarefa({ kind: "needs_cost_confirmation", expectedUsd: 0.3, maxUsd: 0.8, reviewsRead: 30 })
    await waitFor(() => expect(screen.getByText(/passa do teto de \$0,65/)).toBeTruthy())
    expect(screen.getByText(/lê 30 reviews/)).toBeTruthy()
    expect(spies.runTask).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Reavaliar" }))
    expect(spies.runTask).toHaveBeenCalledTimes(2)
    spies.action.mockResolvedValue({ kind: "done", evaluationId: "e1", situation: "valida", problems: [], costUsd: 0.4, becameCurrent: true })
    await spies.runTask.mock.calls[1][0].run()
    expect(spies.action).toHaveBeenLastCalledWith("w1", { confirmedMaxUsd: 0.8, proceedWithoutReviews: false })
  })

  it("cancelar a pergunta de custo não dispara nada e volta ao botão", async () => {
    render(<EvaluateLevelsButton {...props} evaluated={false} label="Avaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: /Avaliar com IA/ }))
    await rodarTarefa({ kind: "needs_cost_confirmation", expectedUsd: 0.3, maxUsd: 0.8, reviewsRead: 3 })
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    expect(spies.runTask).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: /Avaliar com IA/ })).toBeTruthy()
  })

  it("obra sem review: pergunta antes; continuar dispara com proceedWithoutReviews e o teto fixo", async () => {
    render(<EvaluateLevelsButton {...props} evaluated={false} label="Avaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: /Avaliar com IA/ }))
    await rodarTarefa({ kind: "needs_review_confirmation", noReviewsReason: null })
    fireEvent.click(await screen.findByRole("button", { name: "Continuar mesmo assim" }))
    expect(spies.runTask).toHaveBeenCalledTimes(2)
    spies.action.mockResolvedValue({ kind: "done", evaluationId: "e1", situation: "valida", problems: [], costUsd: 0.2, becameCurrent: true })
    await spies.runTask.mock.calls[1][0].run()
    expect(spies.action).toHaveBeenLastCalledWith("w1", { confirmedMaxUsd: 0.65, proceedWithoutReviews: true })
  })

  it("🔴 a tarefa LANÇA quando a action devolve erro (senão o indicador diria “pronto” para uma falha)", async () => {
    render(<EvaluateLevelsButton {...props} evaluated={false} label="Avaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: /Avaliar com IA/ }))
    const spec = spies.runTask.mock.calls[0][0]
    spies.action.mockResolvedValue({ kind: "error", error: "níveis: falhou" })
    await expect(spec.run()).rejects.toThrow("níveis: falhou")
  })

  it("resposta inválida: avisa que a avaliação anterior continua, sem toast de sucesso", async () => {
    render(<EvaluateLevelsButton {...props} evaluated label="Reavaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: /Reavaliar com IA/ }))
    const invalida = { kind: "done", evaluationId: "e2", situation: "invalida", problems: ["drama sem nível"], costUsd: 0.2, becameCurrent: false }
    const spec = await rodarTarefa(invalida)
    expect(spec.successToast(invalida)).toBeNull()
    await waitFor(() => expect(screen.getByText(/A avaliação anterior continua em vigor/)).toBeTruthy())
  })

  it("🔴 salva e em vigor, mas um passo depois falhou: avisa (toast de aviso, não de erro) e mantém o \"atualizados\"", async () => {
    render(<EvaluateLevelsButton {...props} evaluated={false} label="Avaliar com IA" />)
    fireEvent.click(screen.getByRole("button", { name: /Avaliar com IA/ }))
    const aviso = "A avaliação está salva e em vigor, mas a marca 18+ pelo nível não foi gravada (timeout). Avaliar de novo a grava."
    await rodarTarefa({ kind: "done", evaluationId: "e1", situation: "valida", problems: [], costUsd: 0.2, becameCurrent: true, warning: aviso })
    await waitFor(() => expect(screen.getByText(/Atributos atualizados.*marca 18\+ pelo nível não foi gravada/)).toBeTruthy())
    expect(toasts.warning).toHaveBeenCalledWith(aviso)
    expect(toasts.error).not.toHaveBeenCalled()
  })

  it("os dois números vêm do dono do custo: ~US$0,22 (mensagem típica, cache frio) e teto US$0,65, que cobre a maior mensagem medida", () => {
    expect(custoAproximadoAvulso()).toBeGreaterThan(0.2)
    expect(custoAproximadoAvulso()).toBeLessThan(0.24)
    expect(NIVEIS_TETO_AVULSO_USD).toBe(0.65)
  })
})
