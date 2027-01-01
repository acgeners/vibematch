import { createAdminClient } from "@/lib/supabase/admin"
import { selectByIdsInChunks } from "@/lib/supabase/paginate"
import { resolveInterestPromptVersion } from "@/lib/ai-evaluation/compiled-preferences"
import { getPersonalStateReader, getPersonalStateReaderFor } from "@/server/queries/user-work-state"
import { getInterestReader, getInterestReaderFor } from "@/server/queries/user-interest"

/**
 * Filtro de Interesse na obra (manual + previsão da IA) aplicado como PÓS-FETCH
 * uniforme, pra as filas de /curation/works cujas queries não filtram por isso de
 * forma consistente (atributos, Veredito IA, Untracked, Tags & Reviews). A aba
 * "Interesse" já filtra internamente (`getSynopsisQueueWorks`) e não usa isto.
 *
 * - Manual: casa por VALOR de `synopsis_quality` (♥…♥♥♥♥) + a sentinela de UI
 *   "none" (Não avaliada = NULL). O antigo "unknown" (proveniência legada) morreu
 *   com a migration 179 e hoje é ignorado se aparecer.
 * - Previsão: casa pelo `predicted_quality` da previsão ATIVA (versão de prompt
 *   atual, senão a de maior versão) em `synopsis_quality_predictions`.
 *
 * NO-OP barato: sem filtros ativos devolve o conjunto original sem tocar no
 * banco. Só busca as colunas necessárias (e só dos ids passados) quando há filtro.
 */
export async function filterWorkIdsByInterest(
  ids: string[],
  manualQualities: string[],
  predictedQualities: string[],
  /** Conta JÁ RESOLVIDA por quem chama de dentro de `unstable_cache`. Sem ela, a sessão. */
  userId?: string,
): Promise<Set<string>> {
  const manualActive = manualQualities.length > 0
  const predActive = predictedQualities.length > 0
  if ((!manualActive && !predActive) || ids.length === 0) return new Set(ids)

  const sb = createAdminClient()
  let keep = new Set(ids)

  if (manualActive) {
    // "unknown" é tolerado e IGNORADO: o conceito acabou na migration 179, mas o token
    // pode ter sobrado em filtro salvo. Ignorar devolve o resultado sem ele, em vez de
    // um filtro que não casa nada.
    const realHearts = new Set(manualQualities.filter((q) => q !== "none" && q !== "unknown"))
    const wantNone = manualQualities.includes("none")

    // O ♥ é PESSOAL (Fatia 2a) e vem do espelho de QUEM OLHA — antes havia um `select` em
    // `works` aqui, e ele só existia pra servir de fallback ao dono. Com o dono lendo o espelho
    // (Fase D) esse select virou uma ida ao banco que não dizia mais nada: o estado já está no
    // reader, memoizado por request.
    const personal = await (userId ? getPersonalStateReaderFor(userId) : getPersonalStateReader())
    const passing = new Set<string>()
    for (const id of ids) {
      const state = personal.get(id)
      const q = state.synopsisQuality
      if (q != null && realHearts.has(q)) passing.add(id)
      else if (wantNone && q == null) passing.add(id)
    }
    keep = new Set([...keep].filter((id) => passing.has(id)))
  }

  if (predActive && keep.size > 0) {
    const predByWork = await getActivePredictedQuality([...keep], sb, userId)
    const wanted = new Set(predictedQualities)
    keep = new Set([...keep].filter((id) => {
      const q = predByWork.get(id)
      return q != null && wanted.has(q)
    }))
  }

  return keep
}

/**
 * Map obra → `predicted_quality` da previsão ATIVA (só dos ids passados). Pode
 * haver várias previsões por obra (uma por versão de prompt); escolhe a da versão
 * atual, senão a de maior versão — mesmo critério de `getSynopsisQueueWorks`.
 */
async function getActivePredictedQuality(
  ids: string[],
  sb: ReturnType<typeof createAdminClient>,
  userId?: string,
): Promise<Map<string, string | null>> {
  // A previsão é DE ALGUÉM (deriva do taste_profile). Sem o escopo, filtrar por "previsão
  // da IA" nesta página filtrava pelo gosto do dono.
  const interest = await (userId ? getInterestReaderFor(userId) : getInterestReader())
  const { data, error } = await selectByIdsInChunks<{
    work_id: string
    predicted_quality: string | null
    prompt_version: string | null
  }>(ids, (chunk) =>
    interest.scope(
      sb
        .from("synopsis_quality_predictions")
        .select("work_id, predicted_quality, prompt_version")
        .in("work_id", chunk),
    ),
  )
  if (error) throw new Error(`Falha lendo previsões de Interesse: ${error.message}`)

  const activeVersion = resolveInterestPromptVersion()
  const verNum = (v: string | null) => {
    const m = (v ?? "").match(/(\d+)/)
    return m ? parseInt(m[1], 10) : -1
  }
  const byWork = new Map<string, Array<{ predicted_quality: string | null; prompt_version: string | null }>>()
  for (const r of data) {
    const list = byWork.get(r.work_id)
    if (list) list.push(r)
    else byWork.set(r.work_id, [r])
  }
  const map = new Map<string, string | null>()
  for (const [workId, rows] of byWork) {
    const current = rows.find((r) => (r.prompt_version ?? null) === activeVersion)
    const chosen = current ?? rows.slice().sort((a, b) => verNum(b.prompt_version) - verNum(a.prompt_version))[0]
    map.set(workId, chosen?.predicted_quality ?? null)
  }
  return map
}
