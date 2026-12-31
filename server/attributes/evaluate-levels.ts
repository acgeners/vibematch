import "server-only"

// ============================================================
// A avaliação em NÍVEIS pelo fluxo do app (configuração B) — PREPARADA e DESLIGADA
// ============================================================
// Reaproveita, sem alterar, a implementação validada: a evidência da obra sai do mesmo dono da v32
// (`assembleWorkEvaluationEvidence`), o prompt-base do `buildUserPrompt` de produção, a mensagem de
// `montarMensagemNiveis`, os parâmetros de `parametrosDosNiveis` (Opus 5.5, effort medium, raciocínio
// adaptativo, sistema e ferramenta congelados), a conferência de `conferirResultado` e as linhas de
// `buildLevelEvaluationRows` — o mesmo dono do importador.
//
// 🔴 DESLIGADA por padrão: só roda com `NIVEIS_AVALIAR_NO_APP=ligado` no ambiente do servidor. Ligar é
// decisão da curadora (custo por obra sem o desconto do lote; ver `estimateLevelsCallUsd`).
// 🔴 Os parâmetros vão EXATOS ao provider (`exactParams`): o atalho comum fixaria `thinking: disabled`.
//
// Fluxos (documentados no plano de publicação):
//   · obra nova nasce PENDENTE (sem v32 e sem níveis); a 1ª avaliação válida entra em vigor e marca o recálculo;
//   · reavaliação válida substitui a em vigor (a anterior fica no histórico, `is_current = false`);
//   · avaliação inválida é registrada e NÃO derruba a em vigor (a obra pendente continua pendente).

import { createHash, randomUUID } from "node:crypto"
import type Anthropic from "@anthropic-ai/sdk"
import { createAdminClient } from "@/lib/supabase/admin"
import { WORK_EVIDENCE_SELECT, assembleWorkEvaluationEvidence } from "@/server/evaluation/work-evidence"
import type { EvidenceWorkRow, NoReviewsReason } from "@/server/evaluation/work-evidence"
import { PRODUCTION_VARIANT, buildUserPrompt, comApendiceDeArte, prepareReviews } from "@/lib/ai-evaluation/service"
import { MontagemNiveisError, montarMensagemNiveis } from "@/lib/ai-evaluation/niveis/mensagem"
import { NIVEIS_TETO_AVULSO_USD, custoAproximadoAvulso, custoDoUso, custoEsperado, custoMaximoGarantido, parametrosDosNiveis } from "@/lib/ai-evaluation/niveis/pedido"
import type { CapaAnexada } from "@/lib/ai-evaluation/niveis/pedido"
import { conferirResultado } from "@/lib/ai-evaluation/niveis/resposta"
import type { MensagemDaApi } from "@/lib/ai-evaluation/niveis/resposta"
import { NIVEIS_PROMPT_VERSION, niveisConfiguracaoUsada } from "@/lib/ai-evaluation/niveis/config"
import { buildLevelEvaluationRows } from "@/lib/attributes/level-evaluation-rows"
import { adultByLevel } from "@/lib/attributes/levels"
import { createLoggedMessage, getAnthropicClient } from "@/lib/ai/anthropic-client"
import { fetchCoverForModelWithStatus } from "@/lib/server/covers/fetch-cover-for-model"
import { markRecalcPending } from "@/server/recalc/queue"

type Admin = ReturnType<typeof createAdminClient>

export const LEVELS_APP_FLAG = "NIVEIS_AVALIAR_NO_APP"
export const LEVELS_APP_DISABLED_MESSAGE =
  "A avaliação em níveis pelo app ainda está desligada. Por enquanto as obras são avaliadas pelo avaliador B em lote."

export function isLevelsAppEvaluationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[LEVELS_APP_FLAG] === "ligado"
}

/** Custo de UMA chamada direta (sem o desconto do lote), pelas fórmulas do avaliador validado. */
export function estimateLevelsCallUsd(caracteres: number, comCapa: boolean) {
  return {
    esperado: custoEsperado(caracteres, comCapa, { lote: false }),
    maximo: custoMaximoGarantido(caracteres, comCapa, { lote: false }),
  }
}

/**
 * O custo que o botão da ficha mostra e o teto que o clique confirma (um clique só, decisão da curadora, 31/12/2026). Sai
 * daqui, o único arquivo do app que importa o pedido dos Níveis; a página o entrega ao cartão.
 */
