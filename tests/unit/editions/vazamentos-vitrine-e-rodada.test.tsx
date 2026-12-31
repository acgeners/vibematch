import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import { NIVEIS_ATRIBUTOS } from "@/lib/ai-evaluation/niveis/atributos"

/**
 * Dois vazamentos da versão R18 na versão NORMAL de obras `mixed` (fase 2), pelos caminhos que não
 * passavam pelo resolvedor de edição:
 *   1. a vitrine da home pública (`getSpotlightWork`) montava a nota por critério de `category_scores`
 *      — a nota MISTURADA (≥ 9 em 82 das 140) — e só pulava `is_adult`, que é falso em obra mixed;
 *   2. a rodada de recomendação (`getRecommendationRun`) recarregava as obras sem as flags de edição:
 *      tags da R18 (e adultas de edição desconhecida) e texto do ranker citando sexo explícito iam
 *      para os cards.
 * O banco é falso; a régua (`adultContentFor`, `tagsForEdition`, `mentionsExplicitSexualContent`) é a real.
 */
vi.mock("server-only", () => ({}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

/** Query builder falso: todo método encadeia; `await` e `maybeSingle` devolvem o dado da tabela. */
function fakeClient(porTabela: Record<string, unknown>) {
  return {
    from(t: string) {
      const data = porTabela[t] ?? []
      const chain: Record<string | symbol, unknown> = new Proxy(
        {},
        {
          get(_alvo, p) {
            if (p === "then") return (ok: (v: unknown) => void) => ok({ data, error: null })
            if (p === "maybeSingle") return async () => ({ data, error: null })
            return () => chain
          },
        },
      )
      return chain
    },
  }
}

/** Desde 2026-10-12 a versão padrão segue a SESSÃO e ocultar 18+ (anônimo ⇒ normal; logado ⇒ R18 salvo oculto). */
const settings = { hideAdult: false, session: "u1" as string | null }
let banco: Record<string, unknown> = {}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeClient(banco) }))
vi.mock("@/server/queries/current-user", () => ({
  getSessionUserId: async () => settings.session,
  getCurrentUserId: async () => "u1",
  getHideAdultContent: async () => settings.hideAdult,
}))
vi.mock("@/lib/calculations/attribute-bias", async (orig) => ({ ...(await orig<object>()), getBiasMap: async () => ({}) }))

const CRITERIOS = ["romance", "couple_dynamics", "fantasy", "setting_era", "action_adventure", "adult_content", "protagonist", "humor", "drama", "tragedy", "angst"]
const notas = (adulto: number) => CRITERIOS.map((s) => ({ criterion_slug: s, score: s === "adult_content" ? adulto : 6 }))
const linhaVitrine = (id: string, avg: number, adulto: number, edition_state: string | null) => ({
  platform_avg: avg,
  total_votes: 5000,
  works: {
    id, title: id, is_adult: false, edition_state, publication_status_id: 1, total_chapters: 50,
    work_covers: [{ url: `https://x/${id}.jpg`, is_primary: true, position: 0 }],
    category_scores: notas(adulto),
  },
})

// ── vitrine: modo dos níveis (mig 233) ──────────────────────────────────────────────────────
const linhaNivel = (work_id: string, attribute: string, level: string, edition: "obra" | "normal" = "obra") => {
  const a = NIVEIS_ATRIBUTOS.find((x) => x.campo === attribute)!
  return { work_id, attribute, edition, level, level_index: a.niveis.indexOf(level), ordered: a.tipo === "ordenado", low_confidence: false, origin: "ia" }
}
const avaliacaoNiveis = (work_id: string, opts: { adulta: string; normal?: string }) => ({
  evaluation: { id: `e-${work_id}`, work_id, evaluated_at: "2026-12-30T00:00:00Z", evidence_as_of: "2026-12-27T00:00:00Z", evidence_source: "x", evidence_flags: [], prompt_version: "niveis-b1", config_id: "B", two_versions: opts.normal != null, summary: null },
  rows: [
    ...NIVEIS_ATRIBUTOS.map((a) => linhaNivel(work_id, a.campo, a.campo === "conteudo_adulto" ? opts.adulta : a.niveis[0])),
    ...(opts.normal ? [linhaNivel(work_id, "conteudo_adulto", opts.normal, "normal")] : []),
  ],
})

