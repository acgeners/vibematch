// ============================================================
// Os NÍVEIS nos prompts de recomendação (perfil, ranker/Veredito, Deep Dive) — dono único
// ============================================================
// Modo dos níveis (mig 233): os prompts deixam de receber as 9 notas da v32 (`category_scores`) e a
// legenda delas. Recebem o NÍVEL de cada atributo, em palavra, com a escala derivada da ferramenta
// congelada (`niveis-b1`) — uma segunda cópia das escalas aqui divergiria no primeiro ajuste de texto.
//
// 🔴 Atributo sob LACRE não vai ao prompt: o texto que a IA devolve (justificativa do Veredito, do Deep
// Dive, resumo do perfil) é mostrado à curadora, e citaria o nível que o lacre esconde.
// Obra sem avaliação nova vai como "avaliação pendente" — nunca com a v32 no lugar.

import { LEVEL_ATTRIBUTES, isLevelSealed, sealedLevelAttributes } from "@/lib/attributes/levels"
import type { ListLevels } from "@/lib/attributes/level-filters"

/**
 * A versão de um prompt que carrega os níveis ACOMPANHA o lacre: a legenda e as linhas de atributos mudam
 * quando o lacre muda (atributo sob lacre não vai ao prompt). Com o lacre padrão a versão é a base; com
 * qualquer outro, ganha o sufixo — o cache e o rótulo gravado nunca confundem os dois textos.
 */
export function versionForSeal(base: string, sealed: ReadonlySet<string> = sealedLevelAttributes()): string {
  const atual = [...sealed].sort().join(",")
  return atual === LACRE_PADRAO_ORDENADO ? base : `${base}+lacre=${atual || "nenhum"}`
}
const LACRE_PADRAO_ORDENADO = "protagonista_marcante,tragedia"

/** A legenda: as escalas dos atributos visíveis, do nível mais baixo ao mais alto (ou categorias). */
export function levelsPromptLegend(sealed = sealedLevelAttributes()): string {
  const linhas = LEVEL_ATTRIBUTES.filter((a) => !isLevelSealed(a.campo, sealed)).map((a) =>
    a.tipo === "ordenado" ? `- ${a.nome}: ${a.niveis.join(" < ")}` : `- ${a.nome} (categoria, sem ordem): ${a.niveis.join(" | ")}`,
  )
  return [
    "COMO LER os `atributos` (níveis da avaliação de IA; em cada escala, do nível mais baixo ao mais alto):",
    ...linhas,
    "- `avaliação pendente`: a obra ainda não tem os níveis — apoie-se nas tags, na sinopse, nas reviews e no digest, e NÃO presuma nível nenhum.",
  ].join("\n")
}

/** A regra de coerência, na régua dos níveis (substitui a das notas 0–10). */
export const LEVELS_COHERENCE_RULE = `🔴 COERÊNCIA COM OS ATRIBUTOS (obrigatória): a justificativa, os \`risks\` e os chips NÃO podem descrever a obra em termos que os níveis dela contradizem. Exemplos do que é proibido: chamar de "romance central" uma obra com Romance "Pouco"; escrever "abuso", "tóxico" ou "relação destrutiva" sobre uma obra com Dinâmica entre protagonistas "Saudável" ou "Parceria"; chamar de "leve e sem peso" uma obra com Angústia "Pesado" ou "Sombrio". Quando o digest ou as reviews contradisserem um nível, REGISTRE a divergência em \`risks\` nomeando os dois lados e abaixe o \`confidence\` — não escolha um lado em silêncio, e não use isto para ignorar as reviews.`

/** A linha de atributos de UMA obra no prompt. */
export function levelsPromptLine(levels: ListLevels | null | undefined, sealed = sealedLevelAttributes()): string {
  if (!levels) return "avaliação pendente"
  const partes = LEVEL_ATTRIBUTES.filter((a) => !isLevelSealed(a.campo, sealed) && levels[a.campo]).map(
    (a) => `${a.nome}: ${levels[a.campo].level}`,
  )
  return partes.length ? partes.join("; ") : "avaliação pendente"
}
