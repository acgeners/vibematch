// O pedido à API dos Níveis e o custo dele. Os parâmetros são os do executor que validou a versão única
// (`teste-medium/executar-vu.ts`, `parametros`): Opus 5.5, effort medium, raciocínio adaptativo (campo `thinking`
// omitido), ferramenta em `auto`, sem `temperature`, sistema com cache `ephemeral`, max_tokens 16.000.

import {
  NIVEIS_DESCONTO_LOTE,
  NIVEIS_EFFORT,
  NIVEIS_FERRAMENTA,
  NIVEIS_MAX_TOKENS,
  NIVEIS_MODELO,
  NIVEIS_PRECO_POR_MTOK,
  NIVEIS_SISTEMA,
} from "@/lib/ai-evaluation/niveis/config"

export interface CapaAnexada {
  mediaType: string
  /** base64 da imagem congelada. */
  data: string
}

/** Tira metades de par surrogate soltas (o corpo inteiro seria recusado com 400), como o executor fazia. */
export const semSurrogatesSoltos = (s: string): string =>
  s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")

/** Os parâmetros do pedido, byte a byte os do executor dos testes. */
export function parametrosDosNiveis(mensagem: string, capa: CapaAnexada | null) {
  return {
    model: NIVEIS_MODELO,
    max_tokens: NIVEIS_MAX_TOKENS,
    system: [{ type: "text" as const, text: NIVEIS_SISTEMA, cache_control: { type: "ephemeral" as const } }],
    tools: [NIVEIS_FERRAMENTA],
    messages: [
      {
        role: "user" as const,
        content: [
          ...(capa ? [{ type: "image" as const, source: { type: "base64" as const, media_type: capa.mediaType, data: capa.data } }] : []),
          { type: "text" as const, text: semSurrogatesSoltos(mensagem) },
        ],
      },
    ],
    output_config: { effort: NIVEIS_EFFORT },
    tool_choice: { type: "auto" as const },
  }
}

// ── Custo ────────────────────────────────────────────────────────────────────────────────────────────────

/** Prefixo em cache (sistema + ferramenta), medido em etapa0/ORCAMENTO.json para a B. */
export const NIVEIS_PREFIXO_TOKENS = 18652
/** Saída esperada por pedido em medium: a da B em low (~1.950) + ~2.000 de raciocínio (executor do teste). */
export const NIVEIS_SAIDA_ESPERADA_TOKENS = 4000
/** Tokens de entrada por caractere da mensagem (régua do executor), mais a imagem da capa e a moldura. */
export const NIVEIS_TOKENS_POR_CARACTERE = 0.3344
export const NIVEIS_TOKENS_DA_CAPA = 1300
export const NIVEIS_TOKENS_DA_MOLDURA = 200

const P = NIVEIS_PRECO_POR_MTOK

export const tokensDeEntrada = (caracteres: number, comCapa: boolean): number =>
  NIVEIS_TOKENS_POR_CARACTERE * caracteres + (comCapa ? NIVEIS_TOKENS_DA_CAPA : 0) + NIVEIS_TOKENS_DA_MOLDURA

/** Custo esperado de um pedido (US$): entrada cheia, prefixo lido do cache, saída esperada. */
export function custoEsperado(caracteres: number, comCapa: boolean, opts: { lote: boolean }): number {
  const f = opts.lote ? NIVEIS_DESCONTO_LOTE : 1
  return (f * (tokensDeEntrada(caracteres, comCapa) * P.entrada + NIVEIS_PREFIXO_TOKENS * P.leituraCache + NIVEIS_SAIDA_ESPERADA_TOKENS * P.saida)) / 1e6
}

/** Pior caso de um pedido (US$): prefixo e entrada escritos no cache, saída até o max_tokens. */
export function custoPiorCaso(caracteres: number, comCapa: boolean, opts: { lote: boolean }): number {
  const f = opts.lote ? NIVEIS_DESCONTO_LOTE : 1
  return (f * ((NIVEIS_PREFIXO_TOKENS + tokensDeEntrada(caracteres, comCapa) * 1.2) * P.escritaCache + NIVEIS_MAX_TOKENS * P.saida)) / 1e6
}

/** Custo real de uma resposta pelo `usage` da API (US$). */
export function custoDoUso(u: Record<string, number | null | undefined> | undefined, opts: { lote: boolean }): number {
  const f = opts.lote ? NIVEIS_DESCONTO_LOTE : 1
  const n = (k: string) => Number(u?.[k] ?? 0)
  return (f * (n("input_tokens") * P.entrada + n("output_tokens") * P.saida + n("cache_creation_input_tokens") * P.escritaCache + n("cache_read_input_tokens") * P.leituraCache)) / 1e6
}

// ── Teto GARANTIDO ───────────────────────────────────────────────────────────────────────────────────────
// Um lote enviado não para no meio: a API pode cobrar até o máximo de cada pedido, e o custo real só se conhece no fim.
// Por isso o teto rígido não usa a estimativa — usa um MÁXIMO por pedido, medido com folga sobre as 202 respostas pagas
// do teste em medium (29/12/2026): prefixo em cache 21.785 tokens (constante), texto até 0,54 token/caractere, capa até
// ~3.700 tokens, saída máxima 4.494 (nenhuma cortada); custo real máximo US$0,084 por pedido em lote.

