import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * As leituras pessoais usadas dentro de `unstable_cache` recebem a conta de fora. Com a conta explícita e a sessão
 * ausente (como dentro do cache), elas consultam a conta recebida — nunca "ninguém" e nunca a conta principal.
 */

vi.mock("server-only", () => ({}))
vi.mock("next/server", () => ({ after: () => {} }))

const h = vi.hoisted(() => ({ eqs: [] as Array<[string, unknown]>, sessaoLida: 0 }))

vi.mock("@/server/queries/current-user", () => ({
  getSessionUserId: async () => {
    h.sessaoLida++
    return null
  },
  getCurrentRole: async () => "leitor",
  getOwnerUserId: async () => "conta-principal",
  ensureSignedIn: async () => ({ ok: false, error: "sem sessão" }),
  ensurePermission: async () => ({ ok: false, error: "sem sessão" }),
}))

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain: Record<string, unknown> = {}
    for (const m of ["from", "select", "order", "in", "not", "is"]) chain[m] = () => chain
    chain.eq = (col: string, v: unknown) => {
      h.eqs.push([col, v])
      return chain
    }
    chain.range = async () => ({ data: [], error: null })
    return chain
  },
}))
vi.mock("@/lib/supabase/paginate", () => ({
  fetchAllRows: async (build: () => unknown) => {
    build()
    return []
  },
}))

import { getReadAckSets } from "@/server/queries/ai-eval-read"
import { getPersonalStateReaderFor } from "@/server/queries/user-work-state"

beforeEach(() => {
  h.eqs = []
  h.sessaoLida = 0
})

describe("leituras com conta explícita", () => {
  it("as marcas de 'lido' consultam a conta recebida, sem ler a sessão", async () => {
    await getReadAckSets("conta-x")
    expect(h.eqs).toContainEqual(["user_id", "conta-x"])
    expect(h.sessaoLida).toBe(0)
  })

  it("sem conta e sem sessão: nada, e o banco não é consultado", async () => {
    const m = await getReadAckSets()
    expect([...m.values()].every((s) => s.size === 0)).toBe(true)
    expect(h.eqs).toEqual([])
  })

  it("o estado pessoal consulta a conta recebida, sem ler a sessão", async () => {
    const leitor = await getPersonalStateReaderFor("conta-x")
    expect(leitor.userId).toBe("conta-x")
    expect(h.eqs).toContainEqual(["user_id", "conta-x"])
    expect(h.sessaoLida).toBe(0)
  })
})
