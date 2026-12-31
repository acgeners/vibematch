"use server"

import { isV32EvaluationBlocked } from "@/lib/attributes/v32-retired"
import { revalidatePath } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { ensureComixReady, resolveComixDataResilient } from "@/server/comix/resolver"
import { ensureComicKReady } from "@/lib/external/comick-health"
import { acquireAndPersistWorkReviews } from "@/lib/external/acquire-reviews"
import { countWorkReviews } from "@/server/queries/work-reviews"
import { getWorkTagReviewCounts } from "@/server/queries/work-card-meta"
import { hasEnoughReviewsForEval } from "@/lib/ai-evaluation/eval-evidence"
import { consolidateSynopsisForWork } from "@/lib/ai-recommendation/consolidate-for-work"
import { ensureReviewSummary } from "@/lib/orchestration/integrations/reviews"
import { generateWorkReviewDigest } from "@/server/actions/review-digest"
import { inferAndPersistTagsForWork } from "@/lib/tags/auto-infer"
import { triggerAiEvaluation } from "@/server/actions/ai"
import { markRecalcPending } from "@/server/recalc/queue"
import { autoPredictSynopsisQuality } from "@/lib/ai-evaluation/synopsis-quality-runner"
import { rerankSingleWorkAction } from "@/server/actions/recommendations"
import { refreshEmbeddingForWork } from "@/server/embeddings/refresh"
import { summarizeEmbeddingFailures } from "@/lib/ml/embedding-failure"
import { estimateCascadeUsd } from "@/lib/generate-all/cost"
import { restingCascadeStatus } from "@/lib/generate-all/status"
import { MANUAL_DATA_INSTRUCTIONS, type ActionName } from "@/lib/orchestration/contracts"
import type { NoReviewsReason } from "@/lib/ai-evaluation/no-reviews"
import type {
  CascadeStatus,
  SourcesHealth,
  GenerateAllResult,
  GenerateAllOpts,
} from "@/lib/generate-all/types"
import { ensureAdmin } from "@/server/queries/current-user"

// ---- Estado por-obra (works.cascade_status) --------------------------------

/** Update tolerante a coluna ausente (pré-migration 130) — nunca quebra o fluxo. */
async function getCascadeStatus(workId: string): Promise<CascadeStatus | null> {
  try {
    const supabase = createAdminClient()
    const { data } = await supabase.from("works").select("cascade_status").eq("id", workId).maybeSingle()
    return ((data as { cascade_status?: CascadeStatus | null } | null)?.cascade_status ?? null)
  } catch {
    return null
  }
}

async function setCascadeStatus(workId: string, status: CascadeStatus): Promise<void> {
  try {
    const supabase = createAdminClient()
    await supabase.from("works").update({ cascade_status: status }).eq("id", workId)
  } catch {
    // coluna pode não existir antes da migration — telemetria de estado é best-effort.
  }
}

/**
 * Gate de fontes de review: garante Comix E ComicK saudáveis via canário ativo
 * (bounded, ~3 min cada, em paralelo). O ComicK engole falha de infra em vazio,
 * então o canário é o único jeito de pegar a queda silenciosa.
 * `confirmed = comix && comick`.
 *
 * A saúde do FlareSolverr NÃO entra aqui: ele é fallback legado (a Comix responde
 * em texto puro) e o campo `flaresolverr` do `SourcesHealth` não era lido por
 * ninguém — era uma chamada de rede paga a cada cascata pra alimentar um campo morto.
 */
async function ensureReviewSourcesReady(): Promise<SourcesHealth> {
  const [comixReady, comickReady] = await Promise.all([ensureComixReady(), ensureComicKReady()])
  const comix = comixReady.ok
  const comick = comickReady.ok
  return { comix, comick, confirmed: comix && comick }
}

