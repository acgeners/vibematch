/**
 * A inferência de tags diz o que HOUVE: inferiu, pulou (sem sinopse) ou falhou, com o motivo.
 *
 * 🔴 Até 01/12/2026 `inferAndPersistTagsForWork` devolvia um número e toda falha virava 0. Com o
 * localhost:3000 fora do checkout canônico, a guarda recusou toda chamada paga por horas, e a
 * tela dizia "0 tag(s) inferida(s)" — o mesmo texto de quando o modelo lê e não acha nada.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("server-only", () => ({}))

const inferTagsFromText = vi.fn()
vi.mock("@/lib/tags/infer-from-text", () => ({
  buildTagMenu: vi.fn(async () => ({ systemPrompt: "", allowedByLower: new Map(), count: 0 })),
  buildReviewContext: vi.fn(() => undefined),
  inferTagsFromText: (...a: unknown[]) => inferTagsFromText(...a),
}))
vi.mock("@/lib/tags/ingest", () => ({
  resolveOrCreateTags: vi.fn(async (_sb: unknown, names: string[]) => ({ ids: names.map((n) => `id-${n}`) })),
}))
const recomputeAdultAuto = vi.fn(async () => {})
vi.mock("@/lib/tags/adult-classify", () => ({
  recomputeAdultAuto: (...a: unknown[]) => recomputeAdultAuto(...(a as [])),
}))

const createLoggedMessage = vi.fn()
vi.mock("@/lib/ai/anthropic-client", () => ({
  getAnthropicClient: vi.fn(() => ({})),
  createLoggedMessage: (...a: unknown[]) => createLoggedMessage(...a),
}))

import { inferAndPersistTagsForWork } from "@/lib/tags/auto-infer"

type Res = { data?: unknown; error: { message: string } | null }

/** O mínimo do cliente que a função usa, com cada leitura configurável. */
function fakeDb(cfg: { work?: Res; synopses?: Res; workTags?: Res; tags?: Res; upsert?: Res }) {
  const updates: Array<{ table: string; values: Record<string, unknown> }> = []
  const upserts: unknown[] = []
  const db = {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              const r =
                (table === "works" ? cfg.work : table === "work_synopses" ? cfg.synopses : cfg.workTags) ??
                { data: null, error: null }
              return {
                maybeSingle: async () => r,
                then: (ok: (v: Res) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(r).then(ok, ko),
              }
            },
            in: async () => cfg.tags ?? { data: [], error: null },
          }
        },
        update(values: Record<string, unknown>) {
          updates.push({ table, values })
          return { eq: async () => ({ error: null }) }
        },
        upsert(rows: unknown) {
          upserts.push(rows)
          return Promise.resolve(cfg.upsert ?? { error: null })
        },
      }
    },
  }
  return { db: db as never, updates, upserts }
}

const SINOPSE = "Uma duquesa volta no tempo e decide mudar o destino da família antes da guerra. ".repeat(3)
const OBRA = { data: { canonical_synopsis: SINOPSE, review_digest: null, review_summary: null }, error: null }
const RECUSA =
  "Chamada paga RECUSADA antes do provider: este processo local está apontado para o banco da NUVEM e o código não é o canônico"

const marcouInferencia = (updates: Array<{ values: Record<string, unknown> }>) =>
  updates.some((u) => "tags_inferred_at" in u.values)

beforeEach(() => {
  inferTagsFromText.mockReset()
  createLoggedMessage.mockReset()
  recomputeAdultAuto.mockClear()
})

describe("inferAndPersistTagsForWork", () => {
  it("🔴 a recusa da guarda de chamada paga sai como falha com o motivo, não como 0", async () => {
    inferTagsFromText.mockRejectedValue(new Error(RECUSA))
    const { db, updates } = fakeDb({ work: OBRA })

    const r = await inferAndPersistTagsForWork("w1", { supabase: db })

    expect(r.status).toBe("failed")
    expect(r.status === "failed" && r.error).toContain("RECUSADA")
    // Sem a marca, a obra continua na fila de tags a refazer.
    expect(marcouInferencia(updates)).toBe(false)
  })

  it("leu e não achou tag nova é `inferred` com 0 — o resultado legítimo", async () => {
    inferTagsFromText.mockResolvedValue([])
    const { db, updates } = fakeDb({ work: OBRA })

    expect(await inferAndPersistTagsForWork("w1", { supabase: db })).toEqual({ status: "inferred", added: 0 })
    expect(marcouInferencia(updates)).toBe(true)
  })

  it("passa a obra para a inferência — é por ela que o log liga a chamada à obra", async () => {
    inferTagsFromText.mockResolvedValue([])
    const { db } = fakeDb({ work: OBRA })

    await inferAndPersistTagsForWork("w1", { supabase: db })

    expect(inferTagsFromText).toHaveBeenCalledWith(expect.objectContaining({ workId: "w1" }))
  })

  it("grava só as de confiança alta e conta as gravadas", async () => {
    inferTagsFromText.mockResolvedValue([
      { name: "Regression", confidence: 0.9, evidence: "volta no tempo" },
      { name: "War", confidence: 0.6, evidence: "guerra" },
    ])
    const { db, upserts } = fakeDb({
      work: OBRA,
      workTags: { data: [], error: null },
      tags: { data: [{ id: "id-Regression", name: "Regression" }], error: null },
    })

    expect(await inferAndPersistTagsForWork("w1", { supabase: db })).toEqual({ status: "inferred", added: 1 })
    expect(upserts).toHaveLength(1)
    expect(recomputeAdultAuto).toHaveBeenCalledTimes(1)
  })

  it("sem sinopse utilizável é `skipped`, e o modelo não é chamado", async () => {
    const { db } = fakeDb({
      work: { data: { canonical_synopsis: "", review_digest: null, review_summary: null }, error: null },
      synopses: { data: [{ text: "curta demais" }], error: null },
    })

    expect(await inferAndPersistTagsForWork("w1", { supabase: db })).toEqual({
      status: "skipped",
      reason: "no_usable_synopsis",
    })
    expect(inferTagsFromText).not.toHaveBeenCalled()
  })

  it("🔴 erro ao LER a obra é falha — lido como 'sem sinopse', virava um pulo calado", async () => {
    const { db } = fakeDb({ work: { data: null, error: { message: "canceling statement due to statement timeout" } } })

    const r = await inferAndPersistTagsForWork("w1", { supabase: db })

    expect(r.status).toBe("failed")
    expect(r.status === "failed" && r.error).toContain("statement timeout")
    expect(inferTagsFromText).not.toHaveBeenCalled()
  })

  it("erro ao GRAVAR as tags é falha, mesmo com o modelo já pago", async () => {
    inferTagsFromText.mockResolvedValue([{ name: "Regression", confidence: 0.9, evidence: "x" }])
    const { db } = fakeDb({
      work: OBRA,
      workTags: { data: [], error: null },
      tags: { data: [{ id: "id-Regression", name: "Regression" }], error: null },
      upsert: { error: { message: "fetch failed" } },
    })

    const r = await inferAndPersistTagsForWork("w1", { supabase: db })

    expect(r.status).toBe("failed")
    expect(r.status === "failed" && r.error).toContain("gravação das tags")
  })
})

