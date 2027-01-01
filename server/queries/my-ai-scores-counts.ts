import "server-only"
import { unstable_cache } from "next/cache"
import { INTEREST_DEFAULT_PERSONAL_IDS } from "@/lib/ai-evaluation/queue-filters"
import { getAlignmentQueueWorks, getSynopsisQueueWorks, getUntrackedWorks } from "@/server/queries/recommendations"
import { getEvalReadSummary, getReadAckSets } from "@/server/queries/ai-eval-read"
import type { ReadQueue } from "@/server/queries/ai-eval-read"
import { filterWorkIdsByInterest } from "@/server/queries/interest-filter"
import { getSessionUserId } from "@/server/queries/current-user"

/**
 * Contagens de "Suas notas de IA" (`/my-ai-scores`), cacheadas por conta e por combinação de filtros.
 *
 * 🔴 A conta é resolvida FORA do `unstable_cache` e passada como argumento a tudo que roda dentro, como orienta o Next
 * (`cookies()` não pode ser lido dentro do cache). As funções de dentro recebem `userId` explícito, nunca a sessão.
 */

export interface RecomendacaoCountArgs {
  pubStatusIds: number[]
  personalStatusIds: number[]
  synopsisQualities: string[]
  iaRkStates: Array<"stale" | "unranked">
  synopsisStates: Array<"stale" | "unpredicted" | "predicted">
  predictionVersions: string[]
  predictionQualities: string[]
  predictionDeltas: string[]
}

export interface RecomendacaoTabCounts {
  iaRk: number
  syn: number
  untracked: number
}

export const RECOMENDACAO_QUEUES: readonly ReadQueue[] = ["veredito", "interesse", "untracked"]

/** O cálculo das três contagens para uma conta explícita — o que roda dentro do cache. */
export async function contarFilasDeRecomendacao(args: RecomendacaoCountArgs, userId: string): Promise<RecomendacaoTabCounts> {
  const [iaRk, syn, untracked, ackSets] = await Promise.all([
    getAlignmentQueueWorks({ states: args.iaRkStates, pubStatusIds: args.pubStatusIds, personalStatusIds: args.personalStatusIds, userId }),
    // MESMO default de status pessoal que a aba Interesse aplica ao abrir (sem escolha explícita, todos MENOS
    // Completed/Dropped/Stalled). Com `personalStatusIds` vazio aqui, o "Interesse (N)" visto das outras abas contava
    // também essas três, e o número mudava ao clicar na aba.
    getSynopsisQueueWorks({
      states: args.synopsisStates,
      pubStatusIds: args.pubStatusIds,
      personalStatusIds: args.personalStatusIds.length === 0 ? INTEREST_DEFAULT_PERSONAL_IDS : args.personalStatusIds,
      synopsisQualities: args.synopsisQualities,
      predictionVersions: args.predictionVersions,
      predictionQualities: args.predictionQualities,
      predictionDeltas: args.predictionDeltas,
      missingManual: args.synopsisQualities.includes("none"),
      countOnly: true,
      userId,
    }),
    getUntrackedWorks({ pubStatusIds: args.pubStatusIds, userId }),
    getReadAckSets(userId),
  ])
  const ackVer = ackSets.get("veredito")!
  const ackInt = ackSets.get("interesse")!
  const ackUn = ackSets.get("untracked")!
  const verIds = iaRk.map((w) => w.id)
  const unIds = untracked.map((w) => w.id)
  // Interesse (manual + Previsão da IA) filtrado uniformemente pós-fetch nas 2 filas cujas queries não filtram por
  // isso (a aba Interesse já filtra internamente).
  const [keepVer, keepUn] = await Promise.all([
    filterWorkIdsByInterest(verIds, args.synopsisQualities, args.predictionQualities, userId),
    filterWorkIdsByInterest(unIds, args.synopsisQualities, args.predictionQualities, userId),
  ])
  return {
    iaRk: verIds.filter((id) => keepVer.has(id) && !ackVer.has(id)).length,
    syn: syn.filter((w) => !ackInt.has(w.id)).length,
    untracked: unIds.filter((id) => keepUn.has(id) && !ackUn.has(id)).length,
  }
}

/**
 * As três contagens das abas, cacheadas 60 s (tag `ai-eval-tab-counts`, a mesma de `/curation/works`). Sem sessão não
 * há contagem; a rota também exige login no middleware.
 */
export async function getRecomendacaoTabCounts(args: RecomendacaoCountArgs): Promise<RecomendacaoTabCounts> {
  const userId = await getSessionUserId()
  if (!userId) return { iaRk: 0, syn: 0, untracked: 0 }
  return unstable_cache(contarFilasDeRecomendacao, ["recomendacao-tab-counts-v3", userId], {
    revalidate: 60,
    tags: ["ai-eval-tab-counts"],
  })(args, userId)
}

/** Estado do "Marcar tudo como lido" das três filas, cacheado pela mesma regra. */
export async function getEvalReadSummaryCached(): Promise<{ allRead: boolean; hasAnyRead: boolean; totalUnread: number }> {
  const userId = await getSessionUserId()
  if (!userId) return { allRead: false, hasAnyRead: false, totalUnread: 0 }
  return unstable_cache((conta: string) => getEvalReadSummary(RECOMENDACAO_QUEUES, conta), ["ai-eval-read-summary-recomendacao-v2", userId], {
    revalidate: 60,
    tags: ["ai-eval-tab-counts"],
  })(userId)
}