async function hasComixHid(workId: string): Promise<boolean> {
  const supabase = createAdminClient()
  const { data } = await supabase
    .from("work_external_ids")
    .select("external_id, is_rejected")
    .eq("work_id", workId)
    .eq("source", "comix")
    .eq("is_rejected", false)
    .limit(1)
    .maybeSingle()
  return !!data?.external_id
}

async function deriveNoReviewsReason(workId: string): Promise<NoReviewsReason> {
  const supabase = createAdminClient()
  const { data } = await supabase
    .from("work_external_ids")
    .select("is_rejected")
    .eq("work_id", workId)
  const accepted = (data ?? []).filter((r) => r.is_rejected === false)
  if (accepted.length === 0) return "no_external_ids"
  return "sources_returned_empty"
}

interface StepResult {
  fatal: boolean
  error?: string
  note?: string
}

/**
 * Cascata contínua/sequencial que gera TODOS os dados DA OBRA, um passo só quando
 * o anterior termina. Perfil de gosto EXCLUÍDO (usa o existente; sem regen).
 *
 * Fase 0 (grátis): gate Comix+ComicK (canário, bloqueia) → hid do Comix (manual)
 * → enrich Comix + adquire reviews → checkpoint (custo + sem-review). Retorna sem
 * gastar. Fase 1 (paga, só com `proceed`): sinopse → resumo+digest → tags → 9
 * atributos (auto-aceita) → recalc → Interesse → Veredito → embedding (por último).
 * PARA no 1º erro fatal; passos best-effort (Interesse/Veredito) não derrubam.
 */
