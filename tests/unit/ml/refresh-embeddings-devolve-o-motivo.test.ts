import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

const { embedMock, upsertMock } = vi.hoisted(() => ({
  embedMock: vi.fn(),
  upsertMock: vi.fn(),
}))

vi.mock("server-only", () => ({}))
vi.mock("@/server/queries/current-user", () => ({ ensureAdmin: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ upsert: upsertMock }) }),
}))
// 150 obras ativas e nenhum embedding salvo ⇒ 150 candidatas, em 2 lotes de 100.
vi.mock("@/lib/supabase/paginate", () => ({
  fetchAllRows: vi.fn(async (_build: unknown, opts: { label: string }) =>
    opts.label.includes("(works)")
      ? Array.from({ length: 150 }, (_, i) => ({
          id: `obra-${i}`,
          title: `Obra ${i}`,
          review_digest: null,
          review_summary: null,
          category_scores: [],
          work_tags: [],
          work_synopses: [],
        }))
      : [],
  ),
}))
vi.mock("@/lib/ml/embeddings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ml/embeddings")>()),
  embedTexts: embedMock,
}))

import { refreshEmbeddings, WRITE_BATCH_SIZE } from "@/server/embeddings/refresh"
import { describeEmbeddingFailure } from "@/lib/ml/embedding-failure"
import { OpenAIEmbeddingsError } from "@/lib/ml/embeddings"

const SEM_CREDITO = new OpenAIEmbeddingsError("OpenAI embeddings falhou (429): You have no credits remaining.", {
  status: 429,
  type: "insufficient_quota",
  code: "credit_balance_exhausted",
})
const RITMO = new OpenAIEmbeddingsError("OpenAI embeddings falhou (429): Rate limit reached.", {
  status: 429,
  type: "requests",
  code: "rate_limit_exceeded",
})
const sucesso = async (texts: string[]) => ({ vectors: texts.map(() => [0]), tokensUsed: 10 })

/**
 * O refresh devolve POR QUE as obras falharam — e para de bater na API quando o
 * motivo vale pra conta inteira.
 *
 * 🔴 Antes ele devolvia só `failed: 15`, o motivo ficava no `console.error` e a tela
 * mandava "ver os logs do servidor". E sem crédito ele seguia pro lote seguinte, que
 * recebia a mesma recusa.
 */
describe("refreshEmbeddings devolve o motivo da falha", () => {
  beforeEach(() => {
    embedMock.mockReset()
    upsertMock.mockReset()
    upsertMock.mockResolvedValue({ error: null })
  })

  it("sem crédito: para no 1º lote e conta as não tentadas pelo MESMO motivo", async () => {
    embedMock.mockRejectedValue(SEM_CREDITO)
    const r = await refreshEmbeddings()

    expect(embedMock, "seguiu pro lote seguinte depois de a conta recusar").toHaveBeenCalledTimes(1)
    expect(upsertMock).not.toHaveBeenCalled()
    expect(r.refreshed).toBe(0)
    expect(r.failed).toBe(150)
    expect(r.failures).toEqual([
      expect.objectContaining({ kind: "sem_credito", works: 150 }),
    ])
  })

  it("limite de ritmo: o lote seguinte AINDA é tentado", async () => {
    embedMock.mockRejectedValueOnce(RITMO).mockImplementationOnce(sucesso)
    const r = await refreshEmbeddings()

    expect(embedMock).toHaveBeenCalledTimes(2)
    expect(r.refreshed).toBe(50)
    expect(r.failed).toBe(100)
    expect(r.failures).toEqual([expect.objectContaining({ kind: "limite_de_ritmo", works: 100 })])
  })

  it("falha de gravação no banco também volta com o motivo, e só o lote dela se perde", async () => {
    embedMock.mockImplementation(sucesso)
    const FK = { code: "23503", message: "insert or update violates foreign key constraint" }
    upsertMock.mockResolvedValueOnce({ error: FK })
    const r = await refreshEmbeddings()

    expect(r.refreshed).toBe(150 - WRITE_BATCH_SIZE)
    expect(r.failures).toEqual([
      expect.objectContaining({ kind: "gravacao", detail: FK.message, works: WRITE_BATCH_SIZE }),
    ])
    expect(upsertMock, "erro que não é de tempo não se repete").toHaveBeenCalledTimes(150 / WRITE_BATCH_SIZE)
  })

  it("a soma das obras por motivo fecha com o total de falhas", async () => {
    embedMock.mockRejectedValue(SEM_CREDITO)
    const r = await refreshEmbeddings()
    const soma = r.failures.reduce((s, f) => s + f.works, 0)
    expect(soma).toBe(r.failed)
  })
})

