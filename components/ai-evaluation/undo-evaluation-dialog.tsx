"use client"

import { useState } from "react"
import { Loader2, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { undoAiEvaluation } from "@/server/actions/ai-evaluation-undo"
import { UNDO_REASON_MAX, undoConsequence } from "@/lib/ai-evaluation/undo"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * Confirmação de "Desfazer esta avaliação" (migration 231). A avaliação entra inteira; desfazer é
 * a trava contra uma avaliação quebrada, e volta às notas da anterior, inteiras.
 *
 * O motivo é opcional (o gesto tem de ser rápido quando a avaliação veio obviamente errada), mas
 * fica gravado: é o registro de quando a IA errou feio.
 */
export function UndoEvaluationDialog({
  open,
  onOpenChange,
  workId,
  workTitle,
  evaluationId,
  previous,
  onUndone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workId: string
  workTitle: string
  evaluationId: string
  /** Para onde volta. `null` = não há anterior: as notas da IA saem. */
  previous: { evaluatedAt: string } | null
  onUndone?: () => void
}) {
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const tooLong = reason.trim().length > UNDO_REASON_MAX

  const confirm = async () => {
    setSaving(true)
    const r = await undoAiEvaluation({ workId, evaluationId, reason })
    setSaving(false)
    if (!r.ok) {
      toast.error(`Não deu pra desfazer: ${r.error}`)
      return
    }
    toast.success(
      r.restored
        ? `Avaliação de "${workTitle}" desfeita: as notas voltaram às da anterior.`
        : `Avaliação de "${workTitle}" desfeita: a obra ficou sem notas da IA.`,
    )
    setReason("")
    onOpenChange(false)
    onUndone?.()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Desfazer esta avaliação?</DialogTitle>
          <DialogDescription>{undoConsequence(previous)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="undo-reason">Por que (opcional)</Label>
          <Textarea
            id="undo-reason"
            value={reason}
            disabled={saving}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ex.: as reviews eram de outra obra; a Comix estava fora do ar."
            className="min-h-[72px]"
          />
          {tooLong && (
            <p className="text-xs text-rose-600 dark:text-rose-400">
              Passou de {UNDO_REASON_MAX} caracteres.
            </p>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button variant="destructive" onClick={() => void confirm()} disabled={saving || tooLong}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
            Desfazer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
