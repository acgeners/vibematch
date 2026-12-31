import "server-only"

// ============================================================
// A EVIDÊNCIA de uma obra para avaliação de IA — dono único
// ============================================================
// Contexto externo (fontes confirmadas ou busca por título), reviews (busca fresca ∪ persistidas,
// rejeitadas fora), reviews externas manuais, sinopses persistidas, gêneros, tags e capa — montados do
// mesmo jeito para os dois avaliadores:
//   · a v32 (`triggerAiEvaluation`, aposentada no app, mantida como plano de volta) — que é de onde este
//     código saiu, movido SEM alteração;
//   · os níveis (`server/attributes/evaluate-levels.ts`), cuja mensagem é montada A PARTIR do prompt de
//     usuário da v32 (`montarMensagemNiveis`), exatamente como no avaliador validado.
// Grátis: só raspagem e leitura. O único efeito é acumular o pool fresco em `work_reviews`
// (`saveWorkReviews` acumulativo, sem enriquecimento pago), como a v32 sempre fez.

import { createAdminClient } from "@/lib/supabase/admin"
import { AI_EVAL_REVIEW_CAPS } from "@/lib/ai-evaluation/service"
import type { AiEvaluationRequest } from "@/lib/ai-evaluation/service"
import {
  buildCandidateFromExternalIds,
  fetchExternalEvaluationContextForCandidate,
  fetchExternalEvaluationContextForWork,
  selectReviewsForEvaluation,
} from "@/lib/external"
import { saveWorkReviews, loadWorkReviewsAsSourced } from "@/lib/external/persist-reviews"
import { mergeFreshWithPersistedReviews } from "@/lib/external/review-merge"
import { montarReviewsDaAvaliacao } from "@/lib/external/review-selection"
import type { ExternalSourceId, SourcedReview } from "@/lib/external/types"
import { readManualExternalReviewsForDisplay } from "@/server/queries/external-manual-reviews"
import { ensureComixHid } from "@/server/actions/comix-hid"
import { resolveMangagoForEvalContext } from "@/lib/external/mangago-eval-context"
import { boolEnv } from "@/lib/external/mangago-band"
import { pickPrimaryCover, splitSynopsesForEvaluation } from "@/lib/work-derived"
import { isSameSynopsis } from "@/lib/synopsis-text"
import { TAG_GROUP_ID_TO_NORMALIZED_SLUG } from "@/lib/constants/tag-groups-utils"

type Admin = ReturnType<typeof createAdminClient>

/** O `select` da obra que a evidência lê (os dois avaliadores carregam a obra com ele). */
export const WORK_EVIDENCE_SELECT = `
      id, title, original_title, alternative_titles, edition_state,
      work_tags(source, tags(name, tag_group_id, adult_score_tier)),
      work_genres(genres(name)),
      work_synopses(source, text, is_primary, position),
      work_covers(url, is_primary, position)
    `

export interface EvidenceWorkRow {
  id: string
  title: string
  original_title?: string | null
  alternative_titles?: string[] | null
  edition_state?: string | null
}

/** External IDs vêm como string de `work_external_ids`; o resolver da Comix quer
 *  AniList/MAL como inteiro positivo. Converte, ou `undefined` se inválido. */
function toPositiveInt(value: string | undefined): number | undefined {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : undefined
}


/**
 * Resolve o contexto externo (reviews/sinopses/similares/ratings) de uma obra,
 * escolhendo entre o caminho por IDs confirmados (candidate) e o fallback por
 * busca de título (work). Fontes rejeitadas pelo user via "Revalidar fontes"
 * são filtradas. Compartilhado entre `triggerAiEvaluation` e
 * `prewarmEvaluationContext` para garantir que ambos batam na MESMA chave do
 * `reviewContextCache` (mesma leitura de `work_external_ids` → mesma key).
 */
