import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { buildTagMenu, inferTagsFromText, buildReviewContext } from "@/lib/tags/infer-from-text"
import { resolveOrCreateTags } from "@/lib/tags/ingest"
import { recomputeAdultAuto } from "@/lib/tags/adult-classify"

type SupabaseAdmin = ReturnType<typeof createAdminClient>

const MIN_SYNOPSIS_CHARS = 80
// Conservador na criação: grava só o que o modelo afirmou com confiança "alta"
// (0.9). Reduz ruído e custo de revisão; a passada rica (Sonnet verify / reviews
// como contexto) fica pro backfill manual via scripts/infer-tags.ts.
const MIN_CONFIDENCE = 0.9

/**
 * O que a inferência de uma obra fez. As três saídas são fatos diferentes, e quem mostra o
 * resultado na tela precisa distingui-las.
 *
 * 🔴 Até 01/12/2026 a função devolvia só um número, e falha virava 0. A tela dizia
 * "0 tag(s) inferida(s)" para uma chamada que a guarda de chamada paga tinha recusado, e as
 * obras ficaram sem inferência sem nada acusar.
 */
export type TagInferenceOutcome =
  /** O modelo foi chamado. `added` pode ser 0: leu e não achou tag nova. */
  | { status: "inferred"; added: number }
  /** Sem sinopse utilizável: nada foi chamado e nada foi gasto. Não é falha. */
  | { status: "skipped"; reason: "no_usable_synopsis" }
  /** Não rodou, ou rodou e não gravou: guarda de chamada paga, provider, banco. */
  | { status: "failed"; error: string }

/**
 * Infere tags da SINOPSE de uma obra (Haiku) e grava as de alta confiança em
 * `work_tags` com source='ai_inferred' (espelha o que o script de backfill faz).
 *
 * Usa a sinopse (canônica, senão a mais longa) e, quando houver, o resumo/digest das
 * reviews como contexto. Nunca lança: chamadores em background (criação de obra) não
 * podem derrubar a task, e os que mostram resultado leem `status`. Não re-grava tags já
 * presentes na obra.
 */
export async function inferAndPersistTagsForWork(
  workId: string,
  opts: { supabase?: SupabaseAdmin } = {},
): Promise<TagInferenceOutcome> {
  if (!workId) return { status: "failed", error: "Obra inválida." }
  try {
    const supabase = opts.supabase ?? createAdminClient()

    // Melhor texto disponível: canônica (se já existir) → senão a sinopse mais
    // longa entre as fontes. A canônica pode nem ter sido gerada (toggle off /
    // ainda async), por isso o fallback. Também lê o contexto de leitores
    // (digest → resumo) — reviews puxam tags que a sinopse omite (passada
    // `--with-reviews` validada). Ausente ⇒ roda só com a sinopse (sem corrida:
    // este passo é sequenciado após a aquisição de reviews no create).
    //
    // Erro de leitura LANÇA: lido como "sem sinopse", ele virava um "pulou" calado.
    const { data: work, error: workError } = await supabase
      .from("works")
      .select("canonical_synopsis, review_digest, review_summary")
      .eq("id", workId)
      .maybeSingle()
    if (workError) throw new Error(`leitura da obra: ${workError.message}`)
    if (!work) throw new Error("obra não encontrada")
    let synopsis = ((work.canonical_synopsis as string | null) ?? "").trim()
    if (synopsis.length < MIN_SYNOPSIS_CHARS) {
      const { data: rows, error: synopsesError } = await supabase
        .from("work_synopses")
        .select("text")
        .eq("work_id", workId)
      if (synopsesError) throw new Error(`leitura das sinopses: ${synopsesError.message}`)
      const longest =
        (rows ?? [])
          .map((r) => String((r as { text?: string }).text ?? "").trim())
          .sort((a, b) => b.length - a.length)[0] ?? ""
      if (longest.length > synopsis.length) synopsis = longest
    }
    if (synopsis.length < MIN_SYNOPSIS_CHARS) return { status: "skipped", reason: "no_usable_synopsis" }

    const reviewContext = buildReviewContext(work.review_summary, work.review_digest)
    const menu = await buildTagMenu(supabase)
    const proposals = await inferTagsFromText({ supabase, synopsis, menu, reviewContext, workId })

    // A inferência RODOU nesta obra (o modelo foi chamado com sinopse utilizável).
    // Marca a flag ANTES de filtrar/retornar — assim "rodou e achou 0" fica
    // distinguível de "nunca rodou" no sinal de cobertura da página. Best-effort: as
    // tags abaixo valem mesmo sem a marca, que só faz a obra parecer pendente de novo.
    const { error: markError } = await supabase
      .from("works")
      .update({ tags_inferred_at: new Date().toISOString() })
      .eq("id", workId)
    if (markError) {
      console.warn("[inferAndPersistTagsForWork] tags_inferred_at não gravado:", markError.message)
    }

    const keep = proposals.filter((p) => p.confidence >= MIN_CONFIDENCE)
    if (keep.length === 0) return { status: "inferred", added: 0 }

    const { ids } = await resolveOrCreateTags(
      supabase,
      keep.map((p) => p.name),
      "ai_inferred",
    )
    const confByName = new Map(keep.map((p) => [p.name.toLowerCase(), p.confidence]))

    const { data: cur, error: curError } = await supabase
      .from("work_tags")
      .select("tag_id")
      .eq("work_id", workId)
    if (curError) throw new Error(`leitura das tags da obra: ${curError.message}`)
    const existing = new Set((cur ?? []).map((r) => r.tag_id as string))
    const newIds = [...new Set(ids)].filter((id) => !existing.has(id))
    if (newIds.length === 0) return { status: "inferred", added: 0 }

    const { data: tagRows, error: tagsError } = await supabase
      .from("tags")
      .select("id, name")
      .in("id", newIds)
    if (tagsError) throw new Error(`leitura das tags inferidas: ${tagsError.message}`)
    const insertRows = (tagRows ?? []).map((t) => ({
      work_id: workId,
      tag_id: t.id as string,
      source: "ai_inferred",
      confidence: confByName.get(String(t.name).toLowerCase()) ?? MIN_CONFIDENCE,
    }))
    const { error } = await supabase
      .from("work_tags")
      .upsert(insertRows, { onConflict: "work_id,tag_id", ignoreDuplicates: true })
    if (error) throw new Error(`gravação das tags: ${error.message}`)
    // Uma tag FORTE recém-inferida torna a obra 18+ (regra: ≥1 tag forte — lib/tags/adult-classify.ts).
    await recomputeAdultAuto(supabase, workId)
    return { status: "inferred", added: insertRows.length }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    console.error("[inferAndPersistTagsForWork] falhou:", error)
    return { status: "failed", error }
  }
}
