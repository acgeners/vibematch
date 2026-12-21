/**
 * Dono ÚNICO de "qual nome da obra nova já é de outra obra" — e de quando dá para criar a obra
 * nova SEPARADA mesmo assim.
 *
 * Quem barra o cadastro é o `createWork` (`server/actions/works.ts`): ele recusa a obra nova se
 * QUALQUER chave de `duplicateKeys` dela (título, título original ou alternativo, dobrados por
 * `foldTitle`) for igual a uma chave de obra que já existe. A tela de duplicata da hora de salvar
 * e o botão "Criar como obra separada" leem a MESMA régua daqui; uma cópia na tela diria um nome
 * e o servidor barraria por outro.
 *
 * 🔴 Separar só vale quando o nome em comum é TÍTULO ALTERNATIVO dos dois lados. Se for título
 * ou título original de qualquer um dos dois, é a régua `isStrongIdentityMatch` do `createWork`
 * (identidade forte), e tirar o nome não resolve: o título da obra nova não sai dela. Aí a saída
 * é corrigir o título à mão ou atualizar a obra existente.
 */
import { duplicateKeys, foldTitle } from "@/lib/title-match"
import type { MatchableWorkNames } from "@/lib/title-match"
import { normalizeAlternativeTitles } from "@/lib/titles/alternative-titles"

export type NameRole = "title" | "original_title" | "alternative"

export const NAME_ROLE_LABEL: Record<NameRole, string> = {
  title: "título",
  original_title: "título original",
  alternative: "título alternativo",
}

export interface ExistingWorkNames extends MatchableWorkNames {
  id: string
  title: string
}

export interface NameCollision {
  workId: string
  workTitle: string
  /** A chave dobrada (`foldTitle`) que bateu. */
  key: string
  /** O nome como está na obra nova. */
  incomingName: string
  incomingRole: NameRole
  /** O nome como está guardado na obra existente. */
  existingName: string
  existingRole: NameRole
  /** Alternativo dos dois lados: tirar o nome da obra nova desfaz a colisão. */
  aliasOnly: boolean
}

/** Os nomes como o `createWork` os compara: alternativos limpos por `normalizeAlternativeTitles`. */
function comparable(work: MatchableWorkNames): Required<MatchableWorkNames> {
  return {
    title: work.title ?? "",
    original_title: work.original_title ?? "",
    alternative_titles: normalizeAlternativeTitles(work.alternative_titles ?? []),
  }
}

/** Qual nome da obra produz a chave, e em que papel. Título e original primeiro (são os fortes). */
function nameForKey(work: Required<MatchableWorkNames>, key: string): { name: string; role: NameRole } {
  if (work.title && foldTitle(work.title) === key) return { name: work.title.trim(), role: "title" }
  if (work.original_title && foldTitle(work.original_title) === key) {
    return { name: work.original_title.trim(), role: "original_title" }
  }
  const alt = (work.alternative_titles ?? []).find((name) => foldTitle(name) === key)
  return { name: (alt ?? key).trim(), role: "alternative" }
}

/**
 * Toda chave que a obra nova divide com uma obra existente, na ORDEM em que o `createWork` as
 * encontra (obras na ordem recebida; dentro de cada obra, na ordem de `duplicateKeys` dela). O
 * primeiro item é exatamente o que o `createWork` acusa.
 */
export function findNameCollisions(
  incoming: MatchableWorkNames,
  existingWorks: ExistingWorkNames[],
): NameCollision[] {
  const mine = comparable(incoming)
  const myKeys = new Set(duplicateKeys(mine))
  if (myKeys.size === 0) return []

  const out: NameCollision[] = []
  for (const work of existingWorks) {
    const theirs = comparable(work)
    for (const key of duplicateKeys(theirs)) {
      if (!myKeys.has(key)) continue
      const here = nameForKey(mine, key)
      const there = nameForKey(theirs, key)
      out.push({
        workId: work.id,
        workTitle: work.title,
        key,
        incomingName: here.name,
        incomingRole: here.role,
        existingName: there.name,
        existingRole: there.role,
        aliasOnly: here.role === "alternative" && there.role === "alternative",
      })
    }
  }
  return out
}