export async function resolveEvaluationContext(
  supabase: ReturnType<typeof createAdminClient>,
  identity: {
    workId: string
    title: string
    originalTitle?: string | null
    alternativeTitles?: string[] | null
  },
) {
  const { data: extIds } = await supabase
    .from("work_external_ids")
    .select("source, external_id, is_rejected")
    .eq("work_id", identity.workId)
  const rejectedSources = (extIds ?? [])
    .filter((row) => row.is_rejected === true)
    .map((row) => row.source as string)
  const acceptedExternalIds = Object.fromEntries(
    (extIds ?? [])
      .filter((row) => row.is_rejected !== true && row.external_id)
      .map((row) => [row.source, String(row.external_id)]),
  ) as Partial<Record<ExternalSourceId, string>>
  const hasAnyExternalIds = (extIds ?? []).length > 0

  // Descoberta do hid da Comix (Peça 3): obra sem comix aceito mas com cross-ID →
  // resolve via sidecar e persiste (idempotente; reusa o persistido depois).
  // Injeta em `acceptedExternalIds` pra o caminho candidate já hidratar/coletar
  // reviews da Comix nesta execução. Fail-soft: nunca bloqueia a avaliação.
  const resolvedComixHid = await ensureComixHid({
    supabase,
    workId: identity.workId,
    title: identity.title,
    alreadyKnownHid: acceptedExternalIds.comix ?? null,
    comixRejected: rejectedSources.includes("comix"),
    crossIds: {
      anilistId: toPositiveInt(acceptedExternalIds.anilist),
      malId: toPositiveInt(acceptedExternalIds.myanimelist),
      mangaUpdatesId: acceptedExternalIds.mangaupdates,
    },
  })
  if (resolvedComixHid) acceptedExternalIds.comix = resolvedComixHid

  // Descoberta do slug do Mangago (E10B.4) — MESMO ponto do Comix, atrás da flag
  // MANGAGO_RESOLVE_ENABLED, fail-soft. Injeta `acceptedExternalIds.mangago` só em
  // resultado seguro (auto/year_confirmed/already/manual) → o candidate path hidrata
  // metadados/reviews nesta execução. Sequencial (Comix intacto); flag off = no-op.
  await resolveMangagoForEvalContext({
    supabase,
    workId: identity.workId,
    identity: { title: identity.title },
    acceptedExternalIds,
    rejectedSources,
    enabled: boolEnv(process.env.MANGAGO_RESOLVE_ENABLED, false),
  })

  const hasAcceptedExternalIds = Object.keys(acceptedExternalIds).length > 0

  const context = hasAcceptedExternalIds
    ? await fetchExternalEvaluationContextForCandidate(
        buildCandidateFromExternalIds(
          {
            title: identity.title,
            originalTitle: identity.originalTitle,
            alternativeTitles: identity.alternativeTitles,
          },
          acceptedExternalIds,
        ),
        { rejectedSources, ...AI_EVAL_REVIEW_CAPS },
      )
    : await fetchExternalEvaluationContextForWork({
        title: identity.title,
        originalTitle: identity.originalTitle,
        alternativeTitles: identity.alternativeTitles,
        rejectedSources,
      })

  return {
    context,
    acceptedExternalIds,
    rejectedSources,
    hasAnyExternalIds,
    hasAcceptedExternalIds,
    extIdsCount: (extIds ?? []).length,
  }
}


export function toAdultScoreTier(v: string | null | undefined): "label" | "explicit" | null {
  return v === "label" || v === "explicit" ? v : null
}


export type NoReviewsReason = "no_external_ids" | "all_rejected" | "search_miss" | "sources_returned_empty"

