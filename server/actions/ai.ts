"use server"

import { V32_RETIRED_MESSAGE, isV32EvaluationBlocked } from "@/lib/attributes/v32-retired"
import { revalidatePath, revalidateTag } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { PROMPT_VERSION, requestAiEvaluation } from "@/lib/ai-evaluation/service"
import { markRecalcPending } from "@/server/recalc/queue"
import { markWorkAlignmentStale } from "@/server/queries/alignment"
import type { AiEvaluation } from "@/types/domain"
import type { AppliedScores } from "@/lib/ai-evaluation/applied-scores"
import { ACTIVE_MODELS, SONNET_MODEL } from "@/lib/ai/models"
import { pgSafeDeep, pgSafeText } from "@/lib/text/pg-safe-text"
import { linhaDeArte } from "@/lib/ai-evaluation/art-persistence"
import { ensureAdmin } from "@/server/queries/current-user"
import { WORK_EVIDENCE_SELECT, assembleWorkEvaluationEvidence, resolveEvaluationContext } from "@/server/evaluation/work-evidence"

const OPUS_MODEL_ID = ACTIVE_MODELS.opus
const SONNET_MODEL_ID = SONNET_MODEL
const HAIKU_MODEL_ID = ACTIVE_MODELS.haiku

type ReevalModel = "sonnet" | "opus" | "haiku"

function resolveModelOverride(model: ReevalModel | undefined): string | undefined {
  if (model === "opus") return OPUS_MODEL_ID
  if (model === "sonnet") return SONNET_MODEL_ID
  if (model === "haiku") return HAIKU_MODEL_ID
  return undefined
}

/** Confiança + justificativas da avaliação que respaldava as notas de ANTES da avaliação nova.
 *  A tela de resultado (`AiEvaluationResult`) mostra "antes → agora" com elas. Null quando
 *  nenhuma nota anterior veio de IA (todas manuais/importadas → sem `ai_evaluation_id`).
 *  O tipo público espelha `CurrentEvaluationMeta` da tela (não exportamos daqui: é um
 *  módulo "use server", que só pode exportar async functions).
 *
 *  `modelName`/`promptVersion` NÃO são cosméticos: sem eles a tela põe "antes 93%"
 *  ao lado de "agora 75%" sem poder dizer que os dois números vieram de modelos
 *  diferentes, com tetos diferentes (0,95 vs 0,88) — e é essa justaposição que faz
 *  concluir "piorou" quando só a régua mudou. Ver `lib/ai-evaluation/confidence-ruler.ts`. */
interface CurrentEvaluationMeta {
  confidence: number | null
  modelName: string | null
  promptVersion: string | null
  evaluatedAt: string | null
  justifications: Record<string, string>
}

async function loadCurrentEvaluationMeta(
  supabase: ReturnType<typeof createAdminClient>,
  currentScoreRows: Array<{ criterion_slug: string; ai_evaluation_id: string | null }>,
): Promise<CurrentEvaluationMeta | null> {
  // IDs das avaliações que respaldam as notas atuais (uma nota manual/importada
  // tem ai_evaluation_id null). Tipicamente todas as 9 apontam pra mesma.
  const evalIds = [...new Set(currentScoreRows.map((r) => r.ai_evaluation_id).filter((id): id is string => !!id))]
  if (evalIds.length === 0) return null

  const { data: evals } = await supabase
    .from("ai_evaluations")
    .select(
      "id, confidence, created_at, model_name, prompt_version, ai_evaluation_scores(criterion_slug, justification)",
    )
    .in("id", evalIds)
  if (!evals || evals.length === 0) return null

  const evalById = new Map(evals.map((e) => [e.id as string, e]))

  // Justificativa por critério, buscada na avaliação que respalda AQUELA nota
  // (robusto ao caso raro de critérios de avaliações diferentes).
  const justifications: Record<string, string> = {}
  for (const row of currentScoreRows) {
    if (!row.ai_evaluation_id) continue
    const ev = evalById.get(row.ai_evaluation_id)
    const scores = (ev?.ai_evaluation_scores ?? []) as Array<{ criterion_slug: string; justification: string | null }>
    const match = scores.find((s) => s.criterion_slug === row.criterion_slug)
    if (match?.justification) justifications[row.criterion_slug] = match.justification
  }

  // Uma confiança só pro badge "Atual": a da avaliação mais recente que respalda
  // as notas (ordena por created_at desc). A procedência sai da MESMA linha — se
  // viesse de outra, o rótulo diria um modelo e o número seria de outro.
  const mostRecent = [...evals].sort(
    (a, b) => new Date(b.created_at as string).getTime() - new Date(a.created_at as string).getTime(),
  )[0]
  const confidence = mostRecent?.confidence == null ? null : Number(mostRecent.confidence)

  if (confidence == null && Object.keys(justifications).length === 0) return null
  return {
    confidence,
    modelName: (mostRecent?.model_name as string | null) ?? null,
    promptVersion: (mostRecent?.prompt_version as string | null) ?? null,
    evaluatedAt: (mostRecent?.created_at as string | null) ?? null,
    justifications,
  }
}