/**
 * 🔴 Em 21/12/2026 a gravação dos 24 vetores de uma vez passou dos 8 s que o Supabase dá a cada
 * comando ("canceling statement due to statement timeout") e NENHUM foi salvo, com a OpenAI já
 * cobrada. Hoje a gravação vai em lotes pequenos, e o tempo esgotado é repetido sem nova chamada.
 */
describe("gravação de embeddings em lotes pequenos", () => {
  const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" }

  beforeEach(() => {
    embedMock.mockReset()
    upsertMock.mockReset()
    upsertMock.mockResolvedValue({ error: null })
    embedMock.mockImplementation(sucesso)
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  async function rodar() {
    const pendente = refreshEmbeddings()
    await vi.runAllTimersAsync()
    return pendente
  }

  it("nenhum comando grava mais que WRITE_BATCH_SIZE linhas", async () => {
    const r = await rodar()
    expect(r.refreshed).toBe(150)
    expect(upsertMock).toHaveBeenCalledTimes(150 / WRITE_BATCH_SIZE)
    for (const [rows] of upsertMock.mock.calls) expect((rows as unknown[]).length).toBeLessThanOrEqual(WRITE_BATCH_SIZE)
  })

  it("tempo esgotado é repetido e grava, SEM chamar a OpenAI de novo", async () => {
    upsertMock.mockResolvedValueOnce({ error: TIMEOUT }).mockResolvedValueOnce({ error: TIMEOUT })
    const r = await rodar()

    expect(r.refreshed).toBe(150)
    expect(r.failed).toBe(0)
    expect(embedMock, "repetir a gravação chamou a OpenAI de novo").toHaveBeenCalledTimes(2)
    expect(upsertMock).toHaveBeenCalledTimes(150 / WRITE_BATCH_SIZE + 2)
  })

  it("tempo esgotado nas 3 tentativas: perde só aquele lote, com o motivo legível", async () => {
    upsertMock
      .mockResolvedValueOnce({ error: TIMEOUT })
      .mockResolvedValueOnce({ error: TIMEOUT })
      .mockResolvedValueOnce({ error: TIMEOUT })
    const r = await rodar()

    expect(r.refreshed).toBe(150 - WRITE_BATCH_SIZE)
    expect(r.failures).toEqual([
      expect.objectContaining({ kind: "gravacao", detail: TIMEOUT.message, works: WRITE_BATCH_SIZE }),
    ])
    expect(describeEmbeddingFailure(r.failures[0])).toMatch(/demorou demais para gravar/)
  })

  it("queda de conexão na gravação é falha de GRAVAÇÃO, não da OpenAI, e não conta duas vezes", async () => {
    upsertMock.mockRejectedValueOnce(new TypeError("fetch failed"))
    const r = await rodar()

    expect(r.refreshed).toBe(150 - WRITE_BATCH_SIZE)
    expect(r.failed).toBe(WRITE_BATCH_SIZE)
    expect(r.failures).toEqual([expect.objectContaining({ kind: "gravacao", works: WRITE_BATCH_SIZE })])
  })
})
