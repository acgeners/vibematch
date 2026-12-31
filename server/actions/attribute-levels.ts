"use server"

// A porta do app para a avaliação em NÍVEIS (configuração B) — só a curadoria, e só com a flag ligada
// (`NIVEIS_AVALIAR_NO_APP=ligado`; ver `server/attributes/evaluate-levels.ts`).

import { revalidatePath } from "next/cache"
import { ensureAdmin } from "@/server/queries/current-user"
import { evaluateWorkLevels } from "@/server/attributes/evaluate-levels"
import type { EvaluateLevelsOutcome } from "@/server/attributes/evaluate-levels"

export async function evaluateWorkLevelsAction(
  workId: string,
  opts: { proceedWithoutReviews?: boolean; confirmedMaxUsd?: number } = {},
): Promise<EvaluateLevelsOutcome> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { kind: "error", error: gate.error }
  if (!workId) return { kind: "error", error: "Obra inválida." }
  const r = await evaluateWorkLevels(workId, {
    proceedWithoutReviews: opts.proceedWithoutReviews === true,
    confirmedMaxUsd: typeof opts.confirmedMaxUsd === "number" && Number.isFinite(opts.confirmedMaxUsd) ? opts.confirmedMaxUsd : undefined,
  })
  if (r.kind === "done") revalidatePath(`/catalog/${workId}`)
  return r
}
