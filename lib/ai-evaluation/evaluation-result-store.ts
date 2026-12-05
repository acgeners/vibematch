// Store de MÓDULO com o resultado de avaliação IA que a tela ainda não mostrou.
//
// Desde a migration 231 a avaliação já está APLICADA quando volta: o que fica aqui é só o que a
// tela de resultado ("antes → agora", com "Desfazer") precisa para abrir. Perder isto não perde
// nota nenhuma — só a chance de ver o que mudou na hora.
//
// 🔴 Existe porque o resultado morava em `useState` do `AiEvaluationButton`, e esse botão vive
// dentro de `<TabsContent value="ai">` — o Radix desmonta o conteúdo da aba inativa
// (`<Presence present={forceMount || isSelected}>`, sem `forceMount` aqui). A avaliação leva
// ~17,5s de mediana, então trocar de aba ou navegar enquanto ela roda é o comportamento NORMAL — e
// a própria tarefa azul convida a isso. Quando o `onDone` chegava com o componente desmontado,
// `setEvaluation` virava no-op silencioso e o popup não abria.
//
// Mesmo padrão do `lib/tasks-store.ts`: o dado vive no módulo, não na árvore, então sobrevive a
// desmontagem e à navegação client-side. Quem monta lê o resultado da própria obra e o abre.
//
// ⚠️ A presença aqui É o "popup aberto". Um `open` separado em estado de componente
// reintroduziria o bug pela outra metade — o resultado sobreviveria e o "aberto" não.

import { useSyncExternalStore } from "react"
import type { AiEvaluation } from "@/types/domain"
import type { AppliedScores } from "@/lib/ai-evaluation/applied-scores"
import type { CurrentEvaluationMeta } from "@/components/ai-evaluation/ai-evaluation-result"

export interface AiEvaluationResultData {
  evaluation: AiEvaluation
  /** Notas de ANTES da avaliação (o "antes" de "antes → agora"). */
  currentScores: Record<string, number>
  /** Avaliação que respaldava as notas de antes — para onde "Desfazer" volta. */
  currentEvaluation: CurrentEvaluationMeta | null
  /** Notas que valem agora (correção e nota manual ficam). */
  appliedScores: AppliedScores
}

let results: Record<string, AiEvaluationResultData> = {}
const listeners = new Set<() => void>()

function emit() {
  // Nova referência do mapa pro useSyncExternalStore detectar a mudança; os VALORES
  // seguem estáveis, que é o que o getSnapshot por obra precisa devolver.
  results = { ...results }
  for (const l of listeners) l()
}

export function setAiEvaluationResult(workId: string, data: AiEvaluationResultData): void {
  results[workId] = data
  emit()
}

export function clearAiEvaluationResult(workId: string): void {
  if (!(workId in results)) return
  delete results[workId]
  emit()
}

export function readAiEvaluationResult(workId: string): AiEvaluationResultData | null {
  return results[workId] ?? null
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

/** Snapshot no servidor é sempre vazio (o store é client-side). */
const serverSnapshot = () => null

export function useAiEvaluationResult(workId: string): AiEvaluationResultData | null {
  return useSyncExternalStore(subscribe, () => results[workId] ?? null, serverSnapshot)
}
