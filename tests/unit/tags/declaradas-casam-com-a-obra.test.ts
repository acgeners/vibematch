import { describe, it, expect, vi, beforeEach } from "vitest"

// As tags declaradas (Preferências) só entram na Nota Prevista se casarem com as tags da obra:
// `weightedTagOverlap` casa grupo::nome. Até 20/12/2026 a declarada levava o tag_group_id cru (UUID)
// e a obra o slug do grupo, então nenhuma declarada casava — e, na mescla, ela ainda apagava a
// versão aprendida da mesma tag. O teste passa pelos DOIS lados reais: `getDeclaredTagPreferences`
// e `buildWork`, e pela mescla do recálculo.

type TagFake = { id: string; slug: string; name: string; tag_group_id: string | null; tag_subgroup_id: string | null }
type PrefFake = { id: string; tag_id: string | null; tag_subgroup_id: string | null; tag_group_id: string | null; stance: "love" | "avoid"; weight: number }
const H = vi.hoisted(() => ({ tags: [] as TagFake[], prefs: [] as PrefFake[] }))
vi.mock("@/server/queries/current-user", () => ({ getCurrentUserId: vi.fn(async () => "u1") }))
vi.mock("@/server/queries/tags", () => ({ getAllTags: vi.fn(async () => H.tags), getAllTagsUncached: vi.fn(async () => H.tags) }))
vi.mock("@/lib/supabase/admin", () => {
  const b: Record<string, (...a: unknown[]) => unknown> = {}
  for (const m of ["from", "select"]) b[m] = () => b
  b.eq = () => Promise.resolve({ data: H.prefs, error: null })
  return { createAdminClient: () => b }
})

import { TAG_GROUP_IDS } from "@/lib/constants/tag-groups"
import { tagGroupKeyFromId } from "@/lib/constants/tag-groups-utils"
import { getDeclaredTagPreferences } from "@/server/queries/tag-preferences"
import { buildWork, type RawWork } from "@/server/actions/calculations"
import { mergeDeclaredTagPreferences } from "@/lib/ai-recommendation/taste-profile-heuristic"
import { weightedTagOverlap } from "@/lib/ai-recommendation/personal-fit"
import type { TasteProfilePayload } from "@/lib/ai-recommendation/types"

const [[, G1], [, G2]] = Object.entries(TAG_GROUP_IDS)
const tag = (id: string, name: string, group: string | null, sub: string | null = null): TagFake =>
  ({ id, slug: name.toLowerCase().replace(/\s+/g, "-"), name, tag_group_id: group, tag_subgroup_id: sub })
const pref = (alvo: Partial<PrefFake>, stance: "love" | "avoid", weight = 1): PrefFake =>
  ({ id: `p-${Math.random()}`, tag_id: null, tag_subgroup_id: null, tag_group_id: null, stance, weight, ...alvo })

function obraCom(...tags: Array<{ name: string; group: string | null }>): RawWork {
  return {
    id: "w1", publication_status_id: 1, total_chapters: 50, is_archived: false, year: 2020, year_end: null,
    original_title: "", category_scores: [], platform_ratings: [],
    work_tags: tags.map((t) => ({ tags: { name: t.name, slug: t.name.toLowerCase(), tag_group_id: t.group } })),
  } as unknown as RawWork
}
const construir = (raw: RawWork) => buildWork(raw, {} as Parameters<typeof buildWork>[1])
const perfilVazio: TasteProfilePayload = {
  loved_tags: [], avoided_tags: [], loved_themes: [], avoided_themes: [], criterion_preferences: {}, narrative_patterns: [], summary: "",
}

beforeEach(() => {
  H.tags = [tag("t-ama", "Strong Female Lead", G1)]
  H.prefs = [pref({ tag_id: "t-ama" }, "love")]
})