describe("vitrine pública — só obra COM avaliação de níveis; a mixed mostra o nível da versão NORMAL", () => {
  beforeEach(() => { vi.resetModules(); settings.hideAdult = false; settings.session = null })
  const comNiveis = (...as: Array<ReturnType<typeof avaliacaoNiveis>>) => ({
    attribute_level_evaluations: as.map((x) => x.evaluation),
    current_attribute_levels: as.flatMap((x) => x.rows),
  })

  it("mixed no topo: aparece com o Conteúdo Adulto da versão NORMAL — nunca o da adulta", async () => {
    banco = {
      calculated_scores: [linhaVitrine("mixed", 8.9, 9.5, "mixed"), linhaVitrine("single", 8.5, 2, null)],
      ...comNiveis(avaliacaoNiveis("mixed", { adulta: "O foco", normal: "Preliminares ou ato fora de cena" })),
    }
    const { getSpotlightWork } = await import("@/server/queries/public-showcase")
    const w = await getSpotlightWork()
    expect(w?.id).toBe("mixed")
    expect(w?.levels.find((l) => l.attribute === "conteudo_adulto")?.level).toBe("Preliminares ou ato fora de cena")
  })

  it("obra PENDENTE (sem avaliação de níveis) não entra — nem com as notas da v32 completas", async () => {
    banco = {
      calculated_scores: [linhaVitrine("pendente", 8.9, 2, null), linhaVitrine("single", 8.5, 2, null)],
      ...comNiveis(avaliacaoNiveis("single", { adulta: "Nada" })),
    }
    const { getSpotlightWork } = await import("@/server/queries/public-showcase")
    expect((await getSpotlightWork())?.id).toBe("single")
  })

  it("avaliação feita como obra de UMA versão numa obra que hoje é mixed: fica de fora (estrutura mudou)", async () => {
    banco = {
      calculated_scores: [linhaVitrine("mudou", 8.9, 2, "mixed"), linhaVitrine("single", 8.5, 2, null)],
      ...comNiveis(avaliacaoNiveis("mudou", { adulta: "Nada" }), avaliacaoNiveis("single", { adulta: "Nada" })),
    }
    const { getSpotlightWork } = await import("@/server/queries/public-showcase")
    expect((await getSpotlightWork())?.id).toBe("single")
  })

  it("os atributos sob lacre não chegam à vitrine", async () => {
    banco = { calculated_scores: [linhaVitrine("single", 8.5, 2, null)], ...comNiveis(avaliacaoNiveis("single", { adulta: "Nada" })) }
    const { getSpotlightWork } = await import("@/server/queries/public-showcase")
    const attrs = (await getSpotlightWork())?.levels.map((l) => l.attribute) ?? []
    expect(attrs).not.toContain("tragedia")
    expect(attrs).not.toContain("protagonista_marcante")
    expect(attrs.length).toBe(13)
  })
})

