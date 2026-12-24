"use client"

import { useId, useState } from "react"
import { AlertCircle, Lock } from "lucide-react"
import { STATUS_CHIP_BASE, STATUS_TONE } from "@/lib/ui/status-tone"
import { cn } from "@/lib/utils"
import type { ExpectedDiagnosisView } from "@/lib/calculations/expected-diagnosis"

/**
 * "O que impede a Nota Prevista" — painel da página da obra, SÓ para a curadoria (a página só o monta
 * com `isAdmin`). Aparece quando alguma versão está sem Nota Prevista e diz o porquê, com os mesmos
 * donos que decidem a nota (`lib/calculations/expected-diagnosis.ts`).
 *
 * Nasce RECOLHIDO (variante A, aprovada em 23/12/2026): a linha já diz o essencial, o detalhe é longo e
 * a faixa onde ele mora vale nas seis abas.
 *
 * O texto chega pronto do servidor — datas e números não podem divergir entre SSR e hidratação. Aqui
 * só mora o abrir/fechar.
 *
 * ⚠️ Tom `pending` ("falta uma ação sua"), no anel e nos chips de "sem nota". O fundo fica neutro:
 * o pedido foi diferenciar, não chamar atenção.
 */
export function ExpectedBlockersPanel({ view }: { view: ExpectedDiagnosisView }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const twoTargets = view.targets.length > 1

  return (
    <section aria-label="O que impede a Nota Prevista" className={cn("rounded-lg bg-card/20", STATUS_TONE.pending.ring)}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-3.5 py-2.5 text-sm">
        {/* Ícone e título num grupo só: no celular eles quebram juntos (solto, o ícone ficava sozinho numa linha). */}
        <span className="inline-flex min-w-0 items-center gap-2">
          <AlertCircle className={cn("size-4 shrink-0", STATUS_TONE.pending.text)} aria-hidden />
          <strong className={cn("font-semibold", STATUS_TONE.pending.text)}>{view.headline}</strong>
        </span>
        <span className="text-muted-foreground">{view.summary}</span>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-muted-foreground", STATUS_TONE.absent.ring)}>
          <Lock className="size-3" aria-hidden />
          só curadoria
        </span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={bodyId}
          className="ml-auto text-[13px] font-semibold text-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground/80"
        >
          {open ? "Ocultar" : "Ver o que falta"}
        </button>
      </div>

      {open && (
        <div id={bodyId} className="flex flex-col gap-3.5 px-3.5 pb-3.5 text-[13px] leading-relaxed sm:pl-10">
          <div className={cn("grid gap-2.5", twoTargets && "sm:grid-cols-2")}>
            {view.targets.map((t) => (
              <div key={t.label} className="rounded-md bg-background/60 p-2.5 ring-1 ring-border/50">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">{t.label}</span>
                  <span className={cn(STATUS_CHIP_BASE, t.ok ? STATUS_TONE.ok.chip : STATUS_TONE.pending.chip, t.ok && "font-mono")}>
                    {t.scoreText}
                  </span>
                </div>
                {t.lines.map((l) => (
                  <p key={l} className="text-muted-foreground">
                    {l}
                  </p>
                ))}
              </div>
            ))}
          </div>

          {view.proofs && (
            <div>
              <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Por que não foi preenchido sozinho</p>
              <p className="mb-1.5 text-muted-foreground">{view.proofs.intro}</p>
              <ul className="flex flex-col gap-0.5">
                {view.proofs.items.map((p) => (
                  <li key={p.source} className="flex gap-2">
                    <span className="w-3.5 shrink-0 text-center text-muted-foreground/70" aria-hidden>
                      ×
                    </span>
                    <span>
                      <span className="text-foreground">{p.source}</span>
                      <span className="text-muted-foreground"> — {p.text}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Como destravar</p>
            <ol className="flex list-decimal flex-col gap-0.5 pl-5 text-foreground">
              {view.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </section>
  )
}
