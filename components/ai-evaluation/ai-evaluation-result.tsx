"use client"

import { useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { ChevronRight, Undo2 } from "lucide-react"
import { CRITERIA_INFO } from "@/lib/constants/criteria"
import { getCoverImageSrc } from "@/lib/image-proxy"
import { Button } from "@/components/ui/button"
import { cn, titleToSlug } from "@/lib/utils"
import {
  NO_REVIEWS_REASON_LABEL,
  NO_REVIEWS_REASON_CTA,
  isNoReviewsReason,
} from "@/lib/ai-evaluation/no-reviews"
import type { NoReviewsReason } from "@/lib/ai-evaluation/no-reviews"
import { describeCrossRuler, formatRuler } from "@/lib/ai-evaluation/confidence-ruler"
import { confidenceTextClass } from "@/lib/ai-evaluation/confidence-tone"
import { describeResultRow } from "@/lib/ai-evaluation/applied-scores"
import type { AppliedScores } from "@/lib/ai-evaluation/applied-scores"
import { UndoEvaluationDialog } from "@/components/ai-evaluation/undo-evaluation-dialog"
import type { AiEvaluation } from "@/types/domain"

/**
 * O resultado de uma avaliação de IA que JÁ ENTROU (migration 231): "antes → agora" por critério,
 * com a justificativa nova, e "Desfazer esta avaliação".
 *
 * 🔴 Era o formulário de revisão ("antiga ou nova" por critério, com "Salvar"). Decidido pela
 * curadora em 05/12/2026: a escolha por critério sai (mudava nota em 23 de 1.376 avaliações e
 * misturava avaliações na mesma obra sem dizer por quê). Errou num critério? "Corrigir a nota",
 * com motivo, na página da obra. Errou tudo? "Desfazer esta avaliação".
 *
 * ⚠️ "Agora" é a nota que VALE, lida do banco depois de a avaliação entrar — não a sugestão. Em
 * critério corrigido pela curadoria ou com nota manual, as duas diferem, e a linha diz quem manteve.
 */

// O texto anterior dizia o CONTRÁRIO do que os dados mostram: afirmava que a
// confiança reflete "a consistência da evidência, NÃO a quantidade de reviews".
// Medido em 2026-07-24 sobre 2.178 avaliações, a relação com a QUANTIDADE é
// monotônica (0 reviews → 0,651 · 1-5 → 0,751 · 6-15 → 0,792 · 16-30 → 0,802 ·
// 31-60 → 0,812 · 61+ → 0,839; rho 0,44 com reviews substantivas), e a relação
// com acerto é nula (rho −0,078 com a correção humana — teste sem poder, porque
// só 0,1–4% dos critérios são editados). Ver lib/ai-evaluation/confidence-ruler.ts.
const CONFIDENCE_TOOLTIP =
  "Confiança declarada pela IA nesta avaliação (0–100%). Medido no nosso corpus: acompanha o VOLUME DE EVIDÊNCIA que chegou ao prompt (sem reviews ≈ 65%; com 61+ reviews ≈ 84%) — não mede se a nota está certa. Não é comparável entre modelos: cada um tem um teto próprio."

/** Confiança + justificativas da avaliação que respaldava as notas de ANTES.
 *  Vem de `triggerAiEvaluation`. Null quando nenhuma nota anterior veio de IA. */
export interface CurrentEvaluationMeta {
  confidence: number | null
  /** Procedência da confiança de antes. Sem ela a tela compara réguas diferentes
   *  em silêncio — ver `lib/ai-evaluation/confidence-ruler.ts`. */
  modelName: string | null
  promptVersion: string | null
  evaluatedAt: string | null
  justifications: Record<string, string>
}

interface AiEvaluationResultProps {
  evaluation: AiEvaluation
  workId: string
  workTitle: string
  coverUrl?: string | null
  /** Notas de antes da avaliação. */
  currentScores?: Record<string, number>
  /** A avaliação que respaldava as notas de antes (para onde "Desfazer" volta). */
  currentEvaluation?: CurrentEvaluationMeta | null
  /** Notas que valem agora, lidas do banco depois de a avaliação entrar. */
  appliedScores?: AppliedScores
  /** Depois de desfazer: quem abriu fecha a tela e atualiza a página. */
  onUndone?: () => void
}

function getNoReviewsReason(rawResponse: unknown): NoReviewsReason | null {
  if (typeof rawResponse !== "object" || rawResponse === null) return null
  const ctx = (rawResponse as Record<string, unknown>).evaluationContext
  if (typeof ctx !== "object" || ctx === null) return null
  const value = (ctx as Record<string, unknown>).noReviewsReason
  return isNoReviewsReason(value) ? value : null
}

type ReviewUsageState =
  | { kind: "unavailable" } // sem reviews externas para essa obra
  | { kind: "declined"; available: number }    // reviews disponíveis mas modelo não citou nenhuma
  | { kind: "used"; count: number; available: number }

// `confidenceTextClass` mora em `lib/ai-evaluation/confidence-tone.ts` — ver lá.

/** "2026-06-08" → "08/06". Só dia/mês: a coluna do botão é estreita e o ano só
 *  importa quando a avaliação é de outro ano — aí o rótulo cai pra dd/mm/aa. */
function formatShortDate(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    ...(sameYear ? {} : { year: "2-digit" }),
  })
}