describe("inferTagsFromText: falha LANÇA, nunca vira lista vazia", () => {
  // O módulo está mockado acima para a função central; aqui vale o código real.
  const real = () => vi.importActual<typeof import("@/lib/tags/infer-from-text")>("@/lib/tags/infer-from-text")
  const menu = { systemPrompt: "menu", allowedByLower: new Map([["regression", "Regression"]]), count: 1 }
  const chave = process.env.ANTHROPIC_API_KEY

  afterEach(() => {
    if (chave === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = chave
  })

  it("🔴 sem ANTHROPIC_API_KEY lança — lista vazia afirmaria que o modelo leu e não achou nada", async () => {
    delete process.env.ANTHROPIC_API_KEY
    const { inferTagsFromText: realInfer } = await real()

    await expect(realInfer({ supabase: {} as never, synopsis: SINOPSE, menu })).rejects.toThrow(/ANTHROPIC_API_KEY/)
    expect(createLoggedMessage).not.toHaveBeenCalled()
  })

  it("resposta sem a ferramenta de tags lança", async () => {
    process.env.ANTHROPIC_API_KEY = "teste"
    createLoggedMessage.mockResolvedValue({ message: { content: [{ type: "text", text: "não sei" }] } })
    const { inferTagsFromText: realInfer } = await real()

    await expect(realInfer({ supabase: {} as never, synopsis: SINOPSE, menu })).rejects.toThrow(/ferramenta/)
  })

  it("com a ferramenta, devolve as tags do vocabulário (o caso que os dois acima não podem quebrar)", async () => {
    process.env.ANTHROPIC_API_KEY = "teste"
    createLoggedMessage.mockResolvedValue({
      message: {
        content: [
          { type: "tool_use", input: { tags: [{ tag: "regression", confidence: "alta", evidence: "volta no tempo" }] } },
        ],
      },
    })
    const { inferTagsFromText: realInfer } = await real()

    expect(await realInfer({ supabase: {} as never, synopsis: SINOPSE, menu })).toEqual([
      { name: "Regression", confidence: 0.9, evidence: "volta no tempo" },
    ])
  })

  it("🔴 resposta cortada no limite lança, mesmo trazendo tags legíveis — a lista veio pela metade", async () => {
    process.env.ANTHROPIC_API_KEY = "teste"
    createLoggedMessage.mockResolvedValue({
      message: {
        stop_reason: "max_tokens",
        content: [
          { type: "tool_use", input: { tags: [{ tag: "regression", confidence: "alta", evidence: "volta no tempo" }] } },
        ],
      },
    })
    const { inferTagsFromText: realInfer } = await real()

    await expect(realInfer({ supabase: {} as never, synopsis: SINOPSE, menu })).rejects.toThrow(/cortada/)
  })

  it("registra a obra no log da chamada e pede até 4096 tokens", async () => {
    process.env.ANTHROPIC_API_KEY = "teste"
    createLoggedMessage.mockResolvedValue({ message: { stop_reason: "tool_use", content: [{ type: "tool_use", input: { tags: [] } }] } })
    const { inferTagsFromText: realInfer } = await real()

    await realInfer({ supabase: {} as never, synopsis: SINOPSE, menu, workId: "w1" })

    const [, params, log] = createLoggedMessage.mock.calls[0] as [unknown, { max_tokens: number }, { operation: string; metadata: Record<string, unknown> }]
    expect(params.max_tokens).toBe(4096)
    expect(log.operation).toBe("tag_inference")
    expect(log.metadata.work_id).toBe("w1")
  })
})
