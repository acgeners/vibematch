/**
 * A cascata "Gerar tudo" PARA quando a inferência de tags falha, como já parava na sinopse e no
 * digest.
 *
 * 🔴 O passo seguinte avalia e ACEITA as 9 notas lendo `work_tags`. Até 01/12/2026 a falha das
 * tags virava a nota "0 tags" e a cascata seguia, aceitando notas sem as tags que a avaliação
 * deveria ler.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("@/server/recalc/queue", () => ({ markRecalcPending: vi.fn(async () => {}), recalculateScoresNow: vi.fn() }))
vi.mock("@/server/queries/current-user", () => ({ ensureAdmin: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
  }),
}))

vi.mock("@/lib/ai-recommendation/consolidate-for-work", () => ({
  consolidateSynopsisForWork: vi.fn(async () => ({})),
}))
vi.mock("@/lib/orchestration/integrations/reviews", () => ({ ensureReviewSummary: vi.fn(async () => ({})) }))
vi.mock("@/server/actions/review-digest", () => ({ generateWorkReviewDigest: vi.fn(async () => ({})) }))

type Outcome =
  | { status: "inferred"; added: number }
  | { status: "skipped"; reason: "no_usable_synopsis" }
  | { status: "failed"; error: string }
let tags: Outcome = { status: "inferred", added: 0 }
vi.mock("@/lib/tags/auto-infer", () => ({ inferAndPersistTagsForWork: vi.fn(async () => tags) }))

const triggerAiEvaluation = vi.fn(async () => ({
  data: {
    evaluation: { id: "eval-1", ai_evaluation_scores: [{ criterion_slug: "romance", suggested_score: 7 }] },
  },
}))
vi.mock("@/server/actions/ai", () => ({
  triggerAiEvaluation: () => triggerAiEvaluation(),
  submitAiReview: vi.fn(async () => ({})),
}))
vi.mock("@/lib/ai-evaluation/synopsis-quality-runner", () => ({ autoPredictSynopsisQuality: vi.fn(async () => ({})) }))
vi.mock("@/server/actions/recommendations", () => ({ rerankSingleWorkAction: vi.fn(async () => ({})) }))
vi.mock("@/server/embeddings/refresh", () => ({ refreshEmbeddingForWork: vi.fn(async () => ({})) }))
vi.mock("@/server/comix/resolver", () => ({
  ensureComixReady: vi.fn(async () => ({ confirmed: true })),
  resolveComixDataResilient: vi.fn(async () => {}),
}))
vi.mock("@/lib/external/comick-health", () => ({ ensureComicKReady: vi.fn(async () => ({ confirmed: true })) }))
vi.mock("@/lib/external/acquire-reviews", () => ({ acquireAndPersistWorkReviews: vi.fn(async () => {}) }))
vi.mock("@/server/queries/work-reviews", () => ({ countWorkReviews: vi.fn(async () => 5) }))

const { generateAllWorkData } = await import("@/server/actions/generate-all")

beforeEach(() => {
  triggerAiEvaluation.mockClear()
})

describe("generateAllWorkData: o passo das tags", () => {
  it("🔴 falha nas tags é fatal: a cascata para antes de avaliar e aceitar as notas", async () => {
    tags = { status: "failed", error: "Chamada paga RECUSADA antes do provider" }
    const r = await generateAllWorkData("obra-1", { proceed: true, proceedWithoutReviews: true })
    expect(r).toMatchObject({ status: "failed", failed: "enrich_tags" })
    expect("error" in r && r.error).toContain("RECUSADA")
    expect(triggerAiEvaluation).not.toHaveBeenCalled()
  })

  it("sem sinopse utilizável não é falha: a cascata chega à avaliação", async () => {
    tags = { status: "skipped", reason: "no_usable_synopsis" }
    const r = await generateAllWorkData("obra-1", { proceed: true, proceedWithoutReviews: true })
    expect(r.status).not.toBe("failed")
    expect(triggerAiEvaluation).toHaveBeenCalledTimes(1)
  })
})