function getReviewUsage(rawResponse: unknown): ReviewUsageState {
  if (typeof rawResponse !== "object" || rawResponse === null) {
    return { kind: "unavailable" }
  }

  const raw = rawResponse as Record<string, unknown>
  const audit = raw.reviewAudit
  if (typeof audit !== "object" || audit === null) {
    return { kind: "unavailable" }
  }

  const reviewAudit = audit as Record<string, unknown>
  const usedReviewIds = Array.isArray(reviewAudit.usedReviewIds) ? reviewAudit.usedReviewIds : []
  const expectedIds = Array.isArray(reviewAudit.expectedReviewIds) ? reviewAudit.expectedReviewIds : []
  // expectedReviewIds = todas as reviews enviadas pro prompt (R1..Rn).
  // Fallback pra contar via evaluationContext.sourcedReviews quando não tem.
  let available = expectedIds.length
  if (!available) {
    const ctx = (raw.evaluationContext ?? {}) as { sourcedReviews?: unknown[]; legacyReviews?: unknown[] }
    available =
      (Array.isArray(ctx.sourcedReviews) ? ctx.sourcedReviews.length : 0) +
      (Array.isArray(ctx.legacyReviews) ? ctx.legacyReviews.length : 0)
  }

  if (reviewAudit.required !== true) {
    return { kind: "unavailable" }
  }
  if (usedReviewIds.length === 0) {
    return { kind: "declined", available }
  }
  return { kind: "used", count: usedReviewIds.length, available }
}

interface EvaluationContextDebug {
  title?: string
  synopsis?: string | null
  synopsisIsManual?: boolean
  synopsisOmittedFromPrompt?: boolean
  genres?: string[]
  tagsGrouped?: Array<{ group: string | null; names: string[] }>
  externalContext?: string[]
  sourcedReviews?: Array<{
    id: string
    source: string
    sourceTitle: string
    matchScore: number
    text: string
    userRating?: number
  }>
  legacyReviews?: Array<{ id: string; text: string }>
  r19Detected?: boolean
}

function getEvaluationContext(rawResponse: unknown): EvaluationContextDebug | null {
  if (typeof rawResponse !== "object" || rawResponse === null) return null
  const ctx = (rawResponse as Record<string, unknown>).evaluationContext
  if (typeof ctx !== "object" || ctx === null) return null
  return ctx as EvaluationContextDebug
}

