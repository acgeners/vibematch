import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"

vi.mock("server-only", () => ({}))
vi.mock("@/server/queries/recommendations", () => ({ getRatedWorksForProfile: vi.fn() }))
vi.mock("@/server/queries/ai-cache", () => ({ recordCacheEventAsync: vi.fn() }))
vi.mock("@/lib/orchestration/integrations/taste-profile", () => ({ ensureTasteProfile: vi.fn() }))
vi.mock("@/lib/ai-recommendation/taste-profile", async (original) => ({
  ...(await original<typeof import("@/lib/ai-recommendation/taste-profile")>()),
  loadCurrentTasteProfile: vi.fn(),
  insertNewTasteProfile: vi.fn(),
}))

import { getRatedWorksForProfile } from "@/server/queries/recommendations"
import { ensureTasteProfile } from "@/lib/orchestration/integrations/taste-profile"
import { computeInputHash, loadCurrentTasteProfile } from "@/lib/ai-recommendation/taste-profile"
import { loadOrEnsureProfile } from "@/lib/ai-recommendation/ensure-profile"
import { computeHeuristicFingerprint, isStaleOnlyByReassessment, type ProfileStaleness } from "@/lib/ai-recommendation/profile-drift"
import { buildOwnAssessment, type OwnAssessment } from "@/lib/ai-recommendation/own-assessment"
import { REASSESSMENT_PENDING_NOTICE, withReassessmentNotice } from "@/lib/ai-recommendation/reassessment-notice"
import type { RatedWorkInput, TasteProfileRow } from "@/lib/ai-recommendation/types"

/**
 * No chat, o perfil desatualizado SÓ por obras reavaliadas é sinalizado e não regenerado — a revisão
 * das avaliações pessoais é feita em lotes, e regenerar a cada lote pagaria perfis intermediários. Os
 * outros gatilhos (tags, obras novas, idade) e o stub seguem regenerando como antes.
 */

const CHAVES = ["like_female_lead_score", "like_male_lead_score", "like_couple_score", "like_setting_score", "like_tone_score", "like_art_score", "like_pacing_score"]
const avaliacao = (fl: number): OwnAssessment =>
  buildOwnAssessment(CHAVES.map((key, i) => ({ key, label: key, value: i === 0 ? fl : 8, required: true })), [])