export async function generateAllWorkData(
  workId: string,
  opts: GenerateAllOpts = {},
): Promise<GenerateAllResult> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { status: "failed", failed: "input", error: gate.error }
  if (!workId) return { status: "failed", failed: "input", error: "workId ausente" }

  // ---------------- FASE 0 (grátis) — checkpoint antes de gastar ----------------
  if (!opts.proceed) {
    // A pergunta da cascata (custo, fontes) vive no diálogo, não no banco: nas duas paradas
    // abaixo a obra volta ao estado de antes. Gravar "aguardando autorização" deixava a obra
    // presa nele quando a pessoa cancelava ou fechava a aba (lib/generate-all/status.ts).
    const resting = restingCascadeStatus(await getCascadeStatus(workId))
    await setCascadeStatus(workId, "verifying_sources")

    let sources: SourcesHealth | null = null
    if (!opts.ignoreSourceGate) {
      sources = await ensureReviewSourcesReady()
      if (!sources.confirmed) {
        await setCascadeStatus(workId, resting)
        return {
          status: "needs_authorization",
          reason: "sources_unconfirmed",
          estimatedUsd: estimateCascadeUsd(),
          noReviewsReason: null,
          sources,
        }
      }
    }

    // Infra confirmada ⇒ hid ausente é gap REAL (não infra disfarçada de ausência).
    if (!opts.proceedWithoutComix && !(await hasComixHid(workId))) {
      await setCascadeStatus(workId, "blocked_manual")
      return {
        status: "blocked_manual",
        missing: "comix_hid",
        instruction: MANUAL_DATA_INSTRUCTIONS.comix_hid ?? "Cole o hid do Comix na obra.",
      }
    }

    // Enriquecimento Comix + aquisição de reviews (todas as fontes) — grátis.
    await resolveComixDataResilient(workId)
    await acquireAndPersistWorkReviews(workId)

    const reviews = await countWorkReviews(workId)
    // Reviews úteis pelo MESMO número do 💬 (`work_card_counts`) — o da pergunta da criação e do
    // filtro "Prontas para avaliar". Com poucas, a confirmação avisa: a cascata avalia E aceita as
    // notas sem revisão, e Interesse/Veredito/embedding saem em cima delas.
    const useful = (await getWorkTagReviewCounts([workId])).get(workId)?.reviewCount ?? 0
    const fewReviews =
      reviews > 0 && !hasEnoughReviewsForEval(useful)
        ? { useful, total: Math.max(reviews, useful) }
        : undefined
    await setCascadeStatus(workId, resting)
    return {
      status: "needs_authorization",
      reason: reviews === 0 ? "no_reviews" : "cost",
      estimatedUsd: estimateCascadeUsd(),
      noReviewsReason: reviews === 0 ? await deriveNoReviewsReason(workId) : null,
      sources,
      ...(fewReviews ? { fewReviews } : {}),
    }
  }

  // ---------------- FASE 1 (paga) — sequencial, para no 1º erro fatal ----------------
  await setCascadeStatus(workId, "generating")
  const proceedWithoutReviews = opts.proceedWithoutReviews ?? false

  const steps: Array<{ action: ActionName; run: () => Promise<StepResult> }> = [
    {
      action: "consolidate_synopsis",
      run: async () => {
        const r = await consolidateSynopsisForWork(workId)
        return r.status === "failed" ? { fatal: true, error: r.error } : { fatal: false, note: r.status }
      },
    },
    {
      action: "generate_review_summary",
      run: async () => {
        const r = await ensureReviewSummary(workId, { allowPaid: true })
        return r.status === "failed" ? { fatal: true, error: r.error } : { fatal: false, note: r.status }
      },
    },
    {
      action: "generate_review_digest",
      run: async () => {
        const r = await generateWorkReviewDigest(workId)
        return r.status === "error" ? { fatal: true, error: r.message } : { fatal: false, note: r.status }
      },
    },
    {
      action: "enrich_tags",
      run: async () => {
        // Falha é FATAL, como sinopse e digest: o passo seguinte avalia e ACEITA as notas
        // lendo `work_tags`, e seguir com as tags antigas seria aceitar sem o que ele leria.
        // Sem sinopse utilizável não é falha: não há o que inferir.
        const r = await inferAndPersistTagsForWork(workId)
        if (r.status === "failed") return { fatal: true, error: r.error }
        if (r.status === "skipped") return { fatal: false, note: "sem sinopse utilizável" }
        return { fatal: false, note: `${r.added} tags` }
      },
    },
    {
      action: "run_ai_evaluation",
      // Modo dos níveis: a avaliação v32 está aposentada — o passo é PULADO (não falha a cascata), e a
      // obra segue pendente da avaliação em níveis. Os demais passos não dependem dele.
      run: () =>
        isV32EvaluationBlocked()
          ? Promise.resolve({ fatal: false, note: "atributos: v32 aposentada — a obra aguarda a avaliação em níveis" })
          : runAiEvaluationStep(workId, proceedWithoutReviews),
    },
    {
      action: "recalculate_scores",
      run: async () => {
        // 🔴 MARCA a pendência; NÃO roda o recálculo global aqui.
        //
        // Isto chamava `recalculateScoresNow()` (force=true), que lê o catálogo INTEIRO e
        // retreina o Ridge. Como a cascata roda UMA VEZ POR OBRA e não existe caller de lote,
        // "Gerar tudo" em N obras produzia N recálculos globais — medido em 22/08: 3 obras →
        // 3 recalcs, cada um recalculando as 1000 obras. O single-flight de
        // `ensureRecalculateScores` não salva: ele deduplica por `generation: lastEditAt`, e
        // cada obra produz um `lastEditAt` novo, então a dedup nunca alcança.
        //
        // Custo medido de UM recalc: 216 queries · 234 ms · 7,14 MB crus (1,78 MB gzip).
        // Num lote de 20 obras isso são ~33,8 MB de tráfego evitável.
        //
        // ⚠️ Nenhum passo POSTERIOR desta cascata depende do recalc — conferido antes de mexer:
        //   · `generate_embedding` lê `category_scores` (os 9 atributos, gravados pelo passo de
        //     avaliação logo acima), NUNCA `calculated_scores`;
        //   · `run_alignment` ESCREVE em `calculated_scores` com
        //     `.upsert(..., { onConflict: "work_id" })` — cria a linha se ela não existir;
        //   · `predict_interest_potential` grava na tabela própria.
        //
        // Quem roda o recalc depois: os MESMOS três donos que `createWork`,
        // `createWorksBatch` e `updateWork` já usam — `finalizePendingBatch()` (o banner de
        // lote pendente), `maybeTriggerStaleRecalc()` (auto ≥1h, disparado pelo fetch de
        // badges do chrome) e o botão "Recalcular notas". A pendência é um flag em
        // `formula_config` e só volta a false quando o recálculo completa, então N marcações
        // viram UMA pendência e nada se perde numa falha parcial ou num retry.
        await markRecalcPending("generateAllWorkData", { changed: ["category_scores"] })
        return { fatal: false, note: "pendência marcada (recalc global deferido)" }
      },
    },
    {
      action: "predict_interest_potential",
      run: async () => {
        // best-effort: usa perfil fresh existente; sem perfil, no-op (engole erro)
        await autoPredictSynopsisQuality(workId)
        return { fatal: false }
      },
    },
    {
      action: "run_alignment",
      run: async () => {
        // Veredito IA tem gates legítimos (plano pago / perfil não-stub / limite
        // diário). Falha aqui é SKIP, não erro fatal da cascata.
        const r = await rerankSingleWorkAction(workId)
        return { fatal: false, note: r.error ? `skip: ${r.error}` : "ok" }
      },
    },
    {
      action: "generate_embedding",
      run: async () => {
        // ÚLTIMO: depende de sinopse+tags+scores+digest (o hash reflete tudo).
        const r = await refreshEmbeddingForWork(workId)
        // O motivo vai junto: "falha ao gerar embedding" sozinho não diz se é crédito,
        // chave ou rede, e cada um tem uma saída diferente.
        return r.failed
          ? {
              fatal: true,
              error: `falha ao gerar embedding: ${summarizeEmbeddingFailures(r.failures)}`,
            }
          : { fatal: false }
      },
    },
  ]

  const ran: string[] = []
  for (const step of steps) {
    const r = await step.run()
    if (r.fatal) {
      await setCascadeStatus(workId, "failed")
      revalidatePath(`/catalog/${workId}`)
      return { status: "failed", failed: step.action, error: r.error ?? "erro desconhecido" }
    }
    ran.push(step.action)
  }

  await setCascadeStatus(workId, "done")
  revalidatePath(`/catalog/${workId}`)
  return { status: "ready", ran }
}