/** As notas da obra logo depois de a avaliação entrar (critério → nota e origem). Vazio se a leitura
 *  falhar: a tela cai na sugestão, que é o que o gatilho grava fora correção e nota manual. */
async function readAppliedScores(
  supabase: ReturnType<typeof createAdminClient>,
  workId: string,
): Promise<AppliedScores> {
  const { data, error } = await supabase
    .from("category_scores")
    .select("criterion_slug, score, source")
    .eq("work_id", workId)
  if (error) {
    console.error(`[ai-eval] não deu pra reler as notas aplicadas: ${error.message}`)
    return {}
  }
  return Object.fromEntries(
    (data ?? []).map((r) => [r.criterion_slug as string, { score: Number(r.score), source: r.source as string }]),
  )
}

interface TriggerAiEvaluationOpts {
  /** Override do modelo Claude. Default usa o MODEL configurado no service. */
  model?: ReevalModel
  /**
   * Quando true, segue com a avaliação mesmo sem reviews externas. Sem isso, o
   * gate pré-análise retorna `needsReviewConfirmation` antes de chamar o LLM
   * para o cliente confirmar.
   */
  proceedWithoutReviews?: boolean
}

export async function triggerAiEvaluation(workId: string, opts: TriggerAiEvaluationOpts = {}) {
  const gate = await ensureAdmin()
  if (!gate.ok) return { error: gate.error }
  // Modo dos níveis: a v32 está aposentada — recusa antes de buscar reviews, criar linha ou gastar.
  if (isV32EvaluationBlocked()) return { error: V32_RETIRED_MESSAGE }
  const supabase = createAdminClient()

  const { data: work, error: workError } = await supabase
    .from("works")
    .select(WORK_EVIDENCE_SELECT)
    .eq("id", workId)
    .single()

  if (workError || !work) return { error: "Obra não encontrada" }

  // As notas de ANTES da avaliação — a tela de resultado mostra "antes → agora". Lidas aqui
  // porque, ao concluir, o gatilho da migration 231 já as substitui. `ai_evaluation_id` liga
  // cada nota à avaliação que a gerou → dá pra buscar confiança + justificativa de antes.
  const { data: currentScoreRows } = await supabase
    .from("category_scores")
    .select("criterion_slug, score, ai_evaluation_id")
    .eq("work_id", workId)
  const currentScores: Record<string, number> = Object.fromEntries(
    (currentScoreRows ?? []).map((row) => [row.criterion_slug, Number(row.score)])
  )
  // Confiança + justificativas da avaliação que respalda as notas ATUAIS (a
  // anterior). Null quando as notas não vieram de IA (manual/import) ou a obra
  // nunca foi avaliada — nesse caso a coluna "Atual" não mostra esses extras.
  const currentEvaluation = await loadCurrentEvaluationMeta(supabase, currentScoreRows ?? [])

  // Setado após o insert (que agora ocorre depois do gate). Usado pelo catch
  // pra marcar a avaliação como failed — se o erro acontecer antes do insert
  // (ex.: busca de contexto externo), não há linha pra atualizar.
  let evaluationId: string | null = null

  try {
    // A evidência (contexto externo, reviews fresco ∪ persistido, manuais, sinopses, capa) sai de um
    // dono só (`server/evaluation/work-evidence.ts`) — o mesmo que o avaliador de níveis usa.
    const evidence = await assembleWorkEvaluationEvidence(supabase, work)
    const {
      genreNames, tags, effectiveSourcedReviews, effectiveExternalContext, platformRatings, similarWorks,
      contentRatings, coverUrl, promptPool, noReviewsReason, recovered, reviewSelection, hasAcceptedExternalIds,
      externalMs, primarySynopsis, synopsisIsManual, additionalSynopses,
    } = evidence

    // Gate pré-análise: sem NENHUMA review (externa ou manual), deixa o cliente
    // decidir se segue mesmo assim antes de gastar a chamada do LLM. Ainda não
    // inserimos a linha de ai_evaluations aqui, então não fica avaliação órfã
    // "processing". Reviews manuais saltam o gate (o usuário já optou por seguir).
    if (effectiveSourcedReviews.length === 0 && !opts.proceedWithoutReviews) {
      return {
        needsReviewConfirmation: true as const,
        noReviewsReason,
        workTitle: work.title,
      }
    }

    const { data: evaluation, error: evalError } = await supabase
      .from("ai_evaluations")
      .insert({
        work_id: workId,
        status: "processing",
      })
      .select("id")
      .single()
    if (evalError) return { error: evalError.message }
    evaluationId = evaluation.id

    const claudeStart = Date.now()
    const response = await requestAiEvaluation({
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
      model: resolveModelOverride(opts.model),
      // O pool inteiro (fresco ∪ persistido): o service escolhe dele o apêndice de Arte — até 10
      // trechos que NÃO estão nas reviews acima. As reviews dos 11 não mudam.
      artEvidencePool: promptPool,
    })
    const claudeMs = Date.now() - claudeStart
    console.log(
      `[ai-eval timing] work="${work.title}" path=${hasAcceptedExternalIds ? "candidate" : "work"} externalMs=${externalMs} claudeMs=${claudeMs} totalMs=${externalMs + claudeMs} fromCache=${response.fromCache ?? "no"}`
    )

    // Injeta noReviewsReason no evaluationContext do raw_response. O service
    // monta o evaluationContext mas não tem visibilidade do estado de
    // work_external_ids — esse diagnóstico só faz sentido aqui.
    // `pgSafeDeep`: o raw_response embute o texto CRU das reviews externas, e uma
    // review cortada no meio de um emoji (`.slice(0, 900)` dos conectores) deixa
    // meio par surrogate que o PostgREST recusa — o jsonb inteiro volta 400.
    const mergedRawResponse: Record<string, unknown> = pgSafeDeep((() => {
      const base = (response.rawResponse ?? {}) as Record<string, unknown>
      const existingCtx = (base.evaluationContext ?? {}) as Record<string, unknown>
      return {
        ...base,
        evaluationContext: {
          ...existingCtx,
          noReviewsReason,
          // Quantas reviews do prompt vieram do pool persistido (work_reviews) em
          // vez da busca fresca — diagnóstico de degradação das fontes CF-gated.
          reviewsRecoveredFromPersisted: recovered,
          // Qual política escolheu as reviews e com que pool (descritivo: fica FORA do hash do cache —
          // a seleção em si já muda o hash pelas reviews enviadas). Sem este bloco, a política não se
          // infere pela ausência: ver `REVIEW_SELECTION_POLICY` (o cadastro usa a W3 e não grava contexto).
          reviewSelection,
        },
      }
    })())

    const scoresToInsert = response.scores.map((s) => ({
      ai_evaluation_id: evaluation.id,
      criterion_slug: s.criterionSlug,
      suggested_score: s.suggestedScore,
      justification: pgSafeText(s.justification),
    }))

    const { error: scoresError } = await supabase.from("ai_evaluation_scores").insert(scoresToInsert)
    if (scoresError) throw new Error(`falha ao gravar as notas da avaliação: ${scoresError.message}`)

    // 🔴 Estes dois `await` não checavam erro, e o preço foi medido em 2026-08-18:
    // o PATCH voltou **400** (surrogate solto vindo de uma review), o código seguiu
    // em frente, e a obra ficou com uma avaliação MEIO GRAVADA — `status:
    // processing`, sem summary, sem confidence, sem model_name, sem raw_response —
    // que o select abaixo leu e devolveu ao cliente como se estivesse pronta. O
    // popup de revisão abriu com o topo em branco e as 9 notas presentes: erro que
    // produz resultado, sem erro nenhum na tela.
    const completedPatch = {
      status: "completed" as const,
      model_name: response.modelName,
      prompt_version: response.promptVersion,
      summary: pgSafeText(response.summary ?? null),
      confidence: response.confidence,
      input_hash: response.inputHash,
    }
    const { error: completeError } = await supabase
      .from("ai_evaluations")
      .update({ ...completedPatch, raw_response: mergedRawResponse })
      .eq("id", evaluation.id)
    if (completeError) {
      // 2ª tentativa SEM o `raw_response`: ele é o único campo que carrega texto
      // externo em bruto, e é diagnóstico. Descartá-lo custa o painel "Dados usados
      // na avaliação"; abortar aqui jogaria fora a chamada PAGA que já foi feita.
      console.error(
        `[ai-eval] update da avaliação falhou (${completeError.message}) — regravando sem raw_response`,
      )
      const { error: retryError } = await supabase
        .from("ai_evaluations")
        .update(completedPatch)
        .eq("id", evaluation.id)
      if (retryError) throw new Error(`falha ao concluir a avaliação: ${retryError.message}`)
    }

    // Arte (v32): uma linha por avaliação, presa a ela por FK. FAIL-SOFT de propósito — Arte nunca
    // derruba os 11, que já estão gravados acima. Sem a migration 201 aplicada, o insert falha e vira
    // só este log. A Arte não entra em `category_scores`: aplicar ou desfazer os 11 não mexe nesta linha.
    if (response.art) {
      const { error: artError } = await supabase
        .from("ai_evaluation_art")
        .insert(pgSafeDeep(linhaDeArte({ aiEvaluationId: evaluation.id, workId, art: response.art, apendice: response.artAppendix ?? [] })))
      if (artError) console.error(`[ai-eval] Arte não gravada (os 11 seguem gravados): ${artError.message}`)
    }

    const { data: completedEvaluation, error: completedError } = await supabase
      .from("ai_evaluations")
      .select("*, ai_evaluation_scores(*)")
      .eq("id", evaluation.id)
      .single()

    if (completedError) return { error: completedError.message }

    // 🔴 A avaliação JÁ ESTÁ APLICADA: o gatilho da migration 231 grava as notas em
    // `category_scores` na mesma transação que a marca `completed` (correção da curadoria e nota
    // manual ficam). Não há mais revisão por critério; a trava é "Desfazer esta avaliação".
    // Lidas de volta para a tela mostrar o que vale agora, não o que a IA sugeriu.
    const appliedScores = await readAppliedScores(supabase, workId)

    // As notas mudaram: o Veredito sobre as antigas fica desatualizado e o recálculo, pendente.
    await markWorkAlignmentStale(workId)
    await markRecalcPending("triggerAiEvaluation", { changed: ["category_scores"] })

    revalidatePath(`/catalog/${workId}`)
    revalidatePath("/curation/works")
    revalidatePath("/ranking")
    revalidateTag("ai-eval-tab-counts", "max")
    return {
      data: {
        evaluation: completedEvaluation as AiEvaluation,
        currentScores,
        currentEvaluation,
        appliedScores,
        reviewsUsed: response.reviewsUsed,
      },
    }
  } catch (err) {
    if (evaluationId) {
      // A versão do prompt que esta tentativa usaria. Sem ela, a linha `failed` não dizia de que régua
      // era — e falhas de versões diferentes ficavam indistinguíveis numa consulta por `prompt_version`.
      // Se o banco recusar a versão (o contrato canônico só aceita as da lista — o caso de um checkout
      // fora da main), grava só o status: o que importa é a linha não ficar presa em `processing`.
      const { error: failedError } = await supabase
        .from("ai_evaluations")
        .update({ status: "failed", prompt_version: PROMPT_VERSION })
        .eq("id", evaluationId)
      if (failedError) {
        const { error: statusOnlyError } = await supabase
          .from("ai_evaluations")
          .update({ status: "failed" })
          .eq("id", evaluationId)
        if (statusOnlyError) {
          console.error(`[ai-eval] avaliação ${evaluationId} ficou em processing: ${statusOnlyError.message}`)
        }
      }
    }
    return { error: err instanceof Error ? err.message : "Erro desconhecido" }
  }
}