export async function assembleWorkEvaluationEvidence(
  supabase: Admin,
  work: EvidenceWorkRow,
  /**
   * `skipPaidEnrichment`: grava as reviews frescas, mas NÃO dispara o resumo e o digest (chamadas pagas).
   * A avaliação em níveis liga: ela monta a evidência já na pergunta de custo, antes da confirmação.
   */
  opts: { skipPaidEnrichment?: boolean } = {},
) {
  const workId = work.id
  const tags = (
    (
      work as {
        work_tags?: Array<{
          tags?: { name?: string; tag_group_id?: string | null; adult_score_tier?: string | null }
        }>
      }
    ).work_tags ?? []
  )
    .map((wt) => wt.tags)
    .filter(
      (tag): tag is { name: string; tag_group_id?: string | null; adult_score_tier?: string | null } =>
        Boolean(tag?.name)
    )
    .map((tag) => ({
      name: tag.name,
      group: tag.tag_group_id ? (TAG_GROUP_ID_TO_NORMALIZED_SLUG[tag.tag_group_id] ?? null) : null,
      adultScoreTier: toAdultScoreTier(tag.adult_score_tier),
    }))

  const genreNames = ((work as { work_genres?: Array<{ genres?: { name?: string } | null }> }).work_genres ?? [])
    .map((wg) => wg.genres?.name)
    .filter((name): name is string => Boolean(name))


  // Busca de contexto externo (reviews/sinopses/similares/ratings). O helper
  // escolhe o caminho (candidate vs. work) e filtra fontes rejeitadas. Timing
  // separado pra diagnosticar o gargalo (busca externa vs. chamada do LLM).
  const externalStart = Date.now()
  const {
    context,
    acceptedExternalIds,
    rejectedSources,
    hasAnyExternalIds,
    hasAcceptedExternalIds,
    extIdsCount,
  } = await resolveEvaluationContext(supabase, {
    workId,
    title: work.title,
    originalTitle: work.original_title,
    alternativeTitles: work.alternative_titles,
  })
  const { externalContext, platformRatings, similarWorks, contentRatings } = context
  const freshPool = context.allReviews ?? []

  // Mesclagem de robustez (sucede o fallback binário F0.3b): a busca fresca
  // depende do sidecar/FlareSolverr pras fontes atrás de Cloudflare — quando a
  // fila satura (503 busy) ou o CF bloqueia, elas devolvem 0 e o prompt sairia
  // com 1–2 reviews mesmo com dezenas já colhidas em work_reviews. O fallback
  // antigo só disparava com ZERO frescas ("1 fresca" vencia "77 persistidas").
  // Agora o prompt seleciona da UNIÃO fresco+persistido (dedup por fonte+texto,
  // rejeitadas fora). Sem recuperação, `sourcedReviews` fica byte-idêntico ao
  // fresco — preserva o input_hash do cache no caso normal.
  const persisted = await loadWorkReviewsAsSourced(workId)
  const { merged: promptPool, recovered } = mergeFreshWithPersistedReviews(
    freshPool,
    persisted,
    rejectedSources,
  )
  const sourcedReviews =
    recovered > 0
      ? selectReviewsForEvaluation(promptPool, AI_EVAL_REVIEW_CAPS)
      : context.sourcedReviews
  if (recovered > 0) {
    console.log(
      `[ai-eval reviews] busca fresca trouxe ${freshPool.length} → recuperadas ${recovered} do pool persistido (prompt seleciona de ${promptPool.length})`,
    )
  }
  const externalMs = Date.now() - externalStart

  // Reviews EXTERNAS adicionadas à mão (work_external_reviews_manual) — fallback para
  // quando a busca automática acha poucas/nenhuma. São tratadas como evidência DIRETA:
  // sempre entram no prompt (prepend → recebem R1…), nunca passam pelo cap/sampler das
  // scrapadas. SEM nota pessoal (não é opinião da usuária). A fonte é REAL (anilist,
  // mangaupdates…) e válida em ExternalSourceId; `isManual` marca a origem manual.
  const manualExternal = await readManualExternalReviewsForDisplay(workId)
  const manualSourced: SourcedReview[] = manualExternal.map((m) => ({
    source: m.source as ExternalSourceId,
    sourceTitle: work.title,
    matchScore: 1,
    text: m.text,
    userRating: undefined,
    textLength: m.text.length,
    isManual: true,
  }))
  // Manuais primeiro e FORA da capacidade; o registro (`reviewSelection`) descreve o que o prompt
  // recebe — vai ao `evaluationContext` abaixo, inclusive quando a resposta vem do cache.
  const { efetivas: effectiveSourcedReviews, reviewSelection } = montarReviewsDaAvaliacao({
    pool: promptPool,
    selecionadas: sourcedReviews ?? [],
    manuais: manualSourced,
    capacidade: AI_EVAL_REVIEW_CAPS.total,
    recuperadas: recovered,
  })

  // Diagnóstico do motivo de "sem reviews externas". Renderizado na tela de
  // resultado para indicar a ação certa (atribuir fontes, revisar rejeições, etc.).
  // Reviews manuais contam como reviews: se houver alguma, o motivo é null.
  const noReviewsReason: "no_external_ids" | "all_rejected" | "search_miss" | "sources_returned_empty" | null =
    (effectiveSourcedReviews.length) > 0
      ? null
      : hasAcceptedExternalIds
        ? "sources_returned_empty"
        : hasAnyExternalIds && rejectedSources.length === extIdsCount
          ? "all_rejected"
          : hasAnyExternalIds
            ? "search_miss"
            : "no_external_ids"

  // Persiste o pool FRESCO completo (pode passar de 100 reviews), não só o
  // subset capeado que vai pro prompt — recomendação usa essa base pra escolher
  // top reviews por candidato. Só o fresco: o promptPool inclui reviews que JÁ
  // estão em work_reviews. Pool fresco vazio = no-op interno do saveWorkReviews.
  //
  // ACUMULATIVO, como a aquisição: insere só o texto novo e não apaga nada. O modo
  // padrão (merge por fonte) apagava tudo da fonte que voltou e regravava só o que veio
  // agora — Mangago (até 40 tópicos) e Comix (até 2 páginas) entregam uma JANELA, então
  // cada avaliação descartava o que saiu dela: 290 reviews entre 27/09 e 19/10/2026.
  await saveWorkReviews(workId, freshPool, { accumulate: true, skipPaidEnrichment: opts.skipPaidEnrichment === true })

  // Debug: detalha o pipeline de reviews durante a avaliação. Útil pra
  // entender por que a IA recebeu N reviews quando esperava-se mais.
  const sourceCounts: Record<string, number> = {}
  for (const r of promptPool) {
    sourceCounts[r.source] = (sourceCounts[r.source] ?? 0) + 1
  }
  const sentCounts: Record<string, number> = {}
  for (const r of sourcedReviews ?? []) {
    sentCounts[r.source] = (sentCounts[r.source] ?? 0) + 1
  }
  console.log(
    `[ai-eval reviews] work="${work.title}" hasAcceptedExternalIds=${hasAcceptedExternalIds} accepted=${JSON.stringify(acceptedExternalIds)} rejected=${JSON.stringify(rejectedSources)} poolFresh=${freshPool.length} recovered=${recovered} pool=${promptPool.length} (${JSON.stringify(sourceCounts)}) manual=${manualSourced.length} sent=${effectiveSourcedReviews.length} (${JSON.stringify(sentCounts)})`
  )

  const synopses = (work as { work_synopses?: Array<{ source?: string | null; text?: string | null; is_primary?: boolean | null; position?: number | null }> }).work_synopses ?? []
  // TODAS as sinopses persistidas entram no prompt: a primária como referência
  // principal e as demais como blocos [S1]…[Sn] (manuais = autoridade alta).
  const { primary: primarySynopsis, primaryIsManual: synopsisIsManual, additional: additionalSynopses } =
    splitSynopsesForEvaluation(synopses)
  // Bloco [C] fresco que é a MESMA sinopse já persistida vira ruído (e custo)
  // duplicado no prompt. O filtro só roda quando há adicionais: sem elas o input
  // fica byte-idêntico ao anterior e preserva o input_hash do cache de avaliação.
  const persistedSynopsisTexts = [primarySynopsis, ...additionalSynopses.map((s) => s.text)]
  const effectiveExternalContext = additionalSynopses.length
    ? externalContext.filter((block) => !persistedSynopsisTexts.some((text) => isSameSynopsis(text, block)))
    : externalContext

  const covers = (work as { work_covers?: Array<{ url?: string | null; is_primary?: boolean | null; position?: number | null }> }).work_covers ?? []
  const coverUrl = pickPrimaryCover(covers)


  // Tags da obra por procedência — a mensagem dos níveis marca as deduzidas por IA.
  const tagRows = ((work as { work_tags?: Array<{ source?: string | null; tags?: { name?: string } | null }> }).work_tags ?? [])
  const tagNames = tagRows.map((wt) => wt.tags?.name).filter((n): n is string => Boolean(n))
  const inferredTagNames = tagRows
    .filter((wt) => wt.source === "ai_inferred")
    .map((wt) => wt.tags?.name)
    .filter((n): n is string => Boolean(n))

  /** O pedido de avaliação SEM modelo (cada avaliador decide o seu). */
  const request: AiEvaluationRequest = {
    workId,
    title: work.title,
    synopsis: primarySynopsis ?? undefined,
    synopsisIsManual,
    additionalSynopses,
    genres: genreNames,
    tags,
    sourcedReviews: effectiveSourcedReviews,
    externalContext: effectiveExternalContext,
    platformRatings,
    similarWorks,
    contentRatings,
    coverUrl,
    // O pool inteiro (fresco ∪ persistido): o service escolhe dele o apêndice de Arte — até 10
    // trechos que NÃO estão nas reviews acima. As reviews dos 11 não mudam.
    artEvidencePool: promptPool,
  }

  return {
    request,
    genreNames,
    tags,
    tagNames,
    inferredTagNames,
    effectiveSourcedReviews,
    effectiveExternalContext,
    platformRatings,
    similarWorks,
    contentRatings,
    coverUrl,
    promptPool,
    noReviewsReason: noReviewsReason as NoReviewsReason | null,
    recovered,
    reviewSelection,
    hasAcceptedExternalIds,
    externalMs,
    primarySynopsis,
    synopsisIsManual,
    additionalSynopses,
  }
}

export type WorkEvaluationEvidence = Awaited<ReturnType<typeof assembleWorkEvaluationEvidence>>
