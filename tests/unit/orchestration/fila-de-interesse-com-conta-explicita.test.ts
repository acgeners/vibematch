import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * O caminho REAL de `getSynopsisQueueWorks` com conta explícita e sem sessão (como dentro de `unstable_cache`). As
 * leituras internas — inclusive a das previsões do perfil (`lerPrevisoesDoPerfil`) — têm de usar a conta recebida. O
 * teste de integração das contagens simula a fila inteira e por isso não enxerga essas dependências; este exercita a
 * função de verdade, com o banco simulado.
 */

vi.mock("server-only", () => ({}))
vi.mock("next/server", () => ({ after: () => {} }))

const h = vi.hoisted(() => ({
  sessaoLida: 0,
  eqs: [] as Array<[string, string, unknown]>,
  ins: [] as Array<[string, string, unknown]>,
}))

vi.mock("@/server/queries/current-user", () => ({
  getSessionUserId: async () => {
    h.sessaoLida++
    return null
  },
  getCurrentUserId: async () => {
    throw new Error("o fallback para a conta principal foi usado")
  },
  getOwnerUserId: async () => "conta-principal",
  getCurrentRole: async () => "leitor",
  ensureSignedIn: async () => ({ ok: false, error: "sem sessão" }),
  ensurePermission: async () => ({ ok: false, error: "sem sessão" }),
  canConsumeAi: async () => false,
}))

/** Cliente simulado: registra filtros por tabela; `taste_profile` devolve o perfil da conta recebida. */
function cliente() {
  const novaConsulta = (tabela: string) => {
    const q: Record<string, unknown> = {}
    const resultado = () =>
      tabela === "taste_profile"
        ? { data: h.eqs.some(([t, c, v]) => t === "taste_profile" && c === "user_id" && v === "conta-x") ? [{ id: "perfil-da-conta-x" }] : [], error: null, count: 0 }
        : { data: [], error: null, count: 0 }
    for (const m of ["select", "order", "not", "is", "neq", "gt", "gte", "lt", "lte", "or", "filter", "match", "contains", "overlaps", "limit"]) q[m] = () => q
    q.eq = (col: string, v: unknown) => {
      h.eqs.push([tabela, col, v])
      return q
    }
    q.in = (col: string, v: unknown) => {
      h.ins.push([tabela, col, v])
      return q
    }
    q.range = async () => resultado()
    q.maybeSingle = async () => ({ data: null, error: null })
    q.single = async () => ({ data: null, error: null })
    q.then = (ok: (r: unknown) => unknown, erro?: (e: unknown) => unknown) => Promise.resolve(resultado()).then(ok, erro)
    return q
  }
  return { from: (t: string) => novaConsulta(t) }
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => cliente() }))
vi.mock("@/lib/supabase/paginate", () => ({
  fetchAllRows: async (build: () => unknown) => {
    await build()
    return []
  },
  fetchAllRowsParallel: async (contar: () => unknown, pagina: () => unknown) => {
    await contar()
    await pagina()
    return []
  },
}))

import { getSynopsisQueueWorks } from "@/server/queries/recommendations"

beforeEach(() => {
  h.sessaoLida = 0
  h.eqs = []
  h.ins = []
})

describe("fila de Interesse com conta explícita: o caminho real", () => {
  it("a leitura das previsões é recortada pelo perfil da conta recebida, sem consultar a sessão", async () => {
    await getSynopsisQueueWorks({ states: ["unpredicted", "stale"], countOnly: true, userId: "conta-x" })
    expect(h.eqs).toContainEqual(["taste_profile", "user_id", "conta-x"])
    expect(h.ins).toContainEqual(["synopsis_quality_predictions", "taste_profile_id", ["perfil-da-conta-x"]])
    expect(h.sessaoLida).toBe(0)
  })
})