/**
 * Pré-aquece o cache de contexto externo (`reviewContextCache`, TTL ~5min) de
 * uma obra, sem chamar o LLM nem gravar nada. Disparado pela UI quando a obra
 * entra na fila do Avaliar (ou no hover do botão) pra que `triggerAiEvaluation`
 * encontre o contexto já pronto e pule a busca externa (o gargalo de cauda).
 * Best-effort: usa a MESMA `resolveEvaluationContext` do trigger pra bater na
 * mesma chave de cache; erros são engolidos (é só otimização).
 */
export async function prewarmEvaluationContext(workId: string): Promise<{ ok: boolean }> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { ok: false }
  try {
    const supabase = createAdminClient()
    const { data: work, error } = await supabase
      .from("works")
      .select("id, title, original_title, alternative_titles")
      .eq("id", workId)
      .single()
    if (error || !work) return { ok: false }

    const start = Date.now()
    await resolveEvaluationContext(supabase, {
      workId,
      title: work.title,
      originalTitle: work.original_title,
      alternativeTitles: work.alternative_titles,
    })
    console.log(`[ai-eval prewarm] work="${work.title}" ms=${Date.now() - start}`)
    return { ok: true }
  } catch (err) {
    console.warn("[ai-eval prewarm] falhou (ignorado):", err instanceof Error ? err.message : err)
    return { ok: false }
  }
}

export async function skipAiEvaluation(workId: string) {
  const gate = await ensureAdmin()
  if (!gate.ok) return { data: null, error: gate.error }
  const supabase = createAdminClient()
  await supabase
    .from("works")
    .update({ ai_eval_status: "skipped" })
    .eq("id", workId)
  revalidatePath("/curation/works")
  revalidateTag("ai-eval-tab-counts", "max")
  return { data: null, error: null }
}
