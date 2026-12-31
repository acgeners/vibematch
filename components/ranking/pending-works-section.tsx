"use client"

import Link from "next/link"
import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { CoverImage } from "@/components/ui/cover-image"
import { PublicationStatusBadge } from "@/components/ui/status-badge"
import { cn } from "@/lib/utils"

/**
 * As obras com avaliação dos atributos PENDENTE no Ranking (alternativa B, 30/12/2026): acessíveis, mas
 * FORA da lista ordenada pela Nota Prevista — elas não têm Prevista nem Chance, e misturá-las ali seria
 * comparar previsões incompatíveis. Recolhida por padrão, com o número no título; ordem pelo Alinhamento e
 * pela média externa. Os filtros de status, gêneros, tags e conteúdo valem igual; os de Prevista/Chance,
 * não (elas não têm esses números).
 */
export interface PendingWorkRow {
  workId: string
  title: string
  coverUrls: string[]
  publicationStatusId: number | null
  personalFitPercentile: number | null
  platformAvg: number | null
  personalStatusSymbol: string | null
  personalStatus: string
}

const PASSO = 50

export function PendingWorksSection({ rows }: { rows: PendingWorkRow[] }) {
  const [aberta, setAberta] = useState(false)
  const [limite, setLimite] = useState(PASSO)
  if (!rows.length) return null
  return (
    <section className="rounded-lg border border-border/60 bg-card/40">
      <button
        type="button"
        onClick={() => setAberta((v) => !v)}
        aria-expanded={aberta}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span>
          <span className="text-sm font-semibold text-foreground">Avaliação pendente ({rows.length})</span>
          <span className="ml-2 text-xs text-muted-foreground">
            sem Nota Prevista nem Chance até a avaliação nova dos atributos · ordenadas pelo Alinhamento
          </span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", aberta && "rotate-180")} />
      </button>
      {aberta && (
        <div className="border-t border-border/50">
          <ul className="divide-y divide-border/40">
            {rows.slice(0, limite).map((r) => (
              <li key={r.workId} className="flex items-center gap-3 px-4 py-2">
                <CoverImage urls={r.coverUrls} alt="" className="h-12 w-9 shrink-0 rounded object-cover" />
                <Link href={`/catalog/${r.workId}`} className="min-w-0 flex-1 truncate text-sm font-medium text-foreground hover:underline">
                  {r.title}
                </Link>
                <PublicationStatusBadge statusId={r.publicationStatusId} />
                <span className="w-24 shrink-0 text-right text-xs text-muted-foreground" title="Alinhamento (tags que você ama e evita)">
                  {r.personalFitPercentile != null ? `Alinh. ${Math.round(r.personalFitPercentile)}` : "Alinh. —"}
                </span>
                <span className="w-20 shrink-0 text-right text-xs text-muted-foreground" title="Média externa">
                  {r.platformAvg != null ? r.platformAvg.toFixed(1).replace(".", ",") : "—"}
                </span>
              </li>
            ))}
          </ul>
          {rows.length > limite && (
            <div className="px-4 py-2.5">
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setLimite((n) => n + PASSO)}>
                Mostrar mais {Math.min(PASSO, rows.length - limite)}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
