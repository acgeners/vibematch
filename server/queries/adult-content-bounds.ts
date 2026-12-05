import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"
import { computeAdultContentBounds } from "@/lib/ai-evaluation/adult-content-rules"
import type { AdultContentBounds } from "@/lib/ai-evaluation/adult-content-rules"
import { TAG_GROUP_ID_TO_NORMALIZED_SLUG } from "@/lib/constants/tag-groups-utils"

type TagRow = { tags: { name: string; tag_group_id: string | null; adult_score_tier: string | null } | null }
type GenreRow = { genres: { name: string } | null }

function toAdultScoreTier(v: string | null | undefined): "label" | "explicit" | null {
  return v === "label" || v === "explicit" ? v : null
}

/**
 * Piso e teto VIGENTES de `adult_content` de uma obra, das tags e gêneros de hoje.
 *
 * Dono único do carregamento no servidor: a correção de nota (que recusa valor fora do limite e
 * calcula a nota que volta ao retirar) e o ajuste por obra da fila de deriva leem daqui.
 * ⚠️ Como a página da obra, não inclui a classificação das fontes externas (ela vive nas fontes e
 * só a avaliação a busca); por isso a página, a correção e a fila concordam entre si.
 *
 * 🔴 Lança no erro do PostgREST: tratar falha de leitura como "sem tags" daria limite nenhum, e a
 * correção aceitaria um valor que o limite proíbe.
 */
export async function loadAdultContentBounds(
  supabase: SupabaseClient,
  workId: string,
): Promise<AdultContentBounds> {
  const [tagRes, genreRes] = await Promise.all([
    supabase.from("work_tags").select("tags(name, tag_group_id, adult_score_tier)").eq("work_id", workId),
    supabase.from("work_genres").select("genres(name)").eq("work_id", workId),
  ])
  if (tagRes.error) throw new Error(`limite de Conteúdo Adulto: falha ao ler as tags (${tagRes.error.message})`)
  if (genreRes.error) throw new Error(`limite de Conteúdo Adulto: falha ao ler os gêneros (${genreRes.error.message})`)

  const tags = ((tagRes.data ?? []) as unknown as TagRow[])
    .map((r) => r.tags)
    .filter((t): t is NonNullable<TagRow["tags"]> => !!t)
    .map((t) => ({
      name: t.name,
      group: t.tag_group_id ? (TAG_GROUP_ID_TO_NORMALIZED_SLUG[t.tag_group_id] ?? null) : null,
      scoreTier: toAdultScoreTier(t.adult_score_tier),
    }))
  const genres = ((genreRes.data ?? []) as unknown as GenreRow[])
    .map((r) => r.genres?.name)
    .filter((n): n is string => Boolean(n))

  return computeAdultContentBounds({ tags, genres })
}
