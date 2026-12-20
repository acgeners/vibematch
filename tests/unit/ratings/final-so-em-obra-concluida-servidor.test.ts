import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"

/**
 * O salvamento das categorias (`savePilotTaste`) confere o Final no SERVIDOR: a action é endpoint público, e a trava da
 * tela sozinha seria só visual. Final novo só em obra que terminou de lançar ("Completed") e que a pessoa terminou de
 * ler ("Finished"); o já dado fica (trocar só na releitura de obra concluída); remover é sempre permitido.
 */

vi.mock("server-only", () => ({}))

type Row = Record<string, unknown>
const db: Record<string, Row[]> = { pilot_taste_scores: [], user_work_state: [], works: [] }
const gravado: Row[] = []

function cliente() {
  return {
    from(table: string) {
      const filtros: Array<(r: Row) => boolean> = []
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (c: string, v: unknown) => (filtros.push((r) => r[c] === v), chain),
        maybeSingle: async () => ({ data: (db[table] ?? []).find((r) => filtros.every((f) => f(r))) ?? null, error: null }),
        upsert: async (row: Row) => (gravado.push(row), { error: null }),
      }
      return chain
    },
  }
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => cliente() }))
vi.mock("@/lib/supabase/user", () => ({ createUserClient: async () => cliente() }))
vi.mock("@/server/queries/user-work-state", () => ({
  ensureReadingStateWriter: async () => ({ ok: true, userId: "u", isOwner: true }),
  writeReadingState: vi.fn(async () => ({ error: null })),
}))
vi.mock("@/server/recalc/queue", () => ({ markRecalcPending: vi.fn(async () => {}) }))
vi.mock("@/server/recalc/user-recalc-schedule", () => ({ scheduleUserRecalc: vi.fn() }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/server", () => ({ after: (fn: () => void) => fn() }))

const { savePilotTaste } = await import("@/server/actions/pilot-taste")

const COMPLETED = 1
const HIATUS = 3
const FINISHED = 1
const READ_AGAIN = 12
const READING = 2
const SETE = {
  like_female_lead_score: 8, like_male_lead_score: 8, like_couple_score: 8, like_setting_score: 8,
  like_tone_score: 8, like_art_score: 8, like_pacing_score: 8,
}

function cenario(publicacao: number, status: number, finalGravado: number | null) {
  db.works = [{ id: "w", publication_status_id: publicacao, total_chapters: 50 }]
  db.user_work_state = [{ user_id: "u", work_id: "w", personal_status_id: status, chapters_read: 50, user_score: 8 }]
  db.pilot_taste_scores = finalGravado == null ? [] : [{ user_id: "u", work_id: "w", ...SETE, like_ending_score: finalGravado }]
}
const finalSalvo = () => gravado.at(-1)?.like_ending_score

beforeEach(() => {
  gravado.length = 0
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("o servidor confere o Final", () => {
  it("obra concluída e lida até o fim: aceita o Final", async () => {
    cenario(COMPLETED, FINISHED, null)
    await savePilotTaste("w", { ...SETE, like_ending_score: 10 }, false)
    expect(finalSalvo()).toBe(10)
  })

  it("obra em hiato, mesmo lida até o fim: recusa um Final novo", async () => {
    cenario(HIATUS, FINISHED, null)
    await savePilotTaste("w", { ...SETE, like_ending_score: 10 }, false)
    expect(finalSalvo()).toBeNull()
  })

  it("obra em hiato com Final já dado: não troca, fica o gravado", async () => {
    cenario(HIATUS, FINISHED, 8)
    await savePilotTaste("w", { ...SETE, like_ending_score: 10 }, false)
    expect(finalSalvo()).toBe(8)
  })

  it("obra em hiato com Final já dado: remover é permitido", async () => {
    cenario(HIATUS, FINISHED, 8)
    await savePilotTaste("w", { ...SETE, like_ending_score: null }, true)
    expect(finalSalvo()).toBeNull()
  })

  it("releitura de obra concluída: o Final já dado pode ser trocado", async () => {
    cenario(COMPLETED, READ_AGAIN, 8)
    await savePilotTaste("w", { ...SETE, like_ending_score: 4 }, false)
    expect(finalSalvo()).toBe(4)
  })

  it("obra concluída que ainda não terminou de ler: recusa um Final novo", async () => {
    cenario(COMPLETED, READING, null)
    await savePilotTaste("w", { ...SETE, like_ending_score: 10 }, false)
    expect(finalSalvo()).toBeNull()
  })
})

describe("as telas passam a publicação da obra para a regra do Final", () => {
  const ler = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
  it("página da obra e /rate: o status de publicação de verdade, não um valor fixo", () => {
    expect(ler("components/titles/post-reading-flow.tsx")).toMatch(/released=\{isConcludedPublicationStatus\(publicationStatusId\)\}/)
    expect(ler("components/onboarding/rate-list.tsx")).toMatch(/released=\{isConcludedPublicationStatus\(item\.work\.publicationStatusId\)\}/)
  })
  it("/pilot-taste: a consulta traz o status de publicação", () => {
    expect(ler("server/queries/pilot-taste.ts")).toMatch(/personal_status_id, publication_status_id,/)
  })
})
