// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

/**
 * "Desfazer esta avaliação" (migration 231). Quem desfaz é o banco (`undo_ai_evaluation`, ensaiado
 * na nuvem em transação com ROLLBACK); a action é a porta HTTP. O que ela tem de garantir, e que
 * regride calado:
 *
 * - só desfaz a avaliação EM VIGOR: uma página aberta há tempo não desfaz uma avaliação mais nova;
 * - o `adult_content` da anterior vai com o limite de HOJE (a sugestão gravada tem o da época);
 * - o gate é o de curadoria (endpoint público).
 */
const h = vi.hoisted(() => ({
  evals: [] as Array<{ id: string; ai_evaluation_scores: Array<{ criterion_slug: string; suggested_score: number }> }>,
  rpc: vi.fn(async (..._a: unknown[]) => ({ data: {} as unknown, error: null as { message: string } | null })),
  admin: { ok: true } as { ok: true } | { ok: false; error: string },
  bounds: { floor: null as number | null, ceiling: null as number | null },
}))

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock("@/server/recalc/queue", () => ({ markRecalcPending: vi.fn(async () => {}) }))
vi.mock("@/server/queries/alignment", () => ({ markWorkAlignmentStale: vi.fn(async () => {}) }))
vi.mock("@/server/queries/current-user", () => ({
  ensureAdmin: async () => h.admin,
  getSessionUserId: async () => "curadora",
}))
vi.mock("@/server/queries/adult-content-bounds", () => ({
  loadAdultContentBounds: async () => ({ ...h.bounds, reasons: [], explicitSignals: [], hasEditionMarkerOnly: false, conflict: false }),
}))
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: async () => ({ data: h.evals, error: null }),
    }
    return { from: () => query, rpc: (...a: unknown[]) => h.rpc(...a) }
  },
}))

import { undoAiEvaluation } from "@/server/actions/ai-evaluation-undo"

const atual = { id: "eval-novo", ai_evaluation_scores: [{ criterion_slug: "adult_content", suggested_score: 4 }] }
const anterior = { id: "eval-velho", ai_evaluation_scores: [{ criterion_slug: "adult_content", suggested_score: 9.5 }] }

beforeEach(() => {
  h.evals = [atual, anterior]
  h.rpc.mockClear()
  h.admin = { ok: true }
  h.bounds = { floor: null, ceiling: null }
})

describe("undoAiEvaluation", () => {
  it("desfaz a avaliação em vigor e manda o adult_content da anterior", async () => {
    const r = await undoAiEvaluation({ workId: "w1", evaluationId: "eval-novo", reason: "  fonte fora do ar  " })
    expect(r).toEqual({ ok: true, restored: true })
    expect(h.rpc).toHaveBeenCalledWith("undo_ai_evaluation", {
      p_eval: "eval-novo",
      p_by: "curadora",
      p_reason: "fonte fora do ar",
      p_adult_content: 9.5,
    })
  })

  it("🔴 o adult_content da anterior passa pelo limite de HOJE", async () => {
    h.bounds = { floor: null, ceiling: 6 }
    await undoAiEvaluation({ workId: "w1", evaluationId: "eval-novo" })
    expect((h.rpc.mock.calls[0][1] as { p_adult_content: number }).p_adult_content).toBe(6)
  })

  it("🔴 recusa desfazer uma avaliação que não é a em vigor (página aberta há tempo)", async () => {
    const r = await undoAiEvaluation({ workId: "w1", evaluationId: "eval-velho" })
    expect(r.ok).toBe(false)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("sem anterior, desfaz sem adult_content e avisa que não restaurou", async () => {
    h.evals = [atual]
    const r = await undoAiEvaluation({ workId: "w1", evaluationId: "eval-novo" })
    expect(r).toEqual({ ok: true, restored: false })
    expect((h.rpc.mock.calls[0][1] as { p_adult_content: unknown }).p_adult_content).toBeNull()
  })

  it("sem curadoria, nada acontece", async () => {
    h.admin = { ok: false, error: "Só o Curador do catálogo pode fazer isso" }
    const r = await undoAiEvaluation({ workId: "w1", evaluationId: "eval-novo" })
    expect(r.ok).toBe(false)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it("erro do banco volta como erro, não como sucesso", async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: "só a avaliação em vigor" } })
    const r = await undoAiEvaluation({ workId: "w1", evaluationId: "eval-novo" })
    expect(r).toEqual({ ok: false, error: "só a avaliação em vigor" })
  })
})