export function levelsAppEvaluationCost(): { approxUsd: number; ceilingUsd: number } {
  return { approxUsd: custoAproximadoAvulso(), ceilingUsd: NIVEIS_TETO_AVULSO_USD }
}

export type EvaluateLevelsOutcome =
  | { kind: "disabled"; message: string }
  | { kind: "error"; error: string }
  | { kind: "needs_review_confirmation"; noReviewsReason: NoReviewsReason | null }
  | { kind: "needs_cost_confirmation"; expectedUsd: number; maxUsd: number; reviewsRead: number }
  | { kind: "done"; evaluationId: string; situation: "valida" | "valida_convencao_arte" | "invalida"; problems: string[]; costUsd: number; becameCurrent: boolean }

export interface EvaluateLevelsDeps {
  supabase: Admin
  /** Chama o provider com os parâmetros EXATOS e devolve a mensagem da API. */
  callProvider: (params: ReturnType<typeof parametrosDosNiveis>, workId: string) => Promise<MensagemDaApi>
  loadCover: (url: string) => Promise<CapaAnexada | null>
  now: () => Date
}

const defaultDeps = (given: Partial<EvaluateLevelsDeps> = {}): EvaluateLevelsDeps => ({
  supabase: given.supabase ?? createAdminClient(),
  callProvider: given.callProvider ?? (async (params, workId) => {
    const { message } = await createLoggedMessage(
      getAnthropicClient({ maxRetries: 3 }),
      params as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming,
      { operation: "attribute_levels", promptVersion: NIVEIS_PROMPT_VERSION, workId, exactParams: true },
    )
    return message as unknown as MensagemDaApi
  }),
  loadCover: given.loadCover ?? (async (url) => {
    const r = await fetchCoverForModelWithStatus(url)
    return r.image ? { mediaType: r.image.mediaType, data: r.image.data } : null
  }),
  now: given.now ?? (() => new Date()),
})

const sha = (s: string) => createHash("sha256").update(s).digest("hex")

/**
 * Avalia os níveis de UMA obra. Quem chama já passou pelo gate de papel (a action). `confirmedMaxUsd` é o
 * teto que a curadora viu e aceitou: sem ele (ou abaixo do máximo garantido) devolve a pergunta de custo.
 */
