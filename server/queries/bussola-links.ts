import "server-only"

import { loadCurrentLevels } from "@/server/queries/attribute-levels"
import { LEVEL_ATTRIBUTES, isLevelSealed, levelsUsable, sealedLevelAttributes } from "@/lib/attributes/levels"
import { levelDegree, listLevelsFrom } from "@/lib/attributes/level-filters"
import { unstable_cache } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/paginate"
import { isMixedEditionState } from "@/lib/editions/mixed-edition"
import {
  PROFILE_LIST_MAX,
  SIMILAR_LIMIT,
  profileNeighbors,
  type AttributeVectorRow,
  type BussolaLinkedWork,
  type BussolaLinks,
} from "@/lib/ranking/bussola-links"
import { getGroupMembership } from "@/server/queries/lists"
import { getHideAdultContent, getSessionUserId } from "@/server/queries/current-user"

/** O que `find_similar_works` devolve e esta leitura usa (o resto do RETURNS TABLE fica de fora). */
interface SimilarRow {
  id: string
  title: string
  similarity: number
}

interface WorkMetaRow {
  id: string
  title: string
  is_adult: boolean | null
  edition_state: string | null
}

interface CatalogIndex {
  /** Obras ativas do catálogo (título e selo), para dar nome às ligações. */
  works: BussolaLinkedWork[]
  /** Os níveis ordenados (em degraus), só das obras com a avaliação em vigor. */
  vectors: AttributeVectorRow[]
}

const toLinked = (r: WorkMetaRow): BussolaLinkedWork => ({
  id: r.id,
  title: r.title,
  isAdult: r.is_adult === true,
  isMixed: isMixedEditionState(r.edition_state),
})

/**
 * Índice do catálogo para as ligações: títulos e o vetor dos níveis ordenados de cada obra ativa. É
 * catálogo (sem dado pessoal), então cabe em cache compartilhado; 1h de validade porque as notas
 * mudam por reavaliação, que é rara, e um "mesmo perfil" de uma hora atrás não engana ninguém.
 *
 * ⚠️ PAGINA as duas leituras: `category_scores` tem ~10k linhas e `works` passou de 1000. Sem
 * isso o perfil seria calculado sobre um recorte, sem erro nem aviso.
 */
const getCatalogIndex = unstable_cache(
  async (): Promise<CatalogIndex> => {
    const supabase = createAdminClient()
    // Modo dos níveis (mig 233): o "perfil" é o vetor dos atributos ORDENADOS em degraus (sem os sob lacre),
    // da avaliação em vigor. Obra pendente fica fora do "mesmo perfil" (nunca o vetor da v32 no lugar).
    // Obra mixed: o Conteúdo Adulto da versão NORMAL (o índice é compartilhado entre quem vê e quem esconde 18+).
    const [workRows, levels] = await Promise.all([
      fetchAllRows<WorkMetaRow>(
        () => supabase.from("works").select("id, title, is_adult, edition_state").eq("is_archived", false),
        { orderBy: ["id"], label: "bussola: obras" },
      ),
      loadCurrentLevels(supabase),
    ])

    const works = workRows.map(toLinked)
    // Dimensões FIXAS (todo vetor do mesmo tamanho, na mesma ordem): os ordenados visíveis.
    const campos = LEVEL_ATTRIBUTES.filter((a) => a.tipo === "ordenado" && !isLevelSealed(a.campo)).map((a) => a.campo)
    const vectors: AttributeVectorRow[] = []
    for (const [i, w] of works.entries()) {
      const wl = levels.get(w.id)
      if (!wl || !levelsUsable(wl, workRows[i].edition_state).ok) continue
      const lista = listLevelsFrom(wl, wl.twoVersions ? "normal" : null)
      const v = campos.map((c) => levelDegree(lista[c], c))
      if (v.some((x) => x == null)) continue
      vectors.push({ ...w, vector: v as number[] })
    }
    return { works, vectors }
  },
  // O lacre muda as dimensões do vetor (atributo sob lacre fica fora): a chave acompanha, para o fim do
  // lacre não misturar vetores de tamanhos diferentes no cache.
  [`bussola-catalog-index-v2-niveis-${[...sealedLevelAttributes()].sort().join(",") || "sem-lacre"}`],
  { revalidate: 3600 },
)

/**
 * As ligações de uma obra para o painel da Bússola. As de catálogo (parecidas, mesmo perfil) são
 * iguais para todo mundo; as de grupo são de QUEM OLHA, e sem sessão não existem (`null`). Quem
 * esconde 18+ não vê obra 18+ em nenhuma das listas — o mapa já a tirava, e o painel listaria o
 * que a pessoa pediu para não ver.
 */
export async function getBussolaLinksFor(workId: string): Promise<BussolaLinks> {
  const supabase = createAdminClient()
  const [index, hideAdult, viewerId, similarRes] = await Promise.all([
    getCatalogIndex(),
    getHideAdultContent(),
    getSessionUserId(),
    supabase.rpc("find_similar_works", { target_work_id: workId, match_limit: SIMILAR_LIMIT }),
  ])

  const meta = new Map(index.works.map((w) => [w.id, w]))
  const visible = (w: { isAdult: boolean }) => !(hideAdult && w.isAdult)

  if (similarRes.error) console.warn("[bussola] find_similar_works falhou:", similarRes.error.message)
  const similarRows = ((similarRes.data as SimilarRow[] | null) ?? [])
  const similar = similarRows
    .map((r) => {
      const m = meta.get(r.id)
      return {
        id: r.id,
        title: m?.title ?? r.title,
        isAdult: m?.isAdult ?? false,
        isMixed: m?.isMixed ?? false,
        similarity: Number(r.similarity),
      }
    })
    .filter(visible)

  const allProfile = profileNeighbors(index.vectors, workId)
  const profileVisible = allProfile?.filter(visible) ?? null

  let groups: BussolaLinks["groups"] = null
  if (viewerId) {
    const membership = await getGroupMembership()
    const mine = new Set((membership.byWork[workId] ?? []).map((g) => g.id))
    const shared = new Map<string, string[]>()
    if (mine.size > 0) {
      for (const [otherId, refs] of Object.entries(membership.byWork)) {
        if (otherId === workId) continue
        const names = refs.filter((g) => mine.has(g.id)).map((g) => g.name)
        if (names.length) shared.set(otherId, names)
      }
    }
    const missing = [...shared.keys()].filter((id) => !meta.has(id))
    if (missing.length > 0) {
      // Obra entrou no catálogo depois do índice em cache: busca só ela (no máximo um punhado).
      const { data, error } = await supabase
        .from("works")
        .select("id, title, is_adult, edition_state")
        .eq("is_archived", false)
        .in("id", missing)
      if (error) console.warn("[bussola] obras de grupo fora do índice:", error.message)
      for (const r of (data as WorkMetaRow[] | null) ?? []) meta.set(r.id, toLinked(r))
    }
    groups = [...shared.entries()]
      .map(([id, names]) => {
        const m = meta.get(id)
        return m ? { ...m, groups: names } : null
      })
      .filter((r): r is NonNullable<typeof r> => r != null)
      .filter(visible)
  }

  return {
    similar,
    profile: profileVisible ? profileVisible.slice(0, PROFILE_LIST_MAX) : null,
    profileTotal: profileVisible?.length ?? 0,
    groups,
  }
}