function biblioteca(reavaliadas: number, n = 20): RatedWorkInput[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`,
    title: `t${i}`,
    userScore: 8,
    ownAssessment: avaliacao(i < reavaliadas ? 10 : 8),
    personalStatus: null,
    synopsis: null,
    categoryScores: {},
    tags: [{ name: i % 2 ? "Romance" : "Action", group: null }],
  }))
}

const DIA = 86_400_000
function perfilDe(obras: RatedWorkInput[], over: Partial<TasteProfileRow> = {}): TasteProfileRow {
  return {
    id: "p1", version: 1, is_current: true, is_stub: false, n_works_used: obras.length,
    input_hash: computeInputHash(obras), model_name: "m", prompt_version: "v8",
    profile: { loved_tags: [], avoided_tags: [], loved_themes: [], avoided_themes: [], criterion_preferences: {}, narrative_patterns: [], summary: "" },
    raw_response: null, created_at: new Date(Date.now() - 5 * DIA).toISOString(),
    heuristic_fingerprint: computeHeuristicFingerprint(obras), ...over,
  }
}

const NOVO = { ...perfilDe(biblioteca(0)), id: "p2" }

beforeEach(() => {
  vi.mocked(ensureTasteProfile).mockReset().mockResolvedValue({ status: "succeeded", profile: NOVO, ranLlm: true, costUsd: 0.37 })
})

function cenario(atual: RatedWorkInput[], perfil: TasteProfileRow) {
  vi.mocked(getRatedWorksForProfile).mockResolvedValue(atual)
  vi.mocked(loadCurrentTasteProfile).mockResolvedValue(perfil)
}

describe("o chat (refreshIfStale) e as obras reavaliadas", () => {
  it("desatualizado SÓ por reavaliação: devolve o perfil como está, sinaliza, e não gera nada", async () => {
    cenario(biblioteca(4), perfilDe(biblioteca(0))) // 20% reavaliadas
    const r = await loadOrEnsureProfile({ refreshIfStale: true })
    expect(r).toMatchObject({ staleRefresh: false, updatePendingByReassessment: true, profile: { id: "p1" } })
    expect(ensureTasteProfile).not.toHaveBeenCalled()
  })

  it("reavaliação abaixo do limiar: nem sinaliza nem gera", async () => {
    cenario(biblioteca(2), perfilDe(biblioteca(0))) // 10%
    const r = await loadOrEnsureProfile({ refreshIfStale: true })
    expect(r).toMatchObject({ staleRefresh: false, updatePendingByReassessment: false })
    expect(ensureTasteProfile).not.toHaveBeenCalled()
  })

  it("reavaliação + idade: o gatilho de idade segue regenerando, como antes", async () => {
    cenario(biblioteca(4), perfilDe(biblioteca(0), { created_at: new Date(Date.now() - 95 * DIA).toISOString() }))
    const r = await loadOrEnsureProfile({ refreshIfStale: true })
    expect(r).toMatchObject({ staleRefresh: true, updatePendingByReassessment: false, profile: { id: "p2" } })
    expect(ensureTasteProfile).toHaveBeenCalledTimes(1)
  })

  it("obras novas (sem reavaliação): segue regenerando, como antes", async () => {
    cenario(biblioteca(0, 24), perfilDe(biblioteca(0, 20))) // +20% de obras
    const r = await loadOrEnsureProfile({ refreshIfStale: true })
    expect(r).toMatchObject({ staleRefresh: true, updatePendingByReassessment: false })
    expect(ensureTasteProfile).toHaveBeenCalledTimes(1)
  })

  it("perfil stub: segue sendo promovido a perfil completo, como antes", async () => {
    cenario(biblioteca(4), perfilDe(biblioteca(0), { is_stub: true }))
    const r = await loadOrEnsureProfile({ refreshIfStale: true })
    expect(r).toMatchObject({ staleRefresh: true, updatePendingByReassessment: false })
    expect(ensureTasteProfile).toHaveBeenCalledTimes(1)
  })
})

describe("isStaleOnlyByReassessment", () => {
  const st = (over: Partial<ProfileStaleness>): ProfileStaleness => ({
    stale: true, reason: "reassessed", driftPct: 0, changedTags: 0, lovedJaccard: 1, avoidedJaccard: 1,
    fractionNew: 0, reassessed: 30, fractionReassessed: 0.2, ageDays: 5, ...over,
  })

  it("só o gatilho de reavaliação", () => expect(isStaleOnlyByReassessment(st({}))).toBe(true))
  it("junto de outro gatilho, não", () => {
    expect(isStaleOnlyByReassessment(st({ driftPct: 0.2 }))).toBe(false)
    expect(isStaleOnlyByReassessment(st({ fractionNew: 0.2 }))).toBe(false)
    expect(isStaleOnlyByReassessment(st({ ageDays: 95 }))).toBe(false)
  })
  it("perfil em dia, não", () => expect(isStaleOnlyByReassessment(st({ stale: false, fractionReassessed: 0.05 }))).toBe(false))
})

describe("o aviso no chat", () => {
  it("vem no começo da resposta quando falta atualizar", () => {
    expect(withReassessmentNotice("Oi", true, [])).toBe(`${REASSESSMENT_PENDING_NOTICE}\n\nOi`)
  })

  it("aparece uma vez por conversa", () => {
    const anteriores = [{ role: "user", content: "x" }, { role: "assistant", content: `${REASSESSMENT_PENDING_NOTICE}\n\nOi` }]
    expect(withReassessmentNotice("De novo", true, anteriores)).toBe("De novo")
  })

  it("não aparece quando não há atualização pendente", () => {
    expect(withReassessmentNotice("Oi", false, [])).toBe("Oi")
  })

  it("o chat repassa o sinal do perfil para o aviso", () => {
    const fonte = readFileSync("server/actions/recommendation-chat.ts", "utf8")
    expect(fonte).toMatch(/withReassessmentNotice\(\s*assistantContent,\s*profileResult\.updatePendingByReassessment,/)
  })
})
