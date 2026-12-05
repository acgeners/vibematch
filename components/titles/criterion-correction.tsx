"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  selectedOptionLabel,
} from "@/components/ui/select"
import {
  CORRECTION_REASON_MAX,
  CORRECTION_SCORES,
  correctionError,
} from "@/lib/criteria/correction"
import { correctCriterionScore, retireCriterionCorrection } from "@/server/actions/criterion-corrections"
import { cn } from "@/lib/utils"

const OPCOES = CORRECTION_SCORES.map((n) => ({ value: n.toFixed(1), label: n.toFixed(1) }))

/**
 * "Corrigir a nota" / "Retirar correção" de UM critério, no painel de "Notas por critério".
 * Só aparece para a curadoria (a página decide); a action confere de novo.
 *
 * ⚠️ O texto do motivo NÃO tem `maxLength`: o atributo corta o que se cola, em silêncio. O excesso
 * aparece em vermelho e o botão desabilita, como no pedido de curadoria do leitor.
 */
export function CriterionCorrection({
  workId,
  slug,
  aiSuggested,
  currentScore,
  corrected,
  restoreTo,
  blockedReason,
}: {
  workId: string
  slug: string
  /** A sugestão da avaliação mais recente, a mesma do "a IA sugeria X". */
  aiSuggested: number | null
  currentScore: number | null
  /** Há correção ativa neste critério. */
  corrected: boolean
  /** A nota que volta ao retirar (a da IA com o limite de hoje). */
  restoreTo: number | null
  /** Por que não se corrige por aqui (obra mixed, critério sem nota da IA), ou null. */
  blockedReason: string | null
}) {
  const router = useRouter()
  const [aberto, setAberto] = useState(false)
  const [nota, setNota] = useState<string>((currentScore ?? aiSuggested ?? 5).toFixed(1))
  const [motivo, setMotivo] = useState("")
  const [erro, setErro] = useState<string | null>(null)
  const [pendente, startTransition] = useTransition()

  if (!corrected && blockedReason) {
    return <p className="text-[11px] leading-relaxed text-muted-foreground">{blockedReason}</p>
  }

  const fechar = () => {
    setAberto(false)
    setErro(null)
    setMotivo("")
  }

  const excedeu = motivo.trim().length > CORRECTION_REASON_MAX

  if (!aberto) {
    return (
      <div>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => setAberto(true)}>
          {corrected ? "Retirar correção" : "Corrigir a nota"}
        </Button>
      </div>
    )
  }

  if (corrected) {
    const confirmar = () =>
      startTransition(async () => {
        const r = await retireCriterionCorrection({ workId, slug, reason: motivo })
        if (!r.ok) {
          setErro(r.error)
          return
        }
        toast.success("Correção retirada")
        fechar()
        router.refresh()
      })
    return (
      <div className="space-y-2 rounded-md border border-border/60 p-3">
        <p className="text-xs text-foreground">
          {restoreTo != null
            ? `A nota volta para ${restoreTo.toFixed(1)}, a da IA.`
            : "Não há nota da IA para voltar: reavalie a obra antes de retirar."}
        </p>
        <Textarea
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="Por que retirar (opcional)"
          aria-label="Motivo da retirada"
          className="min-h-[56px] text-xs"
        />
        {excedeu && (
          <p className="text-[11px] text-rose-600 dark:text-rose-400">
            O motivo passa de {CORRECTION_REASON_MAX} caracteres.
          </p>
        )}
        {erro && <p className="text-[11px] text-rose-600 dark:text-rose-400">{erro}</p>}
        <div className="flex gap-2">
          <Button type="button" size="sm" className="h-7 text-xs" disabled={pendente || restoreTo == null || excedeu} onClick={confirmar}>
            {pendente ? "Retirando…" : "Retirar"}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" disabled={pendente} onClick={fechar}>
            Cancelar
          </Button>
        </div>
      </div>
    )
  }

  const salvar = () => {
    const score = Number(nota)
    // Mesma régua da action, sem o limite de Conteúdo Adulto (as tags estão no servidor).
    const local = correctionError({ slug, score, reason: motivo, aiSuggested, isMixedWork: false, bounds: null })
    if (local) {
      setErro(local)
      return
    }
    startTransition(async () => {
      const r = await correctCriterionScore({ workId, slug, score, reason: motivo })
      if (!r.ok) {
        setErro(r.error)
        return
      }
      toast.success("Nota corrigida")
      fechar()
      router.refresh()
    })
  }

  return (
    <div className="space-y-2 rounded-md border border-border/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Nota certa</span>
        <Select value={nota} onValueChange={(v) => { setNota(v); setErro(null) }}>
          <SelectTrigger size="sm" className="w-[84px] text-xs" aria-label="Nota corrigida">
            <SelectValue>{selectedOptionLabel(OPCOES, nota)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {OPCOES.map((o) => (
              <SelectItem key={o.value} value={o.value} className="text-xs">
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {aiSuggested != null && (
          <span className="text-[11px] text-muted-foreground">a IA sugeriu {aiSuggested.toFixed(1)}</span>
        )}
      </div>
      <Textarea
        value={motivo}
        onChange={(e) => { setMotivo(e.target.value); setErro(null) }}
        placeholder="O que a IA leu errado na obra"
        aria-label="Motivo da correção"
        className="min-h-[72px] text-xs"
      />
      <p className={cn("text-[11px] leading-relaxed", excedeu ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
        Um fato sobre a obra, não gosto: a sua percepção entra pela avaliação pós-leitura.
        {" "}
        {motivo.trim().length}/{CORRECTION_REASON_MAX}
      </p>
      {erro && <p className="text-[11px] text-rose-600 dark:text-rose-400">{erro}</p>}
      <div className="flex gap-2">
        <Button type="button" size="sm" className="h-7 text-xs" disabled={pendente || excedeu} onClick={salvar}>
          {pendente ? "Salvando…" : "Salvar correção"}
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" disabled={pendente} onClick={fechar}>
          Cancelar
        </Button>
      </div>
    </div>
  )
}