describe("rodada de recomendação — cards da versão normal", () => {
  beforeEach(() => { vi.resetModules(); settings.hideAdult = true; settings.session = "u1" })

  const tag = (id: string, name: string) => ({ tag_id: id, tags: { name, tag_group_id: null } })
  const obra = (id: string, edition_state: string | null) => ({
    id, title: id, is_adult: false, edition_state, canonical_synopsis: "s", review_summary: null,
    user_work_state: [], category_scores: notas(9), calculated_scores: null, work_synopses: [], work_covers: [],
    work_tags: [tag("t-r19", "R19"), tag("t-adult", "Adult"), tag("t-cunni", "Cunnilingus"), tag("t-disp", "R19 disponível"), tag("t-rom", "Romance")],
  })
  const FLAGS = [
    { id: "t-r19", adult_indicator: true, adult_indicator_strong: true, adult_score_tier: "label", marks_r19_edition: false },
    { id: "t-adult", adult_indicator: true, adult_indicator_strong: false, adult_score_tier: "label", marks_r19_edition: false },
    { id: "t-cunni", adult_indicator: true, adult_indicator_strong: true, adult_score_tier: "explicit", marks_r19_edition: false },
    { id: "t-disp", adult_indicator: false, adult_indicator_strong: false, adult_score_tier: null, marks_r19_edition: true },
    { id: "t-rom", adult_indicator: false, adult_indicator_strong: false, adult_score_tier: null, marks_r19_edition: false },
  ]
  const run = {
    id: "r1", slug: "r1", mode: "free", user_id: "u1", created_at: "2026-10-01",
    results: [
      { work_id: "mixed", alignment_score: 90, justification: "Combina romance com conteúdo sexual explícito recorrente.", top_match_factors: ["Romance amado", "smut frequente"], risks: ["cenas de sexo explícitas"] },
      { work_id: "single", alignment_score: 80, justification: "Obra com conteúdo sexual explícito.", top_match_factors: [], risks: [] },
    ],
  }
  const montar = (extras: string[] = []) => {
    banco = {
      recommendation_runs: run, works: [obra("mixed", "mixed"), obra("single", "single")], tags: FLAGS,
      work_edition_state: extras.map((work_id) => ({ work_id })),
    }
  }

  it("quem oculta 18+ abre a NORMAL: a mixed perde as tags da R18 e as de edição desconhecida; ficam 'R19 disponível' e as sem sinal", async () => {
    montar()
    const { getRecommendationRun } = await import("@/server/queries/recommendations")
    const r = await getRecommendationRun("r1")
    const mixed = r!.ranked.find((x) => x.work_id === "mixed")!
    expect(mixed.work!.tags.map((t) => t.name).sort()).toEqual(["R19 disponível", "Romance"])
    expect(mixed.justificationHiddenForEdition).toBe(true)
    expect(mixed.justification).toBe("")
    expect(mixed.top_match_factors).toEqual(["Romance amado"])
    expect(mixed.risks).toEqual([])
  })

  it("obra NÃO-mixed não muda (tags e textos intactos)", async () => {
    montar()
    const { getRecommendationRun } = await import("@/server/queries/recommendations")
    const single = (await getRecommendationRun("r1"))!.ranked.find((x) => x.work_id === "single")!
    expect(single.work!.tags).toHaveLength(5)
    expect(single.justificationHiddenForEdition).toBe(false)
    expect(single.justification).toMatch(/explícito/)
  })

  it("quem vê 18+ abre a R18 por padrão: a mixed inteira (a versão R18 é inclusiva)", async () => {
    settings.hideAdult = false
    montar()
    const { getRecommendationRun } = await import("@/server/queries/recommendations")
    const mixed = (await getRecommendationRun("r1"))!.ranked.find((x) => x.work_id === "mixed")!
    expect(mixed.work!.tags).toHaveLength(5)
    expect(mixed.justificationHiddenForEdition).toBe(false)
  })

  it("R18 só nos extras NÃO muda a padrão (2026-11-15): quem vê 18+ abre a R18 inteira", async () => {
    settings.hideAdult = false
    montar(["mixed"])
    const { getRecommendationRun } = await import("@/server/queries/recommendations")
    const mixed = (await getRecommendationRun("r1"))!.ranked.find((x) => x.work_id === "mixed")!
    expect(mixed.work!.tags.map((t) => t.name)).toContain("Cunnilingus")
    expect(mixed.justificationHiddenForEdition).toBe(false)
  })
})

describe("card da rodada — diz que a justificativa saiu, em vez de mostrá-la", () => {
  afterEach(cleanup)
  const ranked = (hidden: boolean) => ({
    work_id: "m", alignment_score: 90, justification: hidden ? "" : "Texto do ranker.", top_match_factors: [], risks: [],
    justificationHiddenForEdition: hidden, coverUrls: [],
    work: { id: "m", title: "Obra", isAdult: false, tags: [{ name: "Romance", group: null }] } as never,
  })
  it("com a justificativa oculta, o card mostra o aviso da edição", async () => {
    const { RankedWorkFeaturedCard, JUSTIFICATIVA_DA_R18 } = await import("@/components/titles/recommendations/ranked-work-featured-card")
    render(<RankedWorkFeaturedCard rank={2} ranked={ranked(true)} />)
    expect(screen.getByText(JUSTIFICATIVA_DA_R18)).toBeTruthy()
  })
  it("sem ocultação, o card mostra a justificativa", async () => {
    const { RankedWorkFeaturedCard } = await import("@/components/titles/recommendations/ranked-work-featured-card")
    render(<RankedWorkFeaturedCard rank={2} ranked={ranked(false)} />)
    expect(screen.getByText("Texto do ranker.")).toBeTruthy()
  })
})
