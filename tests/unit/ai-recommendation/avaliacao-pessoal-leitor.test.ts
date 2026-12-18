import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * O leitor da avaliação pessoal (`loadOwnAssessments`): de QUEM lê, QUAIS colunas, e com que rótulos.
 *
 * 🔴 O banco falso RESPEITA as colunas pedidas no `select` e os filtros. Um falso que devolve a
 * linha inteira deixaria passar o defeito mais provável aqui — uma leitura que esquece o Final
 * (`like_ending_score`) ou uma coluna da régua antiga —, porque o dado apareceria mesmo sem ter sido pedido.
 */
vi.mock("server-only", () => ({}))

type Row = Record<string, unknown>
const db: Record<string, Row[]> = { criteria: [], pilot_taste_scores: [], user_work_state: [] }
const consultas: string[] = []

function fakeClient() {
  return {
    from(table: string) {
      let colunas: string[] | null = null
      const filtros: Array<(r: Row) => boolean> = []
      const exec = () => {
        consultas.push(table)
        const linhas = (db[table] ?? []).filter((r) => filtros.every((f) => f(r)))
        const data = colunas
          ? linhas.map((r) => Object.fromEntries(colunas!.map((c) => [c, r[c] ?? null])))
          : linhas
        return { data, error: null }
      }
      const chain: Record<string, unknown> = {
        select: (cols: string) => ((colunas = cols.split(",").map((c) => c.trim())), chain),
        eq: (c: string, v: unknown) => (filtros.push((r) => r[c] === v), chain),
        in: (c: string, vs: unknown[]) => (filtros.push((r) => vs.includes(r[c])), chain),
        then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, err),
      }
      return chain
    },
  }
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeClient() }))

const { loadOwnAssessments, ownAssessmentOf } = await import("@/server/queries/own-assessment")
const { formatOwnAssessment } = await import("@/lib/ai-recommendation/own-assessment")

const CRITERIOS: Array<[string, string, string]> = [
  ["taste_female_lead", "like_female_lead_score", "Female Lead"],
  ["taste_male_lead", "like_male_lead_score", "Male Lead"],
  ["taste_couple", "like_couple_score", "Casal e Interações"],
  ["taste_setting", "like_setting_score", "Ambientação & Premissa"],
  ["taste_tone", "like_tone_score", "Tom & Emoção"],
  ["taste_art", "like_art_score", "Arte"],
  ["taste_pacing", "like_pacing_score", "Ritmo"],
  ["taste_ending", "like_ending_score", "Final"],
]

const EU = "user-eu"
const OUTRA = "user-outra"
const sete = (v: number) => ({
  like_female_lead_score: v, like_male_lead_score: v, like_couple_score: v, like_setting_score: v,
  like_tone_score: v, like_art_score: v, like_pacing_score: v,
})

beforeEach(() => {
  consultas.length = 0
  db.criteria = CRITERIOS.map(([slug, key, criteria]) => ({ slug, key, criteria, eval_type: "Gosto", emoji: "", description: "", ranges: [] }))
  db.pilot_taste_scores = [
    { user_id: EU, work_id: "w-completa-final", ...sete(8), like_ending_score: 2 },
    { user_id: EU, work_id: "w-completa", ...sete(8), like_ending_score: null },
    { user_id: EU, work_id: "w-parcial", like_female_lead_score: 10, like_art_score: 4 },
    { user_id: EU, work_id: "w-parcial-sem-antiga", like_tone_score: 8 },
    // a MESMA obra avaliada por outra pessoa — nunca pode aparecer para mim
    { user_id: OUTRA, work_id: "w-so-antiga", ...sete(10), like_ending_score: 10 },
  ]
  db.user_work_state = [
    { user_id: EU, work_id: "w-completa", post_story_score: 4 },
    { user_id: EU, work_id: "w-parcial", post_story_score: 8, post_originality_score: 10 },
    { user_id: EU, work_id: "w-so-antiga", post_pacing_score: 6.5 },
    { user_id: OUTRA, work_id: "w-completa", post_story_score: 10 },
    // eu não tenho a avaliação antiga desta obra; a outra pessoa tem — e as minhas categorias estão
    // incompletas, ou seja, a reserva SERIA usada: é aqui que um vazamento apareceria.
    { user_id: OUTRA, work_id: "w-parcial-sem-antiga", post_story_score: 10, post_pacing_score: 2 },
  ]
})

describe("loadOwnAssessments", () => {
  it("lê o Final quando avaliado (a coluna precisa estar no select)", async () => {
    const m = await loadOwnAssessments(EU, ["w-completa-final"])
    const a = ownAssessmentOf(m, "w-completa-final")
    expect(a.taste?.scores.map((s) => `${s.label} ${s.stars}`)).toContain("Final 1")
  })

  it("as 7 completas: a avaliação antiga dela não vai", async () => {
    const a = ownAssessmentOf(await loadOwnAssessments(EU, ["w-completa"]), "w-completa")
    expect(a.taste?.scores).toHaveLength(7)
    expect(a.legacyQuality).toBeNull()
  })

  it("incompletas: as que faltam nomeadas pelos rótulos de `criteria`, e a antiga como reserva", async () => {
    const a = ownAssessmentOf(await loadOwnAssessments(EU, ["w-parcial"]), "w-parcial")
    expect(a.taste?.notRated).toEqual(["Male Lead", "Casal e Interações", "Ambientação & Premissa", "Tom & Emoção", "Ritmo"])
    expect(a.legacyQuality?.map((s) => s.label)).toEqual(["História", "Originalidade"])
  })

  it("só lê o usuário pedido: as categorias de OUTRA pessoa na mesma obra não aparecem", async () => {
    const a = ownAssessmentOf(await loadOwnAssessments(EU, ["w-so-antiga"]), "w-so-antiga")
    expect(a.taste).toBeNull()
    expect(a.legacyQuality?.map((s) => `${s.label} ${s.stars}`)).toEqual(["Ritmo 3"])
    const linhas = formatOwnAssessment(a).join("\n")
    expect(linhas).not.toContain("Final")
  })

  it("e a avaliação antiga de outra pessoa também não — onde a reserva seria usada", async () => {
    const a = ownAssessmentOf(await loadOwnAssessments(EU, ["w-parcial-sem-antiga"]), "w-parcial-sem-antiga")
    expect(a.taste?.scores.map((s) => s.label)).toEqual(["Tom & Emoção"])
    expect(a.legacyQuality).toBeNull()
    const outra = ownAssessmentOf(await loadOwnAssessments(OUTRA, ["w-parcial-sem-antiga"]), "w-parcial-sem-antiga")
    expect(outra.taste).toBeNull()
    expect(outra.legacyQuality?.map((s) => `${s.label} ${s.stars}`)).toEqual(["História 5", "Ritmo 1"])
  })

  it("sem usuário (Deep Dive sem sessão): nenhuma leitura, nenhuma avaliação", async () => {
    const m = await loadOwnAssessments(null, ["w-completa"])
    expect(m.size).toBe(0)
    expect(consultas).toEqual([])
  })

  it("categoria sem cadastro em `criteria` estoura em vez de sumir do texto", async () => {
    db.criteria = db.criteria.filter((c) => c.key !== "like_pacing_score")
    await expect(loadOwnAssessments(EU, ["w-completa"])).rejects.toThrow(/like_pacing_score/)
  })
})
