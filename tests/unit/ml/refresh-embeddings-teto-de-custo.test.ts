import { describe, it, expect, beforeEach, vi } from "vitest"

const { embedMock, upsertMock, tamanho } = vi.hoisted(() => ({ embedMock: vi.fn(), upsertMock: vi.fn(), tamanho: { chars: 100 } }))

vi.mock("server-only", () => ({}))
vi.mock("@/server/queries/current-user", () => ({ ensureAdmin: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ upsert: upsertMock }) }) }))
// 150 obras ativas sem embedding ⇒ 150 candidatas, em 2 lotes de 100; a sinopse define o tamanho do texto.
vi.mock("@/lib/supabase/paginate", () => ({
  fetchAllRows: vi.fn(async (_b: unknown, opts: { label: string }) =>
    opts.label.includes("(works)")
      ? Array.from({ length: 150 }, (_, i) => ({
          id: `obra-${i}`, title: `Obra ${i}`, review_digest: null, review_summary: null, category_scores: [], work_tags: [],
          work_synopses: [{ text: "x".repeat(tamanho.chars), is_primary: true, position: 0 }],
        }))
      : [],
  ),
}))
vi.mock("@/lib/ml/embeddings", async (orig) => ({ ...(await orig<typeof import("@/lib/ml/embeddings")>()), embedTexts: embedMock }))

import { EMBEDDING_REFRESH_MAX_USD, refreshEmbeddings } from "@/server/embeddings/refresh"

/** D3 (30/12/2026): o re-embed do catálogo foi autorizado com teto RÍGIDO de US$0,10 por execução. */
describe("Atualizar embeddings: teto rígido de custo", () => {
  beforeEach(() => {
    embedMock.mockReset()
    upsertMock.mockReset()
    upsertMock.mockResolvedValue({ error: null })
  })

  it("o teto é US$0,10", () => {
    expect(EMBEDDING_REFRESH_MAX_USD).toBe(0.1)
  })

  it("estimativa acima do teto: nada é enviado à OpenAI", async () => {
    tamanho.chars = 100_000 // 150 × 100 mil caracteres ⇒ estimativa conservadora US$0,15
    const r = await refreshEmbeddings()
    expect(embedMock).not.toHaveBeenCalled()
    expect(r.refreshed).toBe(0)
    expect(r.failures).toEqual([expect.objectContaining({ kind: "teto_de_custo", works: 150 })])
  })

  it("gasto real que chega ao teto: o lote seguinte não sai", async () => {
    tamanho.chars = 100
    embedMock.mockImplementationOnce(async (texts: string[]) => ({ vectors: texts.map(() => [0]), tokensUsed: 5_000_000 }))
    const r = await refreshEmbeddings()
    expect(embedMock).toHaveBeenCalledTimes(1)
    expect(r.refreshed).toBe(100)
    expect(r.failures).toEqual([expect.objectContaining({ kind: "teto_de_custo", works: 50 })])
  })

  it("o caso normal passa inteiro", async () => {
    tamanho.chars = 2_000
    embedMock.mockImplementation(async (texts: string[]) => ({ vectors: texts.map(() => [0]), tokensUsed: texts.length * 500 }))
    const r = await refreshEmbeddings()
    expect(embedMock).toHaveBeenCalledTimes(2)
    expect(r.refreshed).toBe(150)
    expect(r.failures).toEqual([])
  })
})
