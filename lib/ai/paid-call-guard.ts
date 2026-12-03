import "server-only"
import { isLocalSupabaseUrl } from "@/lib/db-target"
import { OVERRIDE_ENV, decidePaidCloudCall, normalizeOverride, probeGit, readFlyBuild } from "./code-provenance"
import type { CodeProvenance } from "./code-provenance"

/**
 * A guarda de chamada paga, fora do cliente da Anthropic.
 *
 * Mora aqui, e não em `anthropic-client.ts`, porque ela vale para TODO provedor pago: a chamada de
 * embeddings da OpenAI (`lib/ml/embeddings.ts`) também cobra, e até 12/2026 ela fazia `fetch`
 * direto, sem passar por guarda nenhuma — era a única chamada paga que escapava. Importar o
 * cliente da Anthropic só para ler esta função levaria o SDK junto para um módulo que não o usa.
 *
 * `anthropic-client.ts` reexporta os dois nomes: quem já importava de lá segue funcionando.
 */

/** Chamada paga recusada pela guarda de código canônico, ANTES do provider (nada foi cobrado). */
export class PaidCallBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PaidCallBlockedError"
  }
}

/**
 * Guarda de código canônico (regra e motivo em lib/ai/code-provenance.ts): fora do Fly e com o
 * banco na NUVEM, só paga a partir de checkout limpo na ponta de `origin/main`, salvo override
 * explícito com motivo. Lança `PaidCallBlockedError`; devolve a proveniência para o log.
 */
export function assertPaidCallAllowed(): CodeProvenance {
  const onFly = Boolean(process.env.FLY_APP_NAME)
  const localDb = isLocalSupabaseUrl()
  const override = normalizeOverride(process.env[OVERRIDE_ENV])
  const decision = decidePaidCloudCall({
    onFly,
    localDb,
    git: !onFly && !localDb ? probeGit() : null,
    override,
    flyBuild: onFly ? readFlyBuild() : null,
  })
  if (!decision.allow) throw new PaidCallBlockedError(decision.message)
  if (decision.basis === "override") {
    const p = decision.provenance
    console.warn(
      `[ai-guard] chamada paga NÃO CANÔNICA liberada por ${OVERRIDE_ENV} ("${p.override_reason}") — ` +
        `${p.branch ?? "(detached)"} @ ${p.sha?.slice(0, 7) ?? "?"} · dirty=${p.dirty} · at_origin_main=${p.at_origin_main} · in_origin_main=${p.in_origin_main}`,
    )
  }
  return decision.provenance
}
