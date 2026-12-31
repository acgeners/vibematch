import "server-only"
import { loadCurrentLevels } from "@/server/queries/attribute-levels"
import { LEVEL_ATTRIBUTES, levelStep, levelsUsable, sealedLevelAttributes } from "@/lib/attributes/levels"
import { listLevelsFrom } from "@/lib/attributes/level-filters"
import { createAdminClient } from "@/lib/supabase/admin"
import { coverCandidates } from "@/lib/work-derived"
import { HIATUS_SELECT_COLUMNS, hiatusFieldsFromRow } from "@/lib/works/hiatus-display"
import type { HiatusFields } from "@/lib/works/hiatus-display"
import type { HiatusKind } from "@/lib/external/hiatus-kind"

/**
 * As obras da vitrine PÚBLICA — para quem não tem sessão.
 *
 * ⚠️ O eixo aqui é `platform_avg` + `total_votes`, nunca `expected_score`. A Nota Prevista é
 * relativa a um gosto: sem sessão ela não existe, e o que existia no lugar era a previsão do
 * DONO (ver `getScoresReader` e o fix do eixo público). Ordenar uma página pública por ela
 * publica a preferência de uma pessoa como se fosse a avaliação do acervo.
 *
 * `total_votes` entra no corte por um motivo prático: sem piso de votos, uma obra com 9,8 e
 * doze avaliações encabeça a lista e a vitrine passa a mostrar ruído estatístico como se
 * fosse consenso.
 */

export interface PublicShowcaseWork extends HiatusFields {
  id: string
  title: string
  coverUrls: string[]
  /** Média das plataformas externas (0–10) — fato da obra, igual para todo visitante. */
  platformAvg: number | null
  totalVotes: number
  publicationStatusId: number | null
  isAdult: boolean
  totalChapters: number | null
}

/** Piso de votos para entrar na vitrine: abaixo disso a média não é sinal, é acaso. */
const MIN_VOTES = 300

export interface SpotlightWork extends PublicShowcaseWork {
  /**
   * Os atributos em NÍVEIS (mig 233) da avaliação em vigor, na ordem do sistema, sem os sob lacre.
   * `position/total` só nos ordenados (barra de degraus); categoria só tem a palavra.
   */
  levels: Array<{ attribute: string; name: string; level: string; position: number | null; total: number | null }>
}

/**
 * A obra do hero público — a que demonstra o produto em vez de descrevê-lo.
 *
 * Modo dos níveis (alternativa B, 30/12/2026): só entra obra COM avaliação nova em vigor — a vitrine
 * ilustra a leitura dos atributos, e uma obra pendente (ou a v32) desmentiria a própria frase.
 * Escolha determinística (a melhor por `platform_avg` que satisfaz os requisitos), nunca aleatória.
 *
 * 🔴 Obra `mixed`: a vitrine mostra a versão NORMAL (visitante) — o Conteúdo Adulto do nível da normal,
 * nunca o da adulta. Obra adulta não entra.
 */
export async function getSpotlightWork(): Promise<SpotlightWork | null> {
  const supabase = createAdminClient()

  const { data, error } = await supabase
    .from("calculated_scores")
    .select(
      `platform_avg, total_votes,
       works!inner(id, title, is_archived, is_adult, edition_state, publication_status_id, total_chapters,
                   ${HIATUS_SELECT_COLUMNS},
                   work_covers(url, is_primary, position))`,
    )
    .not("platform_avg", "is", null)
    .gte("total_votes", MIN_VOTES)
    .eq("works.is_archived", false)
    .order("platform_avg", { ascending: false })
    .limit(60)

  if (error) return null

  const rows = (data ?? []) as unknown as Array<{
    platform_avg: number | null
    total_votes: number | null
    works: {
      id: string
      title: string
      is_adult?: boolean | null
      edition_state?: string | null
      publication_status_id: number | null
      total_chapters: number | null
      hiatus_kind?: HiatusKind | null
      hiatus_kind_confidence?: "high" | "low" | null
      publication_status_note?: string | null
      work_covers?: { url: string; is_primary: boolean; position: number }[] | null
    }
  }>

  const levels = await loadCurrentLevels(supabase, { workIds: rows.map((r) => r.works.id) })
  const sealed = sealedLevelAttributes()
  for (const row of rows) {
    if (row.works.is_adult) continue
    const coverUrls = coverCandidates(row.works.work_covers)
    if (coverUrls.length === 0) continue
    const wl = levels.get(row.works.id)
    if (!wl || !levelsUsable(wl, row.works.edition_state).ok) continue
    const list = listLevelsFrom(wl, wl.twoVersions ? "normal" : null, sealed)
    return {
      id: row.works.id,
      title: row.works.title,
      coverUrls,
      platformAvg: row.platform_avg,
      totalVotes: row.total_votes ?? 0,
      publicationStatusId: row.works.publication_status_id,
      isAdult: false,
      totalChapters: row.works.total_chapters,
      ...hiatusFieldsFromRow(row.works),
      levels: LEVEL_ATTRIBUTES.filter((a) => list[a.campo]).map((a) => {
        const step = levelStep(a.campo, list[a.campo].level)
        return { attribute: a.campo, name: a.nome, level: list[a.campo].level, position: step?.position ?? null, total: step?.total ?? null }
      }),
    }
  }
  return null
}

export async function getPublicShowcase(limit = 12): Promise<PublicShowcaseWork[]> {
  const supabase = createAdminClient()

  // `works!inner` (não `works_owner`): a view é a fonte do DONO e carrega as colunas pessoais
  // dele. Numa página pública isso não pode entrar nem por acidente.
  const { data, error } = await supabase
    .from("calculated_scores")
    .select(
      `platform_avg, total_votes,
       works!inner(id, title, is_archived, is_adult, publication_status_id, total_chapters,
                   ${HIATUS_SELECT_COLUMNS},
                   work_covers(url, is_primary, position))`,
    )
    .not("platform_avg", "is", null)
    .gte("total_votes", MIN_VOTES)
    .eq("works.is_archived", false)
    .order("platform_avg", { ascending: false })
    // Over-fetch: parte das melhores não tem capa, e capa faltando numa vitrine é um buraco.
    .limit(limit * 4)

  if (error) return []

  const rows = (data ?? []) as unknown as Array<{
    platform_avg: number | null
    total_votes: number | null
    works: {
      id: string
      title: string
      is_adult?: boolean | null
      publication_status_id: number | null
      total_chapters: number | null
      hiatus_kind?: HiatusKind | null
      hiatus_kind_confidence?: "high" | "low" | null
      publication_status_note?: string | null
      work_covers?: { url: string; is_primary: boolean; position: number }[] | null
    }
  }>

  const out: PublicShowcaseWork[] = []
  for (const row of rows) {
    const coverUrls = coverCandidates(row.works.work_covers)
    if (coverUrls.length === 0) continue
    // 18+ fica fora da vitrine pública por padrão: sem sessão não há preferência de ninguém
    // para consultar, e `hide_adult_content` cairia na do dono (mesmo padrão do eixo).
    if (row.works.is_adult) continue
    out.push({
      id: row.works.id,
      title: row.works.title,
      coverUrls,
      platformAvg: row.platform_avg,
      totalVotes: row.total_votes ?? 0,
      publicationStatusId: row.works.publication_status_id,
      isAdult: false,
      totalChapters: row.works.total_chapters,
      ...hiatusFieldsFromRow(row.works),
    })
    if (out.length >= limit) break
  }
  return out
}
