import { TAG_GROUP_IDS } from "@/lib/constants/tag-groups"

export function normalizeTagGroupSlug(slug: string | null | undefined): string | null {
  const normalized = slug?.replace(/^\uFEFF/, "").trim()
  return normalized ? normalized : null
}

export const TAG_GROUP_ID_TO_NORMALIZED_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(TAG_GROUP_IDS).map(([slug, id]) => [id, normalizeTagGroupSlug(slug) ?? slug])
)

/**
 * O grupo de uma tag na forma que o recálculo usa para CASAR tags: o slug normalizado do grupo.
 * Dono único dos dois lados da sobreposição de tags da Nota Prevista (`weightedTagOverlap` casa
 * grupo::nome): as tags da obra (`buildWork`) e as tags declaradas (`getDeclaredTagPreferences`).
 * Até 20/12/2026 a declarada levava o `tag_group_id` cru (UUID) e nunca casava com a obra.
 */
export function tagGroupKeyFromId(tagGroupId: string | null | undefined): string | null {
  return tagGroupId ? TAG_GROUP_ID_TO_NORMALIZED_SLUG[tagGroupId] ?? null : null
}