/**
 * Passo da Avaliação IA. Desde a migration 231 a avaliação concluída já entra inteira em
 * `category_scores` (gatilho no banco) — o recalc e o embedding seguintes leem as notas novas.
 * Antes este passo chamava `submitAiReview` para aceitar; não existe mais revisão por critério.
 * `proceedWithoutReviews` já foi autorizado no checkpoint, então o gate de "sem review" não
 * dispara aqui.
 */
async function runAiEvaluationStep(
  workId: string,
  proceedWithoutReviews: boolean,
): Promise<StepResult> {
  const res = await triggerAiEvaluation(workId, { proceedWithoutReviews })
  if ("error" in res && res.error) return { fatal: true, error: res.error }
  if ("needsReviewConfirmation" in res) {
    return { fatal: true, error: "avaliação IA pediu confirmação de reviews inesperadamente" }
  }
  if (!("data" in res) || !res.data) return { fatal: true, error: "avaliação IA sem resultado" }

  const evaluation = res.data.evaluation as unknown as {
    ai_evaluation_scores?: Array<{ criterion_slug: string }>
  }
  if ((evaluation.ai_evaluation_scores ?? []).length === 0) {
    return { fatal: true, error: "avaliação IA não retornou scores" }
  }
  return { fatal: false }
}
