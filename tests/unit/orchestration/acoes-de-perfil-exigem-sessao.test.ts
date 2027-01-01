import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Toda action "use server" é um endpoint público: sem sessão ela não grava nem lê dado pessoal, e nunca resolve a
 * conta pelo fallback de `getCurrentUserId()`.
 *
 * - `generateTasteProfileAction` exige sessão e passa a conta explícita à leitura das notas e à gravação.
 * - `rerunRecommendationFromExistingAction` exige sessão e só lê execução do próprio dono.
 */

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }))

const h = vi.hoisted(() => ({
  sessao: null as string | null,
  eqs: [] as Array<[string, unknown]>,
  fromChamado: 0,
  lidas: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []),
  gravar: vi.fn(async (args: Record<string, unknown>) => ({ id: "perfil-novo", ...args })),
}))

vi.mock("@/server/queries/current-user", () => ({
  getSessionUserId: async () => h.sessao,
  getCurrentUserId: async () => {
    throw new Error("o fallback para a conta principal foi usado")
  },
  ensureAdmin: async () => ({ ok: true }),
}))

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain: Record<string, unknown> = {}
    chain.from = () => {
      h.fromChamado++
      return chain
    }
    chain.select = () => chain
    chain.eq = (col: string, v: unknown) => {
      h.eqs.push([col, v])
      return chain
    }
    chain.maybeSingle = async () => ({ data: { mode: "ranking", user_context: null }, error: null })
    return chain
  },
}))

vi.mock("@/server/queries/ai-quota", () => ({
  ensureAiConsumption: async () => ({ ok: false, error: "sem permissão de IA" }),
  ensureAiBudget: async () => ({ ok: false, error: "sem permissão de IA" }),
}))

vi.mock("@/server/queries/recommendations", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getRatedWorksForProfile: h.lidas,
}))

vi.mock("@/lib/ai-recommendation/taste-profile", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  insertNewTasteProfile: h.gravar,
}))

import { generateTasteProfileAction, rerunRecommendationFromExistingAction } from "@/server/actions/recommendations"

beforeEach(() => {
  h.sessao = null
  h.eqs = []
  h.fromChamado = 0
  h.lidas.mockClear()
  h.gravar.mockClear()
})

describe("SEG-01: gerar o perfil de gosto exige sessão", () => {
  it("sem sessão: devolve erro e não lê nem grava nada", async () => {
    const r = await generateTasteProfileAction()
    expect(r.error).toMatch(/Entre na sua conta/)
    expect(h.lidas).not.toHaveBeenCalled()
    expect(h.gravar).not.toHaveBeenCalled()
  })

  it("com sessão: a conta da sessão vai explícita à leitura das notas e à gravação", async () => {
    h.sessao = "conta-da-sessao"
    const r = await generateTasteProfileAction()
    expect(r.error).toBeUndefined()
    expect(h.lidas).toHaveBeenCalledWith(undefined, "conta-da-sessao")
    expect(h.gravar).toHaveBeenCalledTimes(1)
    expect(h.gravar.mock.calls[0][0]).toMatchObject({ userId: "conta-da-sessao" })
  })
})

describe("SEG-03: repetir uma execução exige sessão e ser o dono", () => {
  it("sem sessão: devolve erro antes de ler a execução", async () => {
    const r = await rerunRecommendationFromExistingAction("run-1")
    expect(r.error).toMatch(/Entre na sua conta/)
    expect(h.fromChamado).toBe(0)
  })

  it("com sessão: a leitura da execução filtra pelo dono", async () => {
    h.sessao = "conta-da-sessao"
    await rerunRecommendationFromExistingAction("run-1")
    expect(h.eqs).toContainEqual(["id", "run-1"])
    expect(h.eqs).toContainEqual(["user_id", "conta-da-sessao"])
  })
})
