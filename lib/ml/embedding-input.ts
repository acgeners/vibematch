/**
 * Constrói o texto canônico que vai ser embedado e seu hash determinístico.
 *
 * O hash é usado pra invalidar embeddings antigos quando a sinopse, tags ou
 * critérios mudam — re-embeda só o que precisa. Ordem alfabética em tudo
 * pra garantir que reorganizações não-semânticas (ex: mudar ordem das tags)
 * não invalidem o cache.
 */

import { createHash } from "node:crypto"
import type { CategoryScoreMap, CriterionSlug } from "@/types/domain"
import { SCORING_CRITERION_SLUGS } from "@/lib/calculations/scoring-features"

/**
 * 🔴 SEM o título, de propósito (v3, 2026-11-16). Com ele, 25% das 8 obras mais parecidas de
 * cada obra dividiam uma palavra do título com ela (ao acaso: 2%; entre as de notas parecidas:
 * 3%) — as 8 de "The Villainess Is a Marionette" eram todas "The Villainess …". Sem o título,
 * medido com os vetores gerados de verdade: 8%, o resto que a premissa da sinopse explica.
 * O nome da obra não diz nada sobre ela; não devolva o campo.
 */
export interface EmbeddingInputData {
  synopsis: string | null
  tags: Array<{ name: string; group: string | null }>
  categoryScores: CategoryScoreMap
  /**
   * Texto destilado das reviews (digest preferido, resumo como fallback) já
   * serializado por `buildReviewContext`. Preference-agnostic — não vaza gosto.
   * Null/ausente em obras sem reviews → bloco "(nenhuma)".
   */
  reviewContext?: string | null
}

export interface BuiltEmbeddingInput {
  text: string
  hash: string
}

// 🔴 Modo dos níveis (mig 233) — solução TEMPORÁRIA, de propósito: o bloco "Critérios" continua lendo as
// notas da v32 (`category_scores`, que seguem no banco). Assim os vetores já gravados ficam todos na MESMA
// representação e nada é re-embedado (zero chamada paga). Obra nova, sem notas da v32, sai com
// "Critérios: (nenhum)". A saída definitiva — tirar os critérios do texto ou pô-los em níveis — troca o
// `HASH_VERSION` e re-embeda o catálogo inteiro de uma vez (~US$0,02), depois da decisão da curadora.
// v2: passou a incluir o bloco "Reviews" (digest/resumo) no texto embedado.
// v3: o título saiu do texto (ver `EmbeddingInputData`). Trocar a versão marca o catálogo
// inteiro como desatualizado: o "Atualizar embeddings" re-embeda tudo (~US$0,02).
//
// 🔴 `EMBEDDING_SEM_CRITERIOS` — LIGADO por decisão da curadora (D3, 30/12/2026), a saída da transição para os níveis.
// O bloco "Critérios" (notas da v32) sai do texto e a versão vira `v4`, o que marca o catálogo INTEIRO como
// desatualizado; o "Atualizar embeddings" (curadoria, /curation/settings) re-embeda tudo de uma vez (~US$0,03,
// text-embedding-3-small; teto rígido de US$0,10 por execução em `server/embeddings/refresh.ts`). Até ele rodar, a
// busca de parecidas segue nos vetores v3 gravados. Corrige a incompatibilidade das representações; a qualidade de
// "Obras parecidas" é outra investigação (BACKLOG-ATUAL.md). Motivo medido em 30/12:
// as 13 obras embedadas sem notas da v32 ("Critérios: (nenhum)") têm similaridade centrada +0,177 entre si e −0,007
// com as demais, e 29 das 104 "Obras parecidas" delas são outras obras sem notas (~25× o acaso): o bloco vazio vira
// sinal de semelhança. Os níveis NÃO entram no texto: pôr os atributos de volta é decisão própria, e medida.
export const EMBEDDING_SEM_CRITERIOS: boolean = true

function normalizeText(s: string): string {
  return s.replace(/\s+/g, " ").trim()
}

export function buildEmbeddingInput(data: EmbeddingInputData): BuiltEmbeddingInput {
  const tagsSorted = [...data.tags]
    .filter((t) => t.name)
    .map((t) => `${(t.group ?? "").trim()}::${t.name.trim()}`)
    .sort()

  const criteria = SCORING_CRITERION_SLUGS.map((slug) => {
    const v = data.categoryScores[slug as CriterionSlug]
    return v != null && Number.isFinite(v) ? `${slug}=${v.toFixed(1)}` : null
  })
    .filter((s): s is string => s !== null)
    .sort()

  const synopsis = data.synopsis ? normalizeText(data.synopsis) : "(sem sinopse)"
  const reviews = data.reviewContext ? normalizeText(data.reviewContext) : null

  return montarTexto({ synopsis, tagsSorted, criteria, reviews }, EMBEDDING_SEM_CRITERIOS)
}

/** O texto e o hash, com o bloco de critérios ou sem ele. Exportada para o teste exercitar as duas posições. */
export function montarTexto(
  p: { synopsis: string; tagsSorted: string[]; criteria: string[]; reviews: string | null },
  semCriterios: boolean,
): BuiltEmbeddingInput {
  const text = [
    `Sinopse: ${p.synopsis}`,
    p.tagsSorted.length > 0 ? `Tags: ${p.tagsSorted.join(", ")}` : "Tags: (nenhuma)",
    ...(semCriterios ? [] : [p.criteria.length > 0 ? `Critérios: ${p.criteria.join(", ")}` : "Critérios: (nenhum)"]),
    p.reviews ? `Reviews: ${p.reviews}` : "Reviews: (nenhuma)",
  ].join("\n")

  // Hash inclui versão pra forçar reembed se a fórmula mudar (ex: futura
  // adição de gêneros, sinônimos, etc.).
  const hash = createHash("sha256")
    .update(`${semCriterios ? "v4" : "v3"}\n${text}`)
    .digest("hex")

  return { text, hash }
}