describe("tags declaradas casam com as tags da obra na Nota Prevista", () => {
  it("a declarada sai com o grupo na mesma forma que a tag da obra (e não o UUID)", async () => {
    const [d] = await getDeclaredTagPreferences(undefined, { headless: true })
    const obra = construir(obraCom({ name: "Strong Female Lead", group: G1 }))
    expect(d.group).toBe(obra.tags[0].group)
    expect(d.group).toBe(tagGroupKeyFromId(G1))
    expect(d.group).not.toBe(G1)
  })

  it("no perfil efetivo do recálculo, a declarada conta na sobreposição da obra", async () => {
    const declaradas = await getDeclaredTagPreferences(undefined, { headless: true })
    const obra = construir(obraCom({ name: "Strong Female Lead", group: G1 }))
    const efetivo = mergeDeclaredTagPreferences(perfilVazio, declaradas, new Map())
    expect(efetivo.loved_tags.map((t) => t.name)).toEqual(["Strong Female Lead"])
    expect(weightedTagOverlap(obra.tags, efetivo.loved_tags)).toBeGreaterThan(0)
  })

  it("combinada com a preferência aprendida da mesma tag, a mescla continua casando com a obra", async () => {
    const declaradas = await getDeclaredTagPreferences(undefined, { headless: true })
    const obra = construir(obraCom({ name: "Strong Female Lead", group: G1 }))
    const aprendido: TasteProfilePayload = { ...perfilVazio, loved_tags: [{ name: "Strong Female Lead", group: obra.tags[0].group, strength: 0.9 }] }
    const antes = weightedTagOverlap(obra.tags, aprendido.loved_tags) ?? 0
    const mesclado = mergeDeclaredTagPreferences(aprendido, declaradas, new Map([["strong female lead", 20]]))
    expect(antes).toBeGreaterThan(0)
    expect(mesclado.loved_tags).toHaveLength(1)
    expect(weightedTagOverlap(obra.tags, mesclado.loved_tags)).toBeGreaterThan(0)
  })

  it("precedência tag > subgrupo > grupo: a stance resolvida não muda, e TODA tag expandida leva o grupo da própria tag", async () => {
    H.tags = [tag("t1", "Tag Um", G1, "s1"), tag("t2", "Tag Dois", G1, "s1"), tag("t3", "Tag Tres", G1, null), tag("t4", "Tag Quatro", G2, "s2")]
    H.prefs = [
      pref({ tag_group_id: G1 }, "love"),     // grupo: t1, t2, t3
      pref({ tag_subgroup_id: "s1" }, "avoid"), // subgrupo: t1, t2
      pref({ tag_id: "t2" }, "love", 2),        // tag: t2
      pref({ tag_subgroup_id: "s2" }, "avoid"), // subgrupo de outro grupo: t4
    ]
    const porSlug = Object.fromEntries((await getDeclaredTagPreferences(undefined, { headless: true })).map((d) => [d.slug, d]))
    expect(porSlug["tag-um"]).toMatchObject({ stance: "avoid", source: "subgroup", group: tagGroupKeyFromId(G1) })
    expect(porSlug["tag-dois"]).toMatchObject({ stance: "love", source: "tag", weight: 2, group: tagGroupKeyFromId(G1) })
    expect(porSlug["tag-tres"]).toMatchObject({ stance: "love", source: "group", group: tagGroupKeyFromId(G1) })
    expect(porSlug["tag-quatro"]).toMatchObject({ stance: "avoid", source: "subgroup", group: tagGroupKeyFromId(G2) })
    const obra = construir(obraCom({ name: "Tag Dois", group: G1 }, { name: "Tag Quatro", group: G2 }))
    const efetivo = mergeDeclaredTagPreferences(perfilVazio, Object.values(porSlug), new Map())
    expect(weightedTagOverlap(obra.tags, efetivo.loved_tags)).toBeGreaterThan(0)
    expect(weightedTagOverlap(obra.tags, efetivo.avoided_tags)).toBeGreaterThan(0)
  })

  it("tags homônimas em grupos diferentes: a declarada casa só com a do próprio grupo", async () => {
    H.tags = [tag("h1", "Revenge", G1), tag("h2", "Revenge", G2)]
    H.prefs = [pref({ tag_id: "h1" }, "love")]
    const declaradas = await getDeclaredTagPreferences(undefined, { headless: true })
    expect(declaradas).toHaveLength(1)
    expect(declaradas[0].group).toBe(tagGroupKeyFromId(G1))
    const efetivo = mergeDeclaredTagPreferences(perfilVazio, declaradas, new Map())
    expect(weightedTagOverlap(construir(obraCom({ name: "Revenge", group: G1 })).tags, efetivo.loved_tags)).toBeGreaterThan(0)
    expect(weightedTagOverlap(construir(obraCom({ name: "Revenge", group: G2 })).tags, efetivo.loved_tags)).toBe(0)
  })

  it("grupo desconhecido cai em null dos dois lados (e continua casando pelo nome com grupo vazio)", async () => {
    expect(tagGroupKeyFromId(null)).toBeNull()
    expect(tagGroupKeyFromId("id-que-nao-existe")).toBeNull()
    H.tags = [tag("x1", "Tag Orfa", "id-que-nao-existe")]
    H.prefs = [pref({ tag_id: "x1" }, "love")]
    const declaradas = await getDeclaredTagPreferences(undefined, { headless: true })
    expect(declaradas[0].group).toBeNull()
    const obra = construir(obraCom({ name: "Tag Orfa", group: "id-que-nao-existe" }))
    expect(obra.tags[0].group).toBeNull()
    expect(weightedTagOverlap(obra.tags, mergeDeclaredTagPreferences(perfilVazio, declaradas, new Map()).loved_tags)).toBeGreaterThan(0)
  })
})