export interface SeparateWorkPlan {
  /** A lista de alternativos da obra nova sem os nomes que já são de outra obra. */
  alternativeTitles: string[]
  /** O que sai, e de quem o nome já é. */
  removed: Array<{ name: string; workTitle: string }>
}

/**
 * Como criar a obra nova SEPARADA: tirar dela os alternativos que outra obra já tem.
 * `null` quando não dá — algum nome em comum é título ou título original (ver o cabeçalho).
 *
 * ⚠️ É um laço, e não uma passada só: `duplicateKeys` descarta o alias que é fragmento curto de
 * outro nome da obra, então tirar "Just a Contract Marriage" pode devolver "Contract Marriage"
 * ao jogo — e ele pode colidir também. Sem o laço, o servidor barraria de novo depois do clique.
 */
export function planSeparateWork(
  incoming: MatchableWorkNames,
  existingWorks: ExistingWorkNames[],
): SeparateWorkPlan | null {
  let alternativeTitles = normalizeAlternativeTitles(incoming.alternative_titles ?? [])
  const removed: SeparateWorkPlan["removed"] = []

  // Cada volta tira pelo menos um alternativo, então o laço termina; o teto é só garantia.
  for (let round = 0; round <= alternativeTitles.length + 1; round++) {
    const collisions = findNameCollisions({ ...incoming, alternative_titles: alternativeTitles }, existingWorks)
    if (collisions.length === 0) return { alternativeTitles, removed }
    if (collisions.some((collision) => !collision.aliasOnly)) return null

    const workTitleByKey = new Map(collisions.map((collision) => [collision.key, collision.workTitle]))
    const kept: string[] = []
    for (const name of alternativeTitles) {
      const workTitle = workTitleByKey.get(foldTitle(name))
      if (workTitle === undefined) kept.push(name)
      else removed.push({ name, workTitle })
    }
    if (kept.length === alternativeTitles.length) return null
    alternativeTitles = kept
  }
  return null
}

export interface SharedName {
  name: string
  incomingRole: NameRole
  existingRole: NameRole
}

/**
 * Os nomes que explicam por que `find_works_matching_titles` (migration 015) devolveu a obra no
 * aviso do "Buscar dados": lá a comparação é `lower(trim(...))`, sem dobrar acento nem pontuação,
 * e sem descartar alias fraco. Esta função repete a régua do SQL para que o nome mostrado seja o
 * que de fato casou — não o que o `createWork` casaria, que é outra pergunta.
 */
export function exactSharedNames(
  incoming: { title: string; originalTitle?: string | null; alternativeTitles?: string[] | null },
  existing: { title: string; originalTitle?: string | null; alternativeTitles?: string[] | null },
): SharedName[] {
  const key = (value: string) => value.trim().toLowerCase()
  const roles = (work: typeof incoming) => {
    const list: Array<{ name: string; role: NameRole }> = [{ name: work.title, role: "title" }]
    if (work.originalTitle) list.push({ name: work.originalTitle, role: "original_title" })
    for (const alt of work.alternativeTitles ?? []) list.push({ name: alt, role: "alternative" })
    return list.filter((entry) => key(entry.name).length >= 2)
  }

  const theirs = roles(existing)
  const seen = new Set<string>()
  const out: SharedName[] = []
  for (const mine of roles(incoming)) {
    const k = key(mine.name)
    if (seen.has(k)) continue
    const match = theirs.find((entry) => key(entry.name) === k)
    if (!match) continue
    seen.add(k)
    out.push({ name: mine.name.trim(), incomingRole: mine.role, existingRole: match.role })
  }
  return out
}

/** "título alternativo desta obra e da obra existente" / "título desta obra, título alternativo da existente". */
export function describeSharedRoles(
  incomingRole: NameRole,
  existingRole: NameRole,
  here = "desta obra",
  there = "da obra existente",
): string {
  if (incomingRole === existingRole) return `${NAME_ROLE_LABEL[incomingRole]} ${here} e ${there}`
  return `${NAME_ROLE_LABEL[incomingRole]} ${here}, ${NAME_ROLE_LABEL[existingRole]} ${there}`
}
