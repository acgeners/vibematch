/**
 * Os botões "Inferir tags" (por obra e em fila) mostram a falha como falha, com o motivo.
 *
 * 🔴 O sintoma de 01/12/2026: a guarda de chamada paga recusava toda inferência e o toast dizia
 * "0 tag(s) inferida(s)", em verde. A ação passou a devolver `ok: false` com o motivo, e o
 * componente mostra o texto que a ação escreveu, sem reescrevê-lo.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render } from "@testing-library/react"

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock("@/server/queries/current-user", () => ({ ensureAdmin: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/external/acquire-reviews", () => ({ acquireAndPersistWorkReviews: vi.fn() }))
vi.mock("@/server/actions/review-digest", () => ({ generateWorkReviewDigest: vi.fn() }))
const markRecalcPending = vi.fn(async () => {})
vi.mock("@/server/recalc/queue", () => ({
  markRecalcPending: (...a: unknown[]) => markRecalcPending(...(a as [])),
}))

type Outcome =
  | { status: "inferred"; added: number }
  | { status: "skipped"; reason: "no_usable_synopsis" }
  | { status: "failed"; error: string }
let fila: Outcome[] = []
const inferAndPersist = vi.fn(async (): Promise<Outcome> => fila.shift() ?? { status: "inferred", added: 0 })
vi.mock("@/lib/tags/auto-infer", () => ({
  inferAndPersistTagsForWork: (...a: unknown[]) => inferAndPersist(...(a as [])),
}))

// O botão real dispara tarefa, popup de custo e toast; aqui só importa o que o componente
// entrega a ele para formatar o fim.
type FormatDone = (r: unknown) => { ok: boolean; message: string }
const formatos: FormatDone[] = []
vi.mock("@/components/ai-evaluation/task-button", () => ({
  TaskButton: (p: { formatDone: FormatDone }) => {
    formatos.push(p.formatDone)
    return null
  },
}))
vi.mock("@/components/generation/generation-gate", () => ({ GenerationGate: () => null }))

import { inferTagsForWork, inferTagsForWorks } from "@/server/actions/ai-eval-maintenance"
import { TagRowAction, TagBatchAction } from "@/components/ai-evaluation/tag-actions"

const RECUSA = "Chamada paga RECUSADA antes do provider: checkout DESATUALIZADO"

beforeEach(() => {
  fila = []
  formatos.length = 0
  vi.clearAllMocks()
})

describe("inferTagsForWork (por obra)", () => {
  it("🔴 falha: `ok: false` com o motivo — nunca '0 tag(s) inferida(s)'", async () => {
    fila = [{ status: "failed", error: RECUSA }]
    const r = await inferTagsForWork("w1")
    expect(r.ok).toBe(false)
    expect(r.message).toContain("RECUSADA")
    expect(r.message).not.toMatch(/tag\(s\) inferida/)
    expect(markRecalcPending).not.toHaveBeenCalled()
  })

  it("sem sinopse utilizável diz isso, e não '0 tags'", async () => {
    fila = [{ status: "skipped", reason: "no_usable_synopsis" }]
    const r = await inferTagsForWork("w1")
    expect(r).toEqual({ ok: true, added: 0, message: "Sem sinopse utilizável: nada a inferir" })
  })

  it("rodou e não achou nada segue sendo '0 tag(s) inferida(s)', sem marcar recálculo", async () => {
    fila = [{ status: "inferred", added: 0 }]
    expect(await inferTagsForWork("w1")).toEqual({ ok: true, added: 0, message: "0 tag(s) inferida(s)" })
    expect(markRecalcPending).not.toHaveBeenCalled()
  })

  it("tag nova marca o recálculo", async () => {
    fila = [{ status: "inferred", added: 3 }]
    expect((await inferTagsForWork("w1")).message).toBe("3 tag(s) inferida(s)")
    expect(markRecalcPending).toHaveBeenCalledTimes(1)
  })
})

describe("inferTagsForWorks (em fila)", () => {
  it("🔴 uma falha deixa o lote `ok: false` e o aviso traz o motivo", async () => {
    fila = [
      { status: "failed", error: RECUSA },
      { status: "inferred", added: 2 },
      { status: "skipped", reason: "no_usable_synopsis" },
    ]
    const r = await inferTagsForWorks(["a", "b", "c"])
    expect(r).toMatchObject({ ok: false, processed: 1, added: 2, skipped: 1, failed: 1 })
    expect(r.message).toContain("1 falha(s): " + RECUSA)
    expect(markRecalcPending).toHaveBeenCalledTimes(1)
  })

  it("sem falha, `ok: true`", async () => {
    fila = [{ status: "inferred", added: 1 }, { status: "inferred", added: 0 }]
    const r = await inferTagsForWorks(["a", "b"])
    expect(r.ok).toBe(true)
    expect(r.message).toBe("2 obra(s): 1 tag(s)")
  })
})

describe("o componente mostra o que a ação escreveu", () => {
  it("🔴 por obra: falha vira toast de erro com o motivo", () => {
    render(<TagRowAction workId="w1" />)
    const fim = formatos[0]({ ok: false, added: 0, message: `A inferência de tags não rodou: ${RECUSA}` })
    expect(fim.ok).toBe(false)
    expect(fim.message).toContain("RECUSADA")
  })

  it("por obra: 'sem sinopse' não é reescrito como '0 tag(s) inferida(s)'", () => {
    render(<TagRowAction workId="w1" />)
    const msg = "Sem sinopse utilizável: nada a inferir"
    expect(formatos[0]({ ok: true, added: 0, message: msg })).toEqual({ ok: true, message: msg })
  })

  it("🔴 em fila: lote com falha não sai verde", () => {
    render(<TagBatchAction workIds={["a", "b"]} />)
    const fim = formatos[0]({ ok: false, message: `1 obra(s): 2 tag(s), 1 falha(s): ${RECUSA}` })
    expect(fim.ok).toBe(false)
  })
})