/** Prefixo em cache medido nas respostas pagas (sistema + ferramenta): 21.785 tokens, igual em todas. */
export const NIVEIS_PREFIXO_MEDIDO_TOKENS = 21785
/** Texto: 0,8 token por caractere (1,5× o máximo medido, 0,54). */
export const NIVEIS_TOKENS_POR_CARACTERE_MAX = 0.8
/** Capa: 5.000 tokens (o máximo medido foi ~3.700). */
export const NIVEIS_TOKENS_DA_CAPA_MAX = 5000

/**
 * O máximo que um pedido pode custar (US$): toda a entrada ao preço de ESCRITA de cache (o mais caro dos três) e a saída
 * até o max_tokens (a saída nunca passa dele: raciocínio incluído). Serve à trava rígida; não é estimativa.
 */
export function custoMaximoGarantido(caracteres: number, comCapa: boolean, opts: { lote: boolean }): number {
  const f = opts.lote ? NIVEIS_DESCONTO_LOTE : 1
  const entrada = NIVEIS_PREFIXO_MEDIDO_TOKENS + NIVEIS_TOKENS_POR_CARACTERE_MAX * caracteres + (comCapa ? NIVEIS_TOKENS_DA_CAPA_MAX : 0) + NIVEIS_TOKENS_DA_MOLDURA
  return (f * (entrada * P.escritaCache + NIVEIS_MAX_TOKENS * P.saida)) / 1e6
}

// ── Avaliação AVULSA pelo app (botão da ficha) ───────────────────────────────────────────────────────────
// Um clique só, sem a etapa que calculava o custo da obra antes (decisão da curadora, 31/12/2026): o custo quase não
// varia entre obras (o prompt corta em 30 reviews) e o que mais pesa é o cache, que a estimativa não via. Os dois números
// abaixo saem das 1.164 mensagens congeladas (catálogo + etapa prioritária, 30/12/2026) e das fórmulas deste arquivo.

/** Mensagem típica: a mediana das 1.164 mensagens congeladas (18.864 caracteres). */
export const NIVEIS_CARACTERES_TIPICOS = 18864
/** A maior das 1.164 mensagens congeladas (39.771 caracteres). */
export const NIVEIS_CARACTERES_MAX_MEDIDOS = 39771

/**
 * O valor aproximado que o botão mostra (US$): mensagem típica, com capa e cache FRIO (o prefixo é escrito, não lido).
 * Avaliação pelo app é avulsa e o cache dura 5 minutos: das 11 chamadas reais do app em 31/12, 6 pagaram a escrita
 * (US$0,18–0,25). Com outra avaliação nos 5 minutos anteriores sai por ~metade. Dá ~US$0,22.
 */
export function custoAproximadoAvulso(): number {
  return (tokensDeEntrada(NIVEIS_CARACTERES_TIPICOS, true) * P.entrada + NIVEIS_PREFIXO_MEDIDO_TOKENS * P.escritaCache + NIVEIS_SAIDA_ESPERADA_TOKENS * P.saida) / 1e6
}

/**
 * O teto fixo que o botão confirma (US$): o máximo garantido da maior mensagem medida, com capa, arredondado para cima
 * em 5 centavos (US$0,614 → US$0,65). Cobre as 1.164 obras medidas; obra cujo máximo passe dele recebe a pergunta de
 * custo do servidor antes de qualquer cobrança.
 */
export const NIVEIS_TETO_AVULSO_USD = Math.ceil(custoMaximoGarantido(NIVEIS_CARACTERES_MAX_MEDIDOS, true, { lote: false }) * 20) / 20

/**
 * Quantos dos próximos pedidos cabem num sublote sem que o teto possa ser passado: o gasto REAL já medido + a soma dos
 * máximos garantidos do sublote ≤ teto. Devolve 0 quando nem um cabe (aí a execução para).
 */
export function quantosCabemNoTeto(maximosDosProximos: readonly number[], gastoRealUsd: number, tetoUsd: number): number {
  let soma = gastoRealUsd
  let n = 0
  for (const m of maximosDosProximos) {
    if (soma + m > tetoUsd) break
    soma += m
    n += 1
  }
  return n
}

/** A folga da trava de orçamento (executor dos testes). */
export const NIVEIS_FOLGA_DO_ORCAMENTO = 1.2

/**
 * Trava de orçamento da fase: o gasto já feito + folga × (esta parte + o resto do plano + a reserva do reenvio) não pode
 * passar do teto. Devolve o motivo quando PARA; null quando pode enviar.
 */
export function travaDoOrcamento(a: { gastoAnteriorUsd: number; planoUsd: number; tetoUsd: number; folga?: number }): string | null {
  const folga = a.folga ?? NIVEIS_FOLGA_DO_ORCAMENTO
  const total = a.gastoAnteriorUsd + folga * a.planoUsd
  return total > a.tetoUsd
    ? `PARADO: gasto anterior US$${a.gastoAnteriorUsd.toFixed(4)} + ${folga} × plano US$${a.planoUsd.toFixed(4)} = US$${total.toFixed(4)} passa do teto de US$${a.tetoUsd}. Nada enviado.`
    : null
}
