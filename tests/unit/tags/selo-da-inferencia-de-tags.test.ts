/**
 * O selo da inferência de tags (rodapé do card de Tags) mostra o modelo da MESMA inferência
 * cuja data ele imprime, e "nenhuma" quando a obra não tem tag inferida.
 *
 * Até 31/12/2026 o modelo saía sempre "sem registro" (a chamada não levava a obra no log) e
 * zero tags também saía "sem registro", como se a contagem tivesse se perdido.
 */
import { describe, it, expect, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { inferredTagsLabel, tagInferenceModel } from "@/lib/tags/inference-provenance"

const HAIKU = "claude-haiku-4-5-20251001"

describe("tagInferenceModel", () => {
  it("a chamada registrada logo antes da data gravada é a da inferência", () => {
    // Medido na nuvem em 31/12: chamada às 07:05:00.008, data gravada às 07:05:00.095.
    expect(tagInferenceModel({ model: HAIKU, at: "2026-12-31T07:05:00.008Z" }, "2026-12-31T07:05:00.095Z")).toBe(HAIKU)
  })

  it("🔴 chamada de outra execução não empresta o modelo a esta data", () => {
    // Uma inferência antiga (sem a obra no log) e uma chamada nova que falhou depois.
    expect(tagInferenceModel({ model: HAIKU, at: "2026-12-31T09:00:00Z" }, "2026-08-10T12:00:00Z")).toBeNull()
    expect(tagInferenceModel({ model: HAIKU, at: "2026-12-30T09:00:00Z" }, "2026-12-31T07:05:00Z")).toBeNull()
  })

  it("sem chamada, sem modelo ou sem data, não há o que mostrar", () => {
    expect(tagInferenceModel(undefined, "2026-12-31T07:05:00Z")).toBeNull()
    expect(tagInferenceModel({ model: null, at: "2026-12-31T07:05:00Z" }, "2026-12-31T07:05:00Z")).toBeNull()
    expect(tagInferenceModel({ model: HAIKU, at: "2026-12-31T07:05:00Z" }, null)).toBeNull()
  })
})

describe("inferredTagsLabel", () => {
  it("🔴 zero é 'nenhuma', não falta de registro", () => {
    expect(inferredTagsLabel(0)).toBe("nenhuma")
  })

  it("singular e plural", () => {
    expect(inferredTagsLabel(1)).toBe("1 tag")
    expect(inferredTagsLabel(8)).toBe("8 tags")
  })
})

describe("getWorkAiProvenance lê a inferência de tags", () => {
  it("pede tag_inference ao log e devolve o modelo da chamada mais recente da obra", async () => {
    const pedidas: string[][] = []
    const rows = [
      { operation: "tag_inference", model_name: HAIKU, prompt_version: null, created_at: "2026-12-31T07:05:00.008Z" },
      { operation: "review_digest", model_name: "claude-sonnet-5", prompt_version: "v3", created_at: "2026-12-30T10:00:00Z" },
    ]
    const query = {
      select: () => query,
      eq: () => query,
      in: (_col: string, ops: string[]) => {
        pedidas.push(ops)
        return query
      },
      order: () => query,
      limit: async () => ({ data: rows, error: null }),
    }
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => query }) }))
    vi.resetModules()
    const { getWorkAiProvenance } = await import("@/server/queries/ai-provenance")

    const out = await getWorkAiProvenance("w1")

    expect(pedidas[0]).toContain("tag_inference")
    expect(out.tag_inference).toEqual({ model: HAIKU, promptVersion: null, at: "2026-12-31T07:05:00.008Z" })
    vi.doUnmock("@/lib/supabase/admin")
  })
})
