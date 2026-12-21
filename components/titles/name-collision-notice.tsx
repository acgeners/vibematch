import { describeSharedRoles } from "@/lib/titles/name-collisions"
import type { NameCollision, SeparateWorkPlan } from "@/lib/titles/name-collisions"

/** O rótulo do botão e o texto que o explica saem daqui, para os dois nunca divergirem. */
export function separateWorkLabel(mode: "create" | "addMore"): string {
  return mode === "addMore" ? "Adicionar como obra separada" : "Criar como obra separada"
}

/**
 * Na tela de duplicata da hora de salvar: QUAL nome a obra nova divide com outra obra, e se dá
 * para criá-la separada (sem os alternativos em comum). A régua é `lib/titles/name-collisions.ts`,
 * a mesma do `createWork`.
 */
export function NameCollisionNotice({
  collisions,
  separate,
  mode,
}: {
  collisions: NameCollision[]
  separate: SeparateWorkPlan | null
  mode: "create" | "addMore"
}) {
  if (collisions.length === 0) return null
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm" data-testid="name-collision-notice">
      <p className="font-medium">{collisions.length === 1 ? "Nome em comum" : "Nomes em comum"}</p>
      <ul className="space-y-1">
        {collisions.map((collision) => (
          <li key={`${collision.workId}:${collision.key}`} className="break-words">
            <span className="font-medium">&ldquo;{collision.incomingName}&rdquo;</span>{" "}
            <span className="text-muted-foreground">
              — {describeSharedRoles(collision.incomingRole, collision.existingRole, "desta obra", `de “${collision.workTitle}”`)}
            </span>
          </li>
        ))}
      </ul>
      {separate ? (
        <p className="text-xs text-muted-foreground">
          Se for outra obra, &quot;{separateWorkLabel(mode)}&quot; salva esta obra sem{" "}
          {separate.removed.map((item) => `“${item.name}”`).join(", ")} nos títulos alternativos. A obra
          existente não muda.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Não dá para criar separada: o nome em comum é título ou título original de uma das duas. Se
          for outra obra, corrija o título antes de salvar.
        </p>
      )}
    </div>
  )
}