export async function evaluateWorkLevels(
  workId: string,
  opts: { proceedWithoutReviews?: boolean; confirmedMaxUsd?: number } = {},
  depsIn?: Partial<EvaluateLevelsDeps>,
  env: Record<string, string | undefined> = process.env,
): Promise<EvaluateLevelsOutcome> {
  // 🔴 Desligada: recusa ANTES de raspar, ler ou gastar.
  if (!isLevelsAppEvaluationEnabled(env)) return { kind: "disabled", message: LEVELS_APP_DISABLED_MESSAGE }
  const deps = defaultDeps(depsIn)
  const { supabase } = deps

  const { data: work, error } = await supabase.from("works").select(WORK_EVIDENCE_SELECT).eq("id", workId).single()
  if (error || !work) return { kind: "error", error: "Obra não encontrada" }
  const row = work as unknown as EvidenceWorkRow
  // 🔴 `skipPaidEnrichment`: a evidência é montada JÁ na pergunta de custo (1ª chamada, antes da confirmação). As
  // reviews frescas são gravadas (acumulativo, como a coleta aprovada), mas o resumo e o digest — chamadas pagas —
  // não disparam daqui: nenhuma chamada paga sai sem a curadora ter confirmado o custo.
  const ev = await assembleWorkEvaluationEvidence(supabase, row, { skipPaidEnrichment: true })
  if (ev.effectiveSourcedReviews.length === 0 && !opts.proceedWithoutReviews) {
    return { kind: "needs_review_confirmation", noReviewsReason: ev.noReviewsReason }
  }

  const duasVersoes = row.edition_state === "mixed"
  const r18Only = row.edition_state === "r18_only"
  // Capa: a regra do congelamento validado (scripts/niveis/congelar-capas-catalogo.ts), pela MESMA função
  // (`fetchCoverForModelWithStatus`). Sem URL, host fora da lista, grande demais ou falha de download ⇒ a obra vai
  // SEM imagem e sem a frase da capa (241 das 886 validadas foram assim). Nenhuma capa alternativa.
  let capa: CapaAnexada | null = null
  if (ev.coverUrl) {
    try {
      capa = await deps.loadCover(ev.coverUrl)
    } catch {
      capa = null
    }
  }

  // O prompt-base da v32 sai do MESMO caminho de produção (apêndice de Arte + reviews preparadas), sem chamar a v32.
  const req = comApendiceDeArte(ev.request)
  const promptV32 = buildUserPrompt(req, prepareReviews(req), PRODUCTION_VARIANT)
  let montagem: ReturnType<typeof montarMensagemNiveis>
  try {
    montagem = montarMensagemNiveis({
    promptV32,
    titulo: row.title,
    tags: ev.tagNames,
    tagsInferidas: ev.inferredTagNames,
    contentRatings: ev.contentRatings ?? [],
    duasVersoes,
    r18Only,
    capaAnexada: capa != null,
  })
  } catch (e) {
    // A evidência saiu de um formato que a montagem validada não reconhece: nada é enviado nem cobrado.
    if (e instanceof MontagemNiveisError) return { kind: "error", error: `montagem da mensagem: ${e.message}` }
    throw e
  }
  const params = parametrosDosNiveis(montagem.mensagem, capa)

  const custo = estimateLevelsCallUsd(montagem.mensagem.length, capa != null)
  if (opts.confirmedMaxUsd == null || opts.confirmedMaxUsd < custo.maximo) {
    return { kind: "needs_cost_confirmation", expectedUsd: custo.esperado, maxUsd: custo.maximo, reviewsRead: ev.effectiveSourcedReviews.length }
  }

  const mensagem = await deps.callProvider(params, workId)
  const conf = conferirResultado({ tipo: "succeeded", mensagem }, { duasVersoes })
  const valida = conf.situacao !== "invalida"
  const agora = deps.now().toISOString()
  const id = randomUUID()
  const cfg = niveisConfiguracaoUsada({ lote: false })
  const custoUsd = custoDoUso(mensagem.usage, { lote: false })
  const linhas = buildLevelEvaluationRows(conf, {
    id,
    workId,
    isCurrent: valida,
    duasVersoes,
    config: cfg,
    messageSha256: sha(montagem.mensagem),
    evidenceSha256: sha(promptV32),
    coverSha256: capa ? sha(capa.data) : null,
    // A evidência é a do momento da chamada: busca ao vivo ∪ reviews persistidas.
    evidenceAsOf: agora,
    evidenceSource: "app: busca ao vivo + work_reviews",
    evidenceFlags: [],
    evaluatedAt: agora,
    evaluatedAtSource: "chamada",
    originRun: "app",
    batchId: null,
    customId: null,
    costUsd: custoUsd,
  })

  // Grava fora de vigor primeiro; a troca da em vigor vem por último (o índice único admite uma por obra).
  const ins = await supabase.from("attribute_level_evaluations").insert({ ...linhas.evaluation, is_current: false }).select("id")
  if (ins.error) return { kind: "error", error: `avaliação: ${ins.error.message}` }
  if (valida) {
    const nv = await supabase.from("work_attribute_levels").insert(linhas.levels).select("work_id")
    if (nv.error) return { kind: "error", error: `níveis: ${nv.error.message}` }
    if ((nv.data ?? []).length !== linhas.levels.length) return { kind: "error", error: "níveis: o banco aceitou menos linhas que as enviadas" }
    const off = await supabase.from("attribute_level_evaluations").update({ is_current: false }).eq("work_id", workId).eq("is_current", true)
    if (off.error) return { kind: "error", error: `troca da avaliação em vigor: ${off.error.message}` }
    const on = await supabase.from("attribute_level_evaluations").update({ is_current: true }).eq("id", id)
    if (on.error) return { kind: "error", error: `troca da avaliação em vigor: ${on.error.message}` }
    const adulto = await supabase.from("works").update({ adult_by_level: adultByLevel(linhas.workLevels, row.edition_state) }).eq("id", workId)
    if (adulto.error) return { kind: "error", error: `adult_by_level: ${adulto.error.message}` }
    await markRecalcPending("evaluateWorkLevels")
  }
  return { kind: "done", evaluationId: id, situation: conf.situacao, problems: conf.problemas, costUsd: custoUsd, becameCurrent: valida }
}
