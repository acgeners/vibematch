import "server-only"

import { createAdminClient } from "@/lib/supabase/admin"
import { POST_READING_WEIGHT_LABELS, type PostReadingScoreField } from "@/lib/constants/post-reading-criteria"
import { buildOwnAssessment, NO_OWN_ASSESSMENT, type OwnAssessment } from "@/lib/ai-recommendation/own-assessment"
import { getTasteCriteria, getTasteScoresForWorks, TASTE_LABEL_KEYS, TASTE_SCORE_KEYS } from "./pilot-taste"

const LEGACY_FIELDS = Object.keys(POST_READING_WEIGHT_LABELS) as PostReadingScoreField[]
const REQUIRED = new Set<string>(TASTE_LABEL_KEYS)

/**
 * A avaliação pessoal (categorias de gosto + avaliação antiga de qualidade) de VÁRIAS obras de UMA
 * pessoa — o leitor único do perfil de gosto e do Deep Dive. A regra mora em
 * `lib/ai-recommendation/own-assessment.ts`; aqui só se lê o banco.
 *
 * 🔴 `userId` EXPLÍCITO, nunca "o corrente": o perfil roda sem sessão (background, fila) e resolver
 * aqui pelo usuário corrente cairia no singleton por fallback ([[gotcha-anonimo-vira-dono]]). Quem
 * chama passa o MESMO id de que leu a nota. `null` (Deep Dive sem sessão) ⇒ nenhuma leitura.
 *
 * "Obrigatória" é `TASTE_LABEL_KEYS` — o mesmo conjunto que decide se as categorias viram a nota —, e
 * os rótulos vêm da tabela `criteria` (`getTasteCriteria`), que é a dona dos nomes que a tela mostra.
 */
export async function loadOwnAssessments(userId: string | null, workIds: string[]): Promise<Map<string, OwnAssessment>> {
  const out = new Map<string, OwnAssessment>()
  const ids = Array.from(new Set(workIds.filter(Boolean)))
  if (!userId || ids.length === 0) return out

  const sb = createAdminClient()
  const [criteria, taste, legacy] = await Promise.all([
    getTasteCriteria(),
    getTasteScoresForWorks(userId, ids),
    loadLegacyQuality(sb, userId, ids),
  ])

  const labelByKey = new Map(criteria.map((c) => [c.key, c.name]))
  const faltando = TASTE_SCORE_KEYS.filter((k) => !labelByKey.has(k))
  // Categoria sem linha em `criteria` sumiria do texto em silêncio — e a regra diria "completa" sem ela.
  if (faltando.length > 0) throw new Error(`loadOwnAssessments: categorias sem cadastro em criteria: ${faltando.join(", ")}`)

  for (const id of ids) {
    const t = taste[id]
    const l = legacy.get(id)
    const a = buildOwnAssessment(
      TASTE_SCORE_KEYS.map((k) => ({ key: k, label: labelByKey.get(k)!, value: t?.[k] ?? null, required: REQUIRED.has(k) })),
      LEGACY_FIELDS.map((f) => ({ key: f, label: POST_READING_WEIGHT_LABELS[f], value: l?.[f] ?? null })),
    )
    out.set(id, a)
  }
  return out
}

/** Quem não está no mapa não tem avaliação pessoal nenhuma. */
export function ownAssessmentOf(map: Map<string, OwnAssessment>, workId: string): OwnAssessment {
  return map.get(workId) ?? NO_OWN_ASSESSMENT
}

async function loadLegacyQuality(
  sb: ReturnType<typeof createAdminClient>,
  userId: string,
  ids: string[],
): Promise<Map<string, Partial<Record<PostReadingScoreField, number>>>> {
  const out = new Map<string, Partial<Record<PostReadingScoreField, number>>>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb
      .from("user_work_state")
      .select(["work_id", ...LEGACY_FIELDS].join(", "))
      .eq("user_id", userId)
      .in("work_id", ids.slice(i, i + 100))
    if (error) throw new Error(`loadOwnAssessments (avaliação antiga): ${error.message}`)
    for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
      const scores: Partial<Record<PostReadingScoreField, number>> = {}
      for (const f of LEGACY_FIELDS) if (row[f] != null) scores[f] = Number(row[f])
      out.set(row.work_id as string, scores)
    }
  }
  return out
}
