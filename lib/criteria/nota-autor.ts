/**
 * QUEM decidiu a nota que a ficha exibe.
 *
 * 🔴 A régua desta base é "nota trocada diz QUEM trocou" — e ela tinha um buraco de terceiro
 * autor. A página creditava `ai_edited` ("Ajustada por você") e `ai_calibrated` ("Ajustada pela
 * auditoria"), mas a nota movida pelo LIMITE de `adult_content` fica com `source: ai_accepted`
 * e não dizia nada. Medido na nuvem em 2026-08-20: **85 obras** com a nota movida e o limite
 * explicando exatamente o valor, **83** sem nenhum outro autor possível.
 *
 * ⚠️ Este módulo existe porque a resposta é consumida por DOIS lados que precisam concordar: o
 * card da obra (que imprime o crédito) e `scripts/coherence-audit.ts --tela` (que audita se
 * alguma ficha ficou órfã). Com a régua escrita duas vezes, a auditoria aprovaria exatamente as
 * fichas que a tela deixa sem autor — o instrumento confirmaria o defeito que existe para pegar.
 */
export type AutorDaNota =
  /** A nota é a que o modelo propôs. */
  | "modelo"
  /** A curadora trocou o número (`ai_edited` na revisão antiga, `curator_corrected` com motivo). */
  | "curadoria"
  /** A auditoria de calibração reescreveu (`ai_calibrated`). */
  | "auditoria"
  /** Um piso/teto obrigatório moveu a nota — o `source` continua `ai_accepted`. */
  | "limite"
  /**
   * A nota foi movida e NINGUÉM assume.
   *
   * 🔴 Isto é um valor próprio, não `"modelo"`, e a diferença é o ponto do módulo: na tela os
   * dois se parecem (nenhum crédito aparece), mas só um é defeito. Colapsá-los faria a
   * auditoria contar ficha órfã como saudável — o instrumento aprovando o que existe para pegar.
   */
  | "orfa"
  /**
   * A nota é HERDADA do critério misto (`source: legacy_split_copy`, migration 197). Nenhum
   * modelo a produziu para este critério: é cópia do `fantasy_nobility` da obra.
   */
  | "legado"

/**
 * Origens em que a CURADORIA decidiu o número, contra a sugestão da IA: `ai_edited` (nota mantida
 * na revisão antiga) e `curator_corrected` (correção com motivo, migration 230).
 *
 * 🔴 Dono único: quem pula nota decidida por humano (o texto do limite de `adult_content`, o
 * realinhamento da faixa citada) pergunta aqui. Com a lista escrita em cada script, a origem nova
 * entraria só em parte deles, e o resto passaria a reescrever a prosa de uma decisão humana.
 */
export const CURATOR_DECIDED_SOURCES: ReadonlySet<string> = new Set(["ai_edited", "curator_corrected"])

export function isCuratorDecidedScore(source: string | null | undefined): boolean {
  return source != null && CURATOR_DECIDED_SOURCES.has(source)
}

/** Diferença mínima para dizer que alguém MOVEU a nota (as notas andam de 0,5 em 0,5). */
const EPSILON = 0.05

export function autorDaNota(args: {
  /** `category_scores.source`. */
  source: string | null | undefined
  /** A nota que a tela mostra (`category_scores.score`). */
  exibida: number | null | undefined
  /** A nota que a avaliação entregou (`ai_evaluation_scores.suggested_score`). */
  proposta: number | null | undefined
  /**
   * O piso/teto vigente explica EXATAMENTE a nota exibida?
   * 🔴 "A nota subiu e existe um piso" NÃO basta — quem decide é
   * `clampAdultContentScore(proposta, bounds) === exibida`. Medido: 4 notas do catálogo estão
   * movidas por caminhos que este crédito não deve reivindicar.
   */
  limiteExplica: boolean
}): AutorDaNota {
  const { source, exibida, proposta, limiteExplica } = args

  /**
   * 🔴 ANTES do early-return, e o motivo é mecânico: a nota de seed não tem `proposta` (não veio
   * de avaliação nenhuma), então ela cairia em `"modelo"` — creditando ao modelo uma cópia que
   * modelo nenhum produziu para este critério. É fato do `source`, não da distância entre notas.
   */
  if (source === "legacy_split_copy") return "legado"

  if (exibida == null || proposta == null) return "modelo"
  if (Math.abs(exibida - proposta) < EPSILON) return "modelo"

  /**
   * ⚠️ A ORDEM é humano → auditoria → limite, e não é arbitrária: quando a curadora escolhe o
   * mesmo número que o limite imporia — aconteceu em 2 obras —, nenhum dado distingue quem
   * decidiu, e creditar a máquina por uma decisão dela é o mais caro dos dois erros.
   */
  if (isCuratorDecidedScore(source)) return "curadoria"
  if (source === "ai_calibrated") return "auditoria"
  if (limiteExplica) return "limite"

  return "orfa"
}

/**
 * A nota DA IA de um critério do catálogo, para medir a IA (PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md,
 * seção 3: "qualidade da IA lê a sugestão").
 *
 * 🔴 `category_scores` mistura autores desde a migration 230: a correção da curadoria vence a
 * sugestão. Medir a IA por ela faria toda correção MELHORAR a IA — o instrumento creditando ao
 * modelo o acerto da curadora. Então:
 *  · decidida pela curadoria (`isCuratorDecidedScore`) → a sugestão da avaliação vinculada;
 *  · `manual` → não há nota da IA (`null`);
 *  · o resto → a nota do catálogo, que é a da IA (com o limite de `adult_content` já aplicado).
 */
export function notaDaIa(
  linha: { score: number | string | null; source: string | null | undefined; ai_evaluation_id: string | null; criterion_slug: string },
  sugestao: (avaliacaoId: string, slug: string) => number | null | undefined,
): number | null {
  if (linha.source === "manual") return null
  if (isCuratorDecidedScore(linha.source)) {
    if (!linha.ai_evaluation_id) return null
    const s = sugestao(linha.ai_evaluation_id, linha.criterion_slug)
    return s == null ? null : Number(s)
  }
  return linha.score == null || linha.score === "" ? null : Number(linha.score)
}