export function AiEvaluationResult({
  evaluation,
  workId,
  workTitle,
  coverUrl,
  currentScores,
  currentEvaluation,
  appliedScores,
  onUndone,
}: AiEvaluationResultProps) {
  const [showDebug, setShowDebug] = useState(false)
  const [coverFailed, setCoverFailed] = useState(false)
  const [undoOpen, setUndoOpen] = useState(false)
  const reviewUsage = getReviewUsage(evaluation.raw_response)
  const debugContext = getEvaluationContext(evaluation.raw_response)
  const noReviewsReason = getNoReviewsReason(evaluation.raw_response)

  // Contagens pros chips do cabeçalho de "Dados usados na avaliação".
  const debugCounts = debugContext
    ? {
        genres: debugContext.genres?.length ?? 0,
        tags: (debugContext.tagsGrouped ?? []).reduce((acc, g) => acc + g.names.length, 0),
        reviews:
          (debugContext.sourcedReviews?.length ?? 0) + (debugContext.legacyReviews?.length ?? 0),
      }
    : null

  const rows = (evaluation.ai_evaluation_scores ?? []).map((s) => ({
    slug: s.criterion_slug,
    justification: s.justification,
    ...describeResultRow({
      suggested: s.suggested_score,
      before: currentScores?.[s.criterion_slug],
      applied: appliedScores?.[s.criterion_slug],
    }),
  }))
  const hasBefore = rows.some((r) => r.before != null)
  const changed = rows.filter((r) => r.changed && r.before != null)
  // Média do |delta|, não do delta com sinal: com +2 e −2 a média assinada dá 0.0 e a frase
  // diria que quase nada mudou enquanto duas notas se mexeram.
  const avgAbsDelta =
    changed.length > 0
      ? changed.reduce((acc, r) => acc + Math.abs((r.now ?? 0) - (r.before ?? 0)), 0) / changed.length
      : 0
  const kept = rows.filter((r) => r.keptBy != null)

  // Non-null só quando as duas confianças vieram de configs DIFERENTES. Mesma régua ⇒ comparar
  // é legítimo e nada disto aparece (senão o aviso viraria ruído permanente).
  const crossRuler = describeCrossRuler(
    currentEvaluation
      ? {
          confidence: currentEvaluation.confidence,
          modelName: currentEvaluation.modelName,
          promptVersion: currentEvaluation.promptVersion,
        }
      : null,
    { modelName: evaluation.model_name, promptVersion: evaluation.prompt_version },
  )
  const beforeRulerLabel = formatRuler({
    modelName: currentEvaluation?.modelName ?? null,
    promptVersion: currentEvaluation?.promptVersion ?? null,
  })
  const beforeRulerDate = formatShortDate(currentEvaluation?.evaluatedAt ?? null)

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-[96px_1fr]">
        <div className="relative h-36 w-24 overflow-hidden rounded-md border bg-muted">
          {coverUrl && !coverFailed ? (
            <Image
              src={getCoverImageSrc(coverUrl)}
              alt={`Capa de ${workTitle}`}
              fill
              sizes="96px"
              unoptimized
              className="h-full w-full object-cover"
              onError={() => setCoverFailed(true)}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center px-2 text-center text-xs text-muted-foreground">
              Sem capa
            </div>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {evaluation.confidence != null && (
              <span
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums",
                  confidenceTextClass(evaluation.confidence),
                )}
                title={CONFIDENCE_TOOLTIP}
              >
                Confiança {Math.round(evaluation.confidence * 100)}%
              </span>
            )}
            {currentEvaluation?.confidence != null && (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                antes: {Math.round(currentEvaluation.confidence * 100)}%
                {beforeRulerLabel || beforeRulerDate
                  ? ` (${[beforeRulerLabel, beforeRulerDate].filter(Boolean).join(" · ")})`
                  : ""}
              </span>
            )}
          </div>

          {crossRuler && (
            <p className="rounded-md bg-sky-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
              <span className="font-semibold text-foreground">
                Réguas diferentes — não compare as duas confianças.
              </span>{" "}
              Vieram de configs diferentes
              {crossRuler.currentLabel && crossRuler.suggestedLabel
                ? ` (${crossRuler.currentLabel} → ${crossRuler.suggestedLabel})`
                : ""}
              , com tetos diferentes. Confiança mede{" "}
              <span className="font-medium text-foreground">quanta evidência o modelo teve</span>,
              não se a nota está certa.
            </p>
          )}

          <p className="text-[11px] tabular-nums text-muted-foreground">
            {hasBefore ? (
              changed.length === 0 ? (
                <>As notas entraram e nenhuma mudou.</>
              ) : (
                <>
                  As notas entraram:{" "}
                  <span className="font-medium text-foreground">
                    {changed.length} de {rows.length}
                  </span>{" "}
                  {changed.length === 1 ? "mudou" : "mudaram"} · variação média{" "}
                  <span className="font-medium text-foreground">{avgAbsDelta.toFixed(1)}</span>
                </>
              )
            ) : (
              <>Primeira avaliação da obra: as notas entraram.</>
            )}
            {kept.length > 0 && (
              <>
                {" "}
                {kept.length === 1 ? "Uma nota ficou" : `${kept.length} notas ficaram`} como estava
                {kept.length === 1 ? "" : "m"} (correção da curadoria ou nota manual).
              </>
            )}
          </p>

          {evaluation.summary && <p>{evaluation.summary}</p>}
          {reviewUsage.kind === "unavailable" && noReviewsReason && (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Motivo:</span>{" "}
              {NO_REVIEWS_REASON_LABEL[noReviewsReason]}.{" "}
              {NO_REVIEWS_REASON_CTA[noReviewsReason] && (
                <Link
                  href={`/catalog/${titleToSlug(workTitle)}#external-sources`}
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {NO_REVIEWS_REASON_CTA[noReviewsReason]}
                </Link>
              )}
            </p>
          )}
        </div>
      </div>

      {debugContext && (
        <details
          open={showDebug}
          onToggle={(e) => setShowDebug((e.target as HTMLDetailsElement).open)}
          className="group overflow-hidden rounded-lg border border-border/70 border-l-2 border-l-sky-400/50 bg-muted/20 text-xs [&_summary::-webkit-details-marker]:hidden"
        >
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 hover:bg-muted/40">
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
            <span className="text-sm leading-none">📋</span>
            <span className="whitespace-nowrap text-[13px] font-medium text-foreground/90">
              Dados usados na avaliação
            </span>
            {debugCounts && (
              <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
                {debugCounts.genres > 0 && (
                  <span className="whitespace-nowrap rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {debugCounts.genres} gêneros
                  </span>
                )}
                {debugCounts.tags > 0 && (
                  <span className="whitespace-nowrap rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {debugCounts.tags} tags
                  </span>
                )}
                {debugCounts.reviews > 0 && (
                  <span className="whitespace-nowrap rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {debugCounts.reviews} reviews
                  </span>
                )}
              </span>
            )}
          </summary>
          <div className="space-y-3 border-t border-border/60 px-3 pb-3 pt-3 text-foreground">
            {debugContext.title && (
              <div>
                <p className="font-semibold">Título</p>
                <p className="text-muted-foreground">{debugContext.title}</p>
              </div>
            )}
            {debugContext.synopsis != null && (
              <div>
                <p className="font-semibold">
                  Sinopse{" "}
                  <span
                    className={
                      // Fundo em alfa + `ring-1`: fundo claro fixo saía branco no tema
                      // escuro, e `border-<cor>` não pinta (ver `confidence-tone.ts`).
                      "ml-1 rounded-full ring-1 px-1.5 py-0.5 text-[11px] font-medium " +
                      (debugContext.synopsisIsManual
                        ? "ring-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "ring-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-400")
                    }
                  >
                    {debugContext.synopsisIsManual ? "manual" : "auto/externa"}
                  </span>
                  {debugContext.synopsisOmittedFromPrompt && (
                    <span className="ml-2 text-[11px] font-normal text-amber-700">
                      (omitida do prompt — usando [C1]…[Cn])
                    </span>
                  )}
                </p>
                <p className="whitespace-pre-wrap text-muted-foreground">
                  {debugContext.synopsis || "(vazia)"}
                </p>
              </div>
            )}
            {debugContext.genres && debugContext.genres.length > 0 && (
              <div>
                <p className="font-semibold">Gêneros ({debugContext.genres.length})</p>
                <p className="text-muted-foreground">{debugContext.genres.join(", ")}</p>
              </div>
            )}
            {debugContext.tagsGrouped && debugContext.tagsGrouped.length > 0 && (
              <div>
                <p className="font-semibold">
                  Tags por grupo (
                  {debugContext.tagsGrouped.reduce((acc, g) => acc + g.names.length, 0)})
                </p>
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  {debugContext.tagsGrouped.map((g, i) => (
                    <li key={i}>
                      <span className="font-medium text-foreground">{g.group ?? "(sem grupo)"}:</span>{" "}
                      {g.names.join(", ")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {debugContext.externalContext && debugContext.externalContext.length > 0 && (
              <div>
                <p className="font-semibold">
                  Contexto externo ({debugContext.externalContext.length})
                </p>
                <ul className="mt-1 space-y-2 text-muted-foreground">
                  {debugContext.externalContext.map((c, i) => (
                    <li key={i} className="whitespace-pre-wrap">
                      <span className="font-medium text-foreground">[C{i + 1}]</span> {c}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {debugContext.sourcedReviews && debugContext.sourcedReviews.length > 0 && (
              <div>
                <p className="font-semibold">
                  Reviews externas ({debugContext.sourcedReviews.length})
                </p>
                <ul className="mt-1 space-y-2 text-muted-foreground">
                  {debugContext.sourcedReviews.map((r) => (
                    <li key={r.id} className="whitespace-pre-wrap">
                      <span className="font-medium text-foreground">[{r.id}]</span>{" "}
                      <span className="text-[11px]">
                        ({r.source}, match {Math.round(r.matchScore * 100)}%
                        {r.userRating != null ? `, nota: ${r.userRating}/10` : ""}
                        , &ldquo;{r.sourceTitle}&rdquo;)
                      </span>
                      <br />
                      {r.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {debugContext.legacyReviews && debugContext.legacyReviews.length > 0 && (
              <div>
                <p className="font-semibold">
                  Reviews (legado) ({debugContext.legacyReviews.length})
                </p>
                <ul className="mt-1 space-y-2 text-muted-foreground">
                  {debugContext.legacyReviews.map((r) => (
                    <li key={r.id} className="whitespace-pre-wrap">
                      <span className="font-medium text-foreground">[{r.id}]</span> {r.text}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {debugContext.r19Detected && (
              <p className="text-amber-700">⚠️ Marcador R19 detectado nas evidências.</p>
            )}
          </div>
        </details>
      )}

      <div className="space-y-3">
        {rows.map((r) => {
          const info = CRITERIA_INFO[r.slug]
          return (
            <div key={r.slug} className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {info?.emoji} {info?.name ?? r.slug}
                </span>
                <span className="font-mono text-sm tabular-nums">
                  {r.before != null && r.changed && (
                    <>
                      <span className="text-muted-foreground line-through">{r.before.toFixed(1)}</span>
                      <span className="mx-1.5 text-muted-foreground">→</span>
                    </>
                  )}
                  <span className="text-base font-bold">{r.now != null ? r.now.toFixed(1) : "–"}</span>
                </span>
              </div>
              {r.keptBy && (
                <p className="text-xs text-muted-foreground">
                  {r.keptBy === "curadoria" ? "Correção da curadoria mantida" : "Nota manual mantida"}
                  {r.suggested != null ? ` · a IA sugeriu ${r.suggested.toFixed(1)}` : ""}
                </p>
              )}
              {r.justification && (
                <p className="text-xs text-muted-foreground">{r.justification}</p>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-xs text-muted-foreground">
          Um critério errado? Use &ldquo;Corrigir a nota&rdquo; na página da obra.
        </p>
        <Button variant="outline" size="sm" onClick={() => setUndoOpen(true)}>
          <Undo2 className="h-3.5 w-3.5" />
          Desfazer esta avaliação
        </Button>
      </div>

      <UndoEvaluationDialog
        open={undoOpen}
        onOpenChange={setUndoOpen}
        workId={workId}
        workTitle={workTitle}
        evaluationId={evaluation.id}
        previous={currentEvaluation?.evaluatedAt ? { evaluatedAt: currentEvaluation.evaluatedAt } : null}
        onUndone={onUndone}
      />
    </div>
  )
}
