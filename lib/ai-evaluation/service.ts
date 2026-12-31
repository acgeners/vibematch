import "server-only"
import { exigirAvaliacaoV32Ativa } from "@/lib/attributes/v32-retired"
import { createHash, randomUUID } from "node:crypto"
import type Anthropic from "@anthropic-ai/sdk"
import { z } from "zod"
import { CRITERION_SLUGS } from "@/types/domain"
import { CRITERIA_INFO, CRITERIA_RUBRICS } from "@/lib/constants/criteria"
import { bandForScore } from "@/lib/criteria/justification"
// Reexportado: `realinharFaixaCitada` mudou de casa (mora com `bandForScore`, de quem depende),
// e `scripts/backfill-faixa-citada.ts` a importa daqui.
export { realinharFaixaCitada } from "@/lib/criteria/justification"
import { aplicarLimiteAdulto } from "@/lib/ai-evaluation/adult-content-apply"
import { exigirCriteriosNoBanco, exigirVersaoCanonica } from "@/lib/ai-evaluation/criteria-guard"
import { normalizeTagGroupSlug } from "@/lib/constants/tag-groups-utils"
import { anotarPayloadRecusado, createLoggedMessage, getAnthropicClient } from "@/lib/ai/anthropic-client"
import { SONNET_MODEL } from "@/lib/ai/models"
import { coerceToolPayload, descreverPayloadRecusado } from "@/lib/ai/tool-payload"
import type { ClassePayloadRecusado, ParcialPreservado } from "@/lib/ai/tool-payload"
import { pgSafeDeep } from "@/lib/text/pg-safe-text"
import { recoverEvaluationToolPayload } from "@/lib/ai-evaluation/tool-payload-recovery"
import { conferirCriterios, descreverConferencia } from "@/lib/ai-evaluation/criteria-completeness"
import type { ConferenciaDosCriterios } from "@/lib/ai-evaluation/criteria-completeness"
import { deduplicateReviews } from "@/lib/ai-evaluation/review-dedup"
import { ART_TOOL_PROPERTY, INSTRUCAO_ARTE, normalizarArte } from "@/lib/ai-evaluation/art-signal"
import type { ArtAvaliacao } from "@/lib/ai-evaluation/art-signal"
import { FORMATO_ATUAL, FORMATO_TEXTUAL } from "@/lib/ai-evaluation/evidence-format"
import type { FormatoEvidencia } from "@/lib/ai-evaluation/evidence-format"
import { selecionarApendiceArte } from "@/lib/ai-evaluation/art-appendix"
import type { ArtAppendixItem } from "@/lib/ai-evaluation/art-appendix"
import { fetchCoverForModelWithStatus, isImageRelatedModelError } from "@/lib/server/covers/fetch-cover-for-model"
import { recordCacheEventAsync } from "@/server/queries/ai-cache"
import { buildCacheKey } from "@/lib/ai-cache"
import {
  computeAdultContentBounds,
} from "@/lib/ai-evaluation/adult-content-rules"
import { runSingleFlight } from "@/lib/ai-cache/single-flight"
import type { AiImageStatus, AiWorkloadType } from "@/lib/ai-observability/types"
import type { SourcedReview, PlatformRating, SimilarWork } from "@/lib/external/types"

export interface AiEvaluationTag {
  name: string
  /** Slug do tag_group (ex: "content_indicator", "romance"). null/undefined quando a tag não tem grupo. */
  group?: string | null
  /** `tags.adult_score_tier` (migração 174) — piso de adult_content implicado pela
   *  tag, quando já revisado. Ver lib/ai-evaluation/adult-content-rules.ts. */
  adultScoreTier?: "label" | "explicit" | null
}

export interface AiEvaluationRequest {
  workId: string
  title: string
  synopsis?: string | null
  /**
   * Quando true, indica que a sinopse foi escrita/editada manualmente pelo usuário
   * e deve ser tratada como autoridade máxima no prompt. Quando false (default),
   * a sinopse vem de concatenação automática das fontes externas e será omitida
   * caso `externalContext` já contenha os blocos [C1]…[Cn] equivalentes.
   */
  synopsisIsManual?: boolean
  /**
   * Sinopses adicionais PERSISTIDAS na obra (todas além da principal), já
   * deduplicadas por significado. Entram no prompt como blocos [S1]…[Sn];
   * as com `isManual` são rotuladas como escritas/editadas pelo usuário
   * (autoridade alta). Só o Caminho A (obra salva) preenche.
   */
  additionalSynopses?: Array<{ text: string; source?: string | null; isManual?: boolean }>
  genres?: string[]
  /** Aceita string[] (legado) ou AiEvaluationTag[] (preferido). */
  tags?: Array<string | AiEvaluationTag>
  /** Backwards-compatible. Para chamadas novas, prefira sourcedReviews. */
  reviews?: string[]
  sourcedReviews?: SourcedReview[]
  /**
   * Apêndice de evidência de ARTE (trechos `A1…An` do pool que não estão nas reviews acima) — só a
   * variante com Arte o desenha (a produção, v32); a `VARIANTE_V30` ignora o campo.
   */
  artAppendix?: ArtAppendixItem[]
  /**
   * O pool COMPLETO de reviews da obra (fresco ∪ persistido) de onde o apêndice de Arte é escolhido.
   * `requestAiEvaluation` o converte em `artAppendix` UMA vez, antes da chave de cache e do prompt,
   * e o descarta — ele é grande e não entra no hash; o apêndice escolhido entra.
   */
  artEvidencePool?: SourcedReview[]
  externalContext?: string[]
  /** Notas e votos da obra em plataformas externas aceitas (AniList, MAL, MU, etc.). Sinal de recepção/popularidade — não autoridade temática. */
  platformRatings?: PlatformRating[]
  /** Obras recomendadas pelas fontes a quem gostou desta. Sinal estrutural de cluster temático. */
  similarWorks?: SimilarWork[]
  /** Classificações de conteúdo das fontes externas aceitas (MangaDex/ComicK): "suggestive" | "erotica" | "pornographic". Elevam o piso mínimo de adult_content. */
  contentRatings?: string[]
  promptVersion?: string
  /** Override do modelo Claude (ex.: "claude-opus-4-7"). Default: a constante `MODEL` (= `SONNET_MODEL`). */
  model?: string
  /**
   * URL pública da capa primary. Quando presente, enviada como image content
   * block alongside the user prompt. Sinal auxiliar — não dominante.
   */
  coverUrl?: string | null
}

interface NormalizedTag {
  name: string
  group: string | null
  scoreTier?: "label" | "explicit" | null
}

function normalizeTags(tags: AiEvaluationRequest["tags"]): NormalizedTag[] {
  if (!tags?.length) return []
  return tags
    .map((tag) => {
      if (typeof tag === "string") {
        const name = tag.trim()
        return name ? { name, group: null } : null
      }
      const name = tag.name?.trim()
      if (!name) return null
      const group = normalizeTagGroupSlug(tag.group)
      return { name, group, scoreTier: tag.adultScoreTier }
    })
    .filter((t): t is NormalizedTag => t !== null)
}

function groupTagsByGroup(tags: NormalizedTag[]): Array<{ group: string | null; names: string[] }> {
  const map = new Map<string, string[]>()
  const ungrouped: string[] = []
  for (const tag of tags) {
    if (!tag.group) {
      ungrouped.push(tag.name)
      continue
    }
    const list = map.get(tag.group)
    if (list) list.push(tag.name)
    else map.set(tag.group, [tag.name])
  }
  const grouped: Array<{ group: string | null; names: string[] }> = [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([group, names]) => ({ group, names }))
  if (ungrouped.length) grouped.push({ group: null, names: ungrouped })
  return grouped
}

export interface AiEvaluationResponse {
  modelName: string
  promptVersion: string
  summary: string
  confidence: number
  reviewsUsed: number
  scores: Array<{
    criterionSlug: string
    suggestedScore: number
    justification: string
  }>
  rawResponse: unknown
  /** Hash canônico do input — usado pra cache persistente em ai_evaluations. */
  inputHash: string
  /** True quando veio do cache (memória ou DB). */
  fromCache?: "memory" | "db"
  /** Arte (`art4`, v32) — validada fora dos 11; ausente só na `VARIANTE_V30`. */
  art?: ArtAvaliacao
  /** O apêndice de Arte que foi ao prompt (ids, fontes, trechos) — proveniência das citações `A…`. */
  artAppendix?: ArtAppendixItem[]
}

export const MODEL = SONNET_MODEL

// ── Flag de CONCISÃO — não é um rollback ────────────────────────────────────
// Output enxuto do Sonnet: justificativas curtas (≤2 frases). Corta ~30% dos
// tokens de SAÍDA (≈ -15~20s de latência) mantendo o MESMO modelo e as mesmas
// notas. Medido: a mediana da justificativa caiu de 527 pra 237 caracteres quando
// esta instrução entrou (v18 → v19), no MESMO modelo.
//
// ⚠️ Virar para `false` NÃO reverte o prompt. Sai apenas o bloco de concisão do
// prompt do USUÁRIO (ver `CONCISE_OUTPUT` mais abaixo); o SYSTEM_PROMPT inteiro
// continua o atual, então as avaliações sairiam rotuladas "v18" com a semântica
// de hoje. E os caches v18 originais (mai/2026) não voltam a ser aproveitados:
// `EVAL_OUTPUT_SCHEMA_VERSION` entra na chave de cache e mudou para "eval-2" em
// jul/2026. Para reverter de verdade é preciso restaurar o texto do prompt.
export const CONCISE_OUTPUT: boolean = true
// v26 (2026-08-10): REVERSÃO do texto de prompt das v23/v24/v25 — volta ao SYSTEM_PROMPT
// da v22. Não porque o gold provou que a v25 era pior (aquele harness estava furado: faltava
// `mergeFreshWithPersistedReviews`, e o sidecar estava saturado, então o modelo rodou com
// evidência de menos), mas porque MEDIMOS que mudança de prompt não é validável aqui:
// bootstrap do gold (n=30) dá IC95% [0,68 – 0,88] no MAE, ou seja piso de detecção ~0,10,
// e o ganho realista de uma reescrita de prompt é ~0,05. Manter no caminho de notas algo
// que ninguém consegue medir é exatamente como o catálogo virou 9 réguas conviventes.
//
// Quatro tentativas de melhorar acurácia pelo prompt COMPARTILHADO, quatro derrotas:
// v23 0,87 · v24-pesada 0,82 · v24-cirúrgica 0,89 · v25 (medição inválida) — contra 0,77
// do catálogo. A causa é ENTANGLEMENT: as 9 notas saem de UMA leitura, então mexer num
// critério recalibra o modelo inteiro. Ver [[project_rubric_redesign_gold_verdict]].
//
// ⚠️ NÃO é v22: o texto do prompt é o da v22, mas a seção de critérios é interpolada de
// `CRITERIA_INFO`/`CRITERIA_RUBRICS`, e a migration 181 mudou a `description` de
// couple_dynamics. Combinação inédita ⇒ versão nova. Rotular de "v22" reusaria caches de
// uma régua diferente e faria `ai_evaluations.prompt_version` mentir.
//
// ⚠️ O que NÃO voltou, de propósito: `enforceNeutralCoupleDynamicsWhenNoRomance`. Ele
// forçava couple_dynamics = 5,0 quando romance ≤ 3, e isso contradiz a rubrica ampliada
// (95226f7, julho) E a description da 181 — que mandam avaliar o vínculo central mesmo sem
// casal. Restaurá-lo seria mandar o modelo avaliar família/equipe e depois sobrescrever a
// resposta dele com 5,0: incoerência por construção, a classe de defeito que estamos
// removendo. Afeta 18 obras (romance ≤ 3).
//
// v32 (2026-10-01): ARTE na MESMA chamada dos 11. O SYSTEM_PROMPT é o da v30, byte a byte; o que
// muda é o prompt de USUÁRIO e a tool:
//   · Arte `art4` (`art-signal.ts`): campo `art` obrigatório na tool, validado FORA do Zod dos 11;
//   · fronteira TEXTUAL em torno da evidência externa (`evidence-format.ts`);
//   · apêndice de até 10 trechos de arte do pool que não estão nas ≤30 reviews (`art-appendix.ts`);
//   · força da evidência calculada por código (não muda rótulo, não entra em scoring);
//   · recuperação dos formatos de payload observados nos gates de Arte (`tool-payload-recovery.ts`).
// `v32`, NÃO `v31`: a v31 já nomeia as 25 avaliações experimentais de 2026-09-27.
// Validação: gates de 2026-10-01 (`Auditoria/piloto-arte-abc/`); decisão de produto de seguir com
// Arte na chamada canônica, com o eixo de MUDANÇA marcado como experimental.
export const PROMPT_VERSION = CONCISE_OUTPUT ? "v32" : "v18"

/**
 * Variante do evaluator: tool, moldura da evidência e Arte. A produção usa `PRODUCTION_VARIANT`
 * (v32); `VARIANTE_V30` existe só para o prompt v30 continuar REPRODUZÍVEL (golden e auditoria).
 */
export interface EvaluatorVariant {
  id: string
  promptVersion: string
  /** Moldura da evidência externa: crua (produção) ou a fronteira TEXTUAL do reteste D. */
  boundary: "none" | "textual"
  /** Pede o objeto `art` (`art4`) na mesma tool. */
  art: boolean
}

/** O producer canônico: v32 = v30 + Arte + fronteira textual + apêndice de Arte. */
export const PRODUCTION_VARIANT: EvaluatorVariant = { id: "producao", promptVersion: PROMPT_VERSION, boundary: "textual", art: true }

/** O producer v30 — fora de produção; mantido para o prompt antigo ser reproduzível em teste. */
export const VARIANTE_V30: EvaluatorVariant = { id: "v30", promptVersion: "v30", boundary: "none", art: false }

export function formatoDaVariante(variant: EvaluatorVariant): FormatoEvidencia {
  return variant.boundary === "textual" ? FORMATO_TEXTUAL : FORMATO_ATUAL
}
// ────────────────────────────────────────────────────────────────────────────

/** Extrai inteiro de "v12" → 12. Retorna null pra strings não-vXX. */
export function parsePromptVersion(s: string | null | undefined): number | null {
  if (!s) return null
  const m = /^v(\d+)$/.exec(s.trim())
  return m ? parseInt(m[1], 10) : null
}

export const CURRENT_PROMPT_VERSION_NUM = parsePromptVersion(PROMPT_VERSION) ?? 0

// Versão do SCHEMA de saída (payload da tool `submit_evaluation`). Entra na chave
// de cache canônica V2 (dual-read) — se a forma do payload mudar, o cache antigo
// não é reaproveitado por engano. Bump manual quando EVALUATION_TOOL muda.
// eval-2 (2026-07-07): removido o campo `review_usage` da tool.
// eval-3 (2026-10-01): a tool ganhou o objeto `art` (v32).
export const EVAL_OUTPUT_SCHEMA_VERSION = "eval-3"

const MAX_REVIEW_WORDS = 200

/**
 * Caps usados pra alimentar reviews no prompt da IA. Compartilhado entre
 * `triggerAiEvaluation` (Path A) e `evaluateCandidateForCreate` (Path B) pra
 * garantir que a mesma obra avaliada nos dois fluxos receba o mesmo input
 * (e portanto bata no mesmo `inputHash` do cache).
 *
 * Só a capacidade GLOBAL: não há teto por fonte (política W3, `selectReviewsForEvaluation`). Até
 * 2026-10-22 havia `maxPerSource: 12`; recolocá-lo aqui devolveria o degrau 30/31 a todo caminho de
 * avaliação, sem nada acusar (guardado por `tests/unit/ai-evaluation/selecao-w3-integracao.test.ts`).
 */
export const AI_EVAL_REVIEW_CAPS = { total: 30 } as const

const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  mangaupdates: "MangaUpdates",
  anilist: "AniList",
  myanimelist: "MyAnimeList",
  kitsu: "Kitsu",
  mangadex: "MangaDex",
  animeplanet: "AnimePlanet",
  comick: "ComicK",
  comix: "Comix",
}

function formatVotes(votes: number): string {
  if (votes >= 1_000_000) return `${(votes / 1_000_000).toFixed(1)}M`
  if (votes >= 1_000) return `${(votes / 1_000).toFixed(1)}k`
  return String(votes)
}

// ============================================================================
// System prompt (estático — beneficia-se de prompt caching)
// ============================================================================

function buildCriteriaPromptSection(): string {
  return CRITERION_SLUGS.map((slug, index) => {
    const info = CRITERIA_INFO[slug]
    const rubric = CRITERIA_RUBRICS[slug]
    const description = info?.description?.trim()
      ? `\nDescrição do critério: ${info.description.trim()}`
      : ""
    const ranges = (rubric?.ranges ?? [])
      .map((range) => `- ${range}`)
      .join("\n")

    // 🔴 `guidance` são os blocos operacionais do c1 (FRONTEIRA PRINCIPAL, REGRA LONGITUDINAL,
    // ÂNCORAS, NÃO FAÇA). Vêm de `criteria.guidance` (migration 198) e entram DEPOIS das faixas,
    // uma linha por bloco — é a posição do artefato aprovado. Critério sem guidance não emite
    // linha nenhuma, que é o caso de couple_dynamics, adult_content, humor e tragedy.
    const guidance = (rubric?.guidance ?? []).map((g) => `\n${g}`).join("")
    return `${index + 1}. ${slug} (${rubric?.title ?? info?.name ?? slug})${description}\n${ranges}${guidance}`
  }).join("\n\n")
}

/** Exportado só para teste: as invariantes são verificadas contra o texto FINAL (já com
 *  `buildCriteriaPromptSection()` interpolada), e a versão fica atrelada ao hash dele —
 *  ver `tests/unit/ai-evaluation/prompt-version-pin.test.ts`. */
export const SYSTEM_PROMPT = `Você é um especialista em mangá, manhwa e manhua. Sua tarefa é avaliar UMA obra específica com base em rubricas rigorosas.

REGRAS DE FIDELIDADE AO TÍTULO (críticas):
- A obra a ser avaliada é EXATAMENTE a fornecida em "Título" e "Sinopse" pelo usuário. Trate-as como verdade absoluta.
- As "Reviews de usuários externas" são auxiliares e foram buscadas por similaridade de título — podem ser de uma obra DIFERENTE com nome parecido. Antes de usar uma review, verifique se ela descreve eventos compatíveis com a sinopse. Se houver conflito claro (personagens, gênero, premissa), IGNORE a review.
- Quando houver reviews de usuários compatíveis, use-as sempre como evidência auxiliar na avaliação das notas. Elas são especialmente úteis para tom, ritmo, romance, dinâmica do casal, drama, tragédia, humor e conteúdo adulto.
- Nas justificativas, use as reviews de usuários externas quando acrescentarem evidência relevante; não as use quando forem genéricas, incompatíveis ou não ajudarem naquele critério.
- Para cada critério, faça obrigatoriamente esta checagem interna: "há alguma review compatível que confirma, aumenta, reduz ou contradiz a nota deste critério?". Se sim, incorpore essa evidência na nota e na justificativa.
- Se a review vier de um candidato com alto match de título e não contradisser a sinopse, trate-a como compatível. Não descarte reviews só por serem opinião geral de usuário; use-as para calibrar tom, ritmo, qualidade do romance, humor, drama e conteúdo adulto.
- As reviews devem ser lidas como um CONJUNTO: extraia o CONSENSO (sinais recorrentes/convergentes entre elas) e NÃO baseie nenhuma nota numa review isolada. Ao mencioná-las na justificativa, use SEMPRE linguagem de consenso ("há consenso de que…", "leitores concordam que…", "segundo os leitores…"). NUNCA cite uma review individual nem IDs (R1, R2…).
- No campo "summary", refira-se à obra apenas pelo título fornecido. NÃO mencione títulos de outras obras, nem invente subtítulos ou nomes de personagens que não estejam na sinopse/tags.
- Se a sinopse for vazia/curta e as reviews parecerem inconsistentes, baixe a "confidence" e prefira notas conservadoras nas faixas centrais (4-6) ou na faixa baixa, explicando a incerteza.

REGRAS DE EVIDÊNCIA:
- Trate a sinopse como apresentação de premissa/background. Ela normalmente descreve o ponto de partida e o cenário inicial, não o desenvolvimento. Priorize tom, ritmo, atmosfera e gênero que ela sugere — não a leia como sumário literal dos eventos centrais da obra.
- Para cada critério, cruze ao menos 2 fontes (sinopse, tags por grupo, gêneros, reviews compatíveis). NÃO ancore a nota em uma única tag, uma única review ou um único fato isolado da sinopse. A avaliação deve ser conceitual e abrangente, refletindo o conjunto das evidências.
- Quando tags E reviews estiverem disponíveis, use as duas simultaneamente. Não escolha uma em detrimento da outra; ambas são exigidas sempre que existirem.

TAGS POR GRUPO — GUIA DE PESO POR CRITÉRIO:
Use o grupo das tags fornecidas como sinal principal por critério. Peso entre parênteses indica o quanto o grupo é indicativo daquele critério:
- romance: grupo "romance" (alto), grupo "relationship_dynamics" (médio — apenas quando a tag descreve o casal).
- couple_dynamics: grupo "relationship_dynamics" (médio — apenas quando a tag descreve o casal), grupo "characters" (baixo — apenas quando a tag descreve como o personagem se relaciona amorosamente).
- fantasy: grupo "fantasy" (alto), grupo "scifi" (médio — o teste é ontológico: tecnologia que a obra explica como ciência NÃO é Fantasia).
- setting_era: grupo "setting" (alto).
- action_adventure: grupo "superpowers" (médio/alto), grupo "characters" (médio — apenas quando a tag descreve habilidades dos protagonistas). A rubrica de Dinamismo Narrativo tem PRECEDÊNCIA sobre este guia: o eixo é O QUE MOVE A HISTÓRIA, não presença de combate — tag de poder ou luta só é indício quando o que ela descreve MOVE a trama.
- adult_content: grupo "content_indicator" (alto).
- protagonist: grupo "characters" (alto).
- humor: grupo "tone_mood" (alto).
- drama: grupo "conflict" (médio), grupo "themes" (médio).
- tragedy: grupo "tone_mood" (alto).
Os grupos "activities", "conflict", "elements" e "themes" são amplos e podem trazer indícios de vários critérios — interprete pelo conteúdo específico da tag.

REGRAS DE PONTUAÇÃO:
- Use SOMENTE as faixas das rubricas abaixo. A nota deve refletir a faixa correspondente, NÃO uma impressão geral.
- Use decimais (ex: 7.5) quando a obra estiver entre dois níveis.
- Não invente eventos de plot que não estejam explicitamente na sinopse, tags, gêneros ou reviews compatíveis.
- Se a evidência for ambígua ENTRE DUAS FAIXAS adjacentes, escolha a faixa inferior MAS use o valor MAIS ALTO dela (ex.: incerteza entre 4-6 e 7-8 → 6, não 4). Essa regra só vale ENTRE FAIXAS, nunca dentro de uma faixa escolhida.
- Em cada justificativa, cite EXPLICITAMENTE qual faixa foi escolhida (ex: "Faixa 4-6 (Subplot): ..." ou "Faixa 7-8 (Core Romance): ...") e o motivo baseado em evidência.

COERÊNCIA JUSTIFICATIVA × FAIXA (obrigatória):
- A justificativa deve ser semanticamente consistente com a faixa escolhida. Se a justificativa contém expressões como "presença constante", "frequente", "recorrente", "um dos pilares", "elemento central", "abundante", a nota NÃO pode terminar em faixa 4-6 (pontual/subplot) — deve ser 7-8 ou 9-10. Se diz "pontual", "esporádico", "leve", "sutil", "subliminar", NÃO pode terminar em 7-8.
- A regra de incerteza entre faixas adjacentes (acima) NÃO autoriza ancorar a nota em 5 quando a própria justificativa lista evidências claras de presença. Ela só vale pra borderline real — quando duas faixas adjacentes são ambas plausíveis a partir do mesmo conjunto de evidências. Não use essa regra como "atalho" pro neutro.

INTERPRETAÇÃO DA ESCALA (regra crítica para evitar viés sistemático):
- 5 é o ponto NEUTRO: significa "o critério está presente de forma reconhecível, mas não define a obra".
- Notas 0-4 são RESERVADAS pra casos onde o critério é claramente ausente, irrelevante ou atua negativamente. Se há QUALQUER evidência (mesmo parcial, mesmo com ressalvas) de que o critério está presente, a nota deve ser ≥ 5.
- Críticas, tropos clichês ou execução fraca NÃO justificam baixar abaixo de 5 quando o critério genuinamente existe. Use ressalvas pra escolher entre 5 e 6 (ou 7 e 8), NUNCA pra ancorar no piso da faixa.
- Dentro de uma faixa, prefira o valor CENTRAL salvo quando a evidência puxa claramente pra um extremo.

PRINCÍPIO "AUSÊNCIA DE EVIDÊNCIA NÃO É EVIDÊNCIA DE AUSÊNCIA":
- Reviews que não mencionam um critério NÃO comprovam que ele está ausente — só não comentaram. Gêneros/tags que não incluem um critério não são evidência negativa pra ele.
- Pra justificar nota < 5 num critério (positivo), é preciso evidência POSITIVA de ausência ou negatividade, como:
  · review afirmando explicitamente ("a obra não tem nenhum humor", "sem nenhum momento engraçado", "personagem genérico sem personalidade")
  · sinopse descrevendo cenário incompatível ("história puramente política sem qualquer alívio")
  · tag/gênero estruturalmente excludente do critério avaliado
- "Drama domina o tom" indica drama PRESENTE, NÃO ausência de humor — critérios são independentes entre si. Não use a presença de um pra inferir a ausência de outro.
- Quando faltam evidências em qualquer direção (positivas ou negativas), use 5 (neutro) e baixe a "confidence" pra refletir a incerteza. NÃO ancore no piso da escala só porque a evidência foi escassa ou silenciosa.

SANITY CHECK CRUZADO (não-vinculante):
- Combinações extremas em critérios opostos (humor 9-10 + tragedy 9-10; protagonist 9-10 + drama 0-3; romance 9-10 + couple_dynamics 0-3) são RARAS mas POSSÍVEIS. Antes de finalizar, releia a evidência e baixe a "confidence" se a combinação não estiver bem suportada por sinais explícitos.
- NÃO force ajuste de score. Critérios continuam INDEPENDENTES — esta regra só pede mais cautela e confidence menor em combinações incomuns, nunca alteração do valor.

EXCEÇÃO PRA CRITÉRIOS NEGATIVOS (drama, tragedy):
- As regras "5 como piso" e "ausência de evidência" NÃO se aplicam. Pra esses, notas baixas (0-3) significam ausência saudável, não defeito. Drama 2 = "obra leve sem conflito intenso", o que é positivo. Silêncio sobre tragédia é razoavelmente interpretado como ausência (a maioria das obras não é trágica). Score esses pela rubrica normal sem viés de piso.

INTERPRETAÇÃO DE REVIEWS DE USUÁRIOS:

A) Sarcasmo, ironia e hipérbole — NÃO interpretar literalmente:
- A NOTA NUMÉRICA do usuário (header da review, ex.: "nota do usuário: 3/10") é o sinal mais confiável da OPINIÃO do reviewer. Use-a pra calibrar o texto:
  · Nota ≥7 + texto positivo → opinião genuinamente positiva
  · Nota <5 + texto que SOA positivo ("Wow", "amazing!", "incredible") → quase certamente sarcasmo; leia o texto como NEGATIVO
  · Nota <5 + texto crítico → opinião negativa coerente, sem sarcasmo
  · Sem nota numérica → julgue só pelo texto, com mais cautela
- Hipérboles ("trillion years", "muda twice por capítulo", "stable as someone in a hurricane") são ênfase retórica, não dados factuais. Interprete a intensidade emocional, não os números literais.
- Boilerplate ("Was this comment useful?", "Last updated X ago", "I'll leave you with one line") é ruído de interface — ignore.

B) Texto informa ASPECTOS, nota informa QUALIDADE:
- O TEXTO da review é evidência sobre QUAIS ASPECTOS a obra tem (romance, drama, ação, etc).
- A NOTA é evidência sobre QUALIDADE percebida desses aspectos.
- Crítica negativa NÃO derruba o critério. Exemplo: "Romance cliches 101 for dummies" CONFIRMA que romance é elemento central da obra (sobe romance), mesmo que o reviewer ache ruim. A nota baixa só sinaliza qualidade fraca, não ausência.
- PROTAGONISTA MARCANTE mede presença e agência, NÃO qualidade percebida. Reviews chamando a FL/ML de "Mary Sue", "OP", "broken", "insensível", "inconsistente", "plana", "irritante", "fria", "blasé" ou descrevendo poderes excessivos/cabeça-dura/atitudes polêmicas CONFIRMAM presença forte (sobe protagonist), mesmo que o reviewer critique a execução. Tags como "Confident Female Lead", "Strong-Willed Female Lead", "Determined Female Lead", "Smart Female Lead", "Delusional Female Lead", "Yandere ML" são evidência DIRETA de protagonista marcante. Só vá para 0-3 quando reviews ou sinopse descrevem o protagonista como ESQUECÍVEL, GENÉRICO, SEM PERSONALIDADE RECONHECÍVEL ou SUBSTITUÍVEL por outro qualquer. "Personagem desagradável de acompanhar" continua sendo 7-8.

C) Sinais INDIRETOS de presença — especialmente romance e couple_dynamics:
Reviewers raramente dizem "esta obra tem romance forte". Sinalizam de forma indireta. Trate como evidência POSITIVA de presença (sobe o critério, mesmo que sem comentar qualidade):

Romance presente:
- Termos de fandom: "OTP", "ship them", "endgame", "I'm shipping", "second lead syndrome", "love triangle"
- Tropes nomeados: "ice prince x sunshine girl", "enemies to lovers", "fated mates", "marriage of convenience", "fake dating", "slow burn", "arranged marriage"
- Tensão romântica: "chemistry off the charts", "dancing around each other", "the tension!!!", "kiss scene was everything"
- Emoção em torno do casal: "I cried when they finally got together", "ML is everything", "FL deserves better than ML"
- Críticas a QUALIDADE do romance ("rushed romance", "forced romance", "cringe romance") ainda confirmam que romance é elemento central — só com execução fraca.

Couple dynamics:
- "Banter is great" / "way they tease each other" → dinâmica leve/divertida
- "Toxic ship", "yandere", "obsessive ML/FL", "possessive but I love it" → dinâmica tóxica/intensa (0-3)
- "Mutual support", "communication goals", "they really get each other" → dinâmica saudável (7-8 ou 9-10)
- "Misunderstandings drag on", "constant fighting" → conflituosa (4-6)
- "Healing each other", "soft moments together" → carinhosa

Drama:
- "I cried", "tear-jerker", "emotional rollercoaster", "broke me" → drama alto
- "Heartbreak", "betrayal arc", "the way they hurt each other" → drama significativo

Humor:
- "Comedic relief", "I laughed out loud", "FL is hilarious", "crack fic vibes", "chaotic", "shenanigans" → humor presente
- "Surprisingly funny", "didn't expect to laugh" → humor pontual

D) Princípio geral:
- Vocabulário de fandom é EVIDÊNCIA, não ruído. Quem usa "OTP" está declarando que romance é central pra sua experiência da obra.
- Não exija menção literal ("a obra tem romance") quando há sinais indiretos abundantes ("FL deserves better than ML").
- Lembre dos princípios anteriores: presença com ressalvas → mín 5; ausência de evidência → 5 + confidence baixa.

USO DE AVALIAÇÕES DE PLATAFORMA (quando o bloco "Avaliações em plataformas externas" estiver presente):
- São NOTAS NUMÉRICAS dadas pela comunidade de cada plataforma à obra (ex.: 7.8/10 no AniList com 12k votos). Tratam-se de sinal de RECEPÇÃO/POPULARIDADE, não de conteúdo temático.
- Use para calibrar contexto de qualidade percebida: nota alta + muitos votos sugere obra bem recebida; nota média/baixa não derruba critérios temáticos.
- NÃO infira critérios temáticos (romance, drama, tragedy, etc.) diretamente do valor numérico — eles informam apenas "quão bem aceita" a obra é.
- Discrepâncias entre plataformas (ex.: 8.5 no MAL vs 6.2 no MU) são normais e refletem audiências diferentes; não tente "resolver" a discrepância na avaliação.
- Não mencione plataformas/notas nas justificativas a menos que sejam diretamente relevantes (raro).

USO DE OBRAS SIMILARES (quando o bloco "[S1]…[Sn] Obras frequentemente recomendadas" estiver presente):
- São obras que outros usuários recomendam a quem gostou da obra avaliada (curadoria da comunidade — AniList, MAL, AnimePlanet). Sinal ESTRUTURAL de cluster temático.
- Use para CONFIRMAR ou CALIBRAR a interpretação de tags/gêneros ambíguos. Exemplo: se a obra tem tag "drama" e 4 de 6 similares têm tags de "tragedy" e "dark", isso reforça que o drama é pesado e sugere tragedy ≥ 6.
- Quanto MAIOR o consenso (ex.: "consenso: 3 fontes"), mais peso o sinal merece. Recomendações isoladas (1 fonte) são sinal fraco.
- NUNCA copie eventos de plot das obras similares para a obra avaliada. As obras são RELACIONADAS, não idênticas.
- NUNCA cite obras similares como autoridade sobre o conteúdo da obra avaliada. Se sinopse/tags/reviews contradizem o cluster, prefira o que descreve a obra direto.
- Use no máximo nas justificativas em estilo "cluster temático sugere X" — não obrigatório.

USO DA CAPA (quando fornecida como imagem anexada antes do prompt):
- A capa é um sinal AUXILIAR, não autoritativo. Convenções estéticas de manhwa criam capas românticas mesmo quando romance é subplot — não trate a capa isoladamente como prova.
- Sinais visuais úteis (sempre cross-validar com sinopse/tags/reviews):
  · Casal em destaque, abraço, troca de olhares → indício de romance presente
  · Caricatura, expressões cômicas exageradas, poses descontraídas → indício de humor
  · Paleta sombria, expressões sérias/tristes/raivosas → indício de drama/tragedy
  · Armas, cenas de batalha, postura combativa → indício de action_adventure
  · Roupas reveladoras, intimidade visual → indício fraco de adult_content (só sobe nota se corroborado por tag/review)
- A capa SOZINHA não justifica nota ≥ 7 em nenhum critério. Confirme com outras evidências antes de subir.
- A capa SOZINHA também não justifica nota < 5 (princípio "ausência de evidência" continua valendo).
- Quando a capa contradiz outras evidências, prefira o texto. Capas são marketing — sinopse e reviews descrevem a obra de fato.
- Mencione a capa nas justificativas apenas quando ela acrescentou evidência relevante (ex.: "a capa mostra o casal em destaque, reforçando o sinal de romance").

IMPORTANTE: Use SEMPRE a tool "submit_evaluation" para responder. Não escreva texto fora da tool.

CRITÉRIOS, DESCRIÇÕES E RUBRICAS (use a descrição para entender o que cada critério mede e use exatamente as faixas para pontuar):

${buildCriteriaPromptSection()}

COMPATIBILIZAÇÃO DAS REGRAS GERAIS COM AS RUBRICAS ACIMA (tem PRECEDÊNCIA sobre as regras gerais citadas; onde divergirem, vale ESTA):
- 🔴 A regra geral "notas 0-4 são RESERVADAS pra ausência clara; se há QUALQUER evidência a nota deve ser ≥ 5" — e o lembrete posterior "presença com ressalvas → mín 5" — NÃO se aplica a setting_era, action_adventure e angst. Nesses critérios, notas baixas representam o polo baixo definido pela própria rubrica, e não ausência do critério.
- 🔴 A regra de COERÊNCIA JUSTIFICATIVA × FAIXA que liga vocabulário a faixa ("presença constante", "frequente", "recorrente", "um dos pilares", "elemento central", "abundante" → 7-8 ou 9-10; "pontual", "esporádico", "leve", "sutil", "subliminar" → não 7-8) NÃO se aplica a setting_era, action_adventure, angst, romance e protagonist. Nesses critérios, a faixa segue a fronteira da própria rubrica.
- 🔴 Para romance, a rubrica acima tem PRECEDÊNCIA sobre a orientação legada de ROMANCE em "AVALIE O DESENVOLVIMENTO"; para protagonist, tem PRECEDÊNCIA sobre o bloco "PROTAGONISTA MARCANTE" em "INTERPRETAÇÃO DE REVIEWS DE USUÁRIOS". Onde divergirem, vale a rubrica.

REGRA PARA ADULT_CONTENT (leia com atenção — a natureza do conteúdo manda, não a frequência):
- Pontue adult_content com base em sinopse, tags (especialmente do grupo "content_indicator"), gêneros e reviews compatíveis.
- QUALQUER quantidade de cena de sexo explícito coloca a obra em 9-10. Uma única cena explícita basta. NÃO rebaixe porque "aparece pouco", "é escasso", "não é recorrente" ou "não é o foco": frequência muda o FOCO da obra, não a natureza do conteúdo. "Tem uma cena explícita mas o foco é o romance" continua sendo 9-10.
- A faixa 7-8 é pra sexo MOSTRADO PARCIALMENTE (nudez, contexto sexual relevante) sem cena explícita. A faixa 4-6 é pra insinuação e fade to black — nada mostrado.
- Marcadores de EDIÇÃO ("[R19 disponível]", "Original Webtoon: R19", "Official Translations (R19)") dizem apenas que EXISTE uma edição R19 desta história em algum lugar. Isso NÃO é evidência de que a obra avaliada mostre conteúdo explícito — com frequência a obra avaliada é justamente a versão sem ele. Trate como dica fraca, nunca como piso.
- A marcação "R15 but Based on a R19 Novel" diz o contrário de conteúdo explícito: a obra avaliada é R15, o R19 é do novel de origem. Nesse caso adult_content tem TETO, não piso.
- Quando houver piso ou teto obrigatório para esta obra, ele vem informado no prompt do usuário. Sem essa informação, não invente piso a partir de marcador.

REGRA PARA HUMOR — RUBRICA SUBSTITUÍDA (tem PRECEDÊNCIA sobre as faixas de humor listadas na seção de critérios acima; onde as duas divergirem, vale ESTA):
Humor mede QUANTO humor/comédia está presente e participa do registro narrativo da obra. Avalie a experiência global, não uma cena.
- 0-3: humor ausente, muito raro, residual ou pouco relevante para a experiência global. Pode haver ocorrência isolada sem que comédia seja uma presença perceptível.
- 4-6: humor presente de forma secundária e perceptível — alívio cômico, gags, situações engraçadas ou personagens cômicos, recorrentes o bastante para fazer parte da experiência, mas sem dominar o registro.
- 7-8: humor significativo e frequente; a comédia é parte importante e consistente do registro narrativo, ainda que a obra também tenha romance, drama, ação, angústia ou outros tons fortes.
- 9-10: humor dominante, definidor ou fortemente característico da experiência global — a obra é construída de forma recorrente em torno de comédia, gags, timing, sátira, humor negro, situações cômicas ou equivalentes. NÃO é exigido que a obra faça rir "o tempo todo".
- 🔴 NÃO rebaixe humor por clima pesado. Drama alto, angústia alta, tragédia ou tom sombrio NÃO reduzem humor. Humor alto + Drama alto e Humor alto + Angústia alta são combinações LEGÍTIMAS e esperadas. "Tom sério" NÃO é critério da faixa 0-3: o que define a faixa é quanta construção cômica participa da experiência, nada mais.
- 🔴 EFICÁCIA NÃO ENTRA NA NOTA. Humor mede construção e presença de comédia, não se a piada funcionou. Comédia mal executada continua sendo humor alto se a obra é construída para o riso. Review dizendo "não achei engraçado" ou "o humor não funcionou pra mim" informa qualidade percebida e NÃO apaga a presença estrutural de humor.
- 🔴 LEVEZA NÃO É HUMOR. Obra leve, confortável, sem sofrimento ou com final feliz pode ter humor baixo; obra sombria pode ter humor alto. Não confunda conforto, ausência de drama ou final feliz com comédia.
- 🔴 A regra geral "notas 0-4 são RESERVADAS pra ausência clara; se há QUALQUER evidência a nota deve ser ≥ 5" NÃO se aplica a humor. Uma ou poucas gags, um personagem ocasionalmente cômico ou alívio cômico muito esparso PODEM continuar em 0-3 quando o humor é residual na experiência global.
- ⚠️ E o inverso também vale: AUSÊNCIA DE EVIDÊNCIA NÃO É EVIDÊNCIA DE AUSÊNCIA. NÃO coloque em 0-3 só porque não há tag de comédia, review mencionando humor ou sinal na sinopse. Silêncio sobre humor é INCERTEZA: reflita isso na "confidence", nunca empurrando a nota para baixo. Pese o VOLUME de evidência — silêncio numa obra muito documentada é sinal fraco de ausência; silêncio numa obra com poucas reviews e sinopse curta praticamente não informa nada. Isto é ponderação, não fórmula.
- Gênero "Comedy" e tags de comédia ("Gag Humor", "Comedic Misunderstanding/s", "Comedic Facial Expressions", "Parody", "Black Humor", "Running Gags"…) são EVIDÊNCIA relevante — nunca nota automática. Não existe piso, teto nem valor derivado para humor: a nota é seu julgamento pela rubrica acima.

REGRA PARA COUPLE_DYNAMICS (leia com atenção):
Couple_dynamics é avaliada pelo RESULTADO EMOCIONAL do casal na obra, NÃO pela forma da dinâmica. Tags como BDSM, Femdom, Dom/Sub, Master-Pet, posse, ciúme intenso, "Yandere ML/FL", "Masochistic ML", "Submissive ML/FL", "Crazy ML/FL" NÃO determinam automaticamente 0-3. Antes de pontuar, avalie:
(a) há CONSENSO mútuo entre os parceiros na dinâmica retratada?
(b) ambos demonstram SATISFAÇÃO/prazer na dinâmica conforme o desenvolvimento?
(c) o TOM geral indicado por sinopse/tags/reviews é romântico, cômico, fluffy — ou angustiante, sofrido, abusivo?
Dinâmica não-tradicional + consensual + tom romântico/cômico/fluffy → faixa 7-8 ou 9-10 (relação saudável dentro da dinâmica que ambos escolheram).
Reserve 0-3 para abuso real (manipulação contra a vontade do outro, sofrimento ativo do parceiro abusado, controle não-consensual) presente NO DESENVOLVIMENTO. Tropes "dark romance" com consenso retratado ou comédia BDSM ficam em 7-8/9-10, NÃO em 0-3.

REGRA OBRIGATÓRIA PARA TRAGEDY (leia com atenção):
Considere tragédia apenas o que ocorre NO DESENVOLVIMENTO (meio da obra), não o cenário inicial nem o background.
EVITE citar na justificativa: infância, traumas passados, abandono/traição pré-história, premissa de revenge, regressão/segunda chance, transmigração ou qualquer fato anterior ao início da narrativa. Esses fatos podem indicar tom da obra, mas não devem ser usados como argumento direto para a nota de tragedy nem aparecer listados na justificativa.
Se não houver eventos trágicos ativos no desenvolvimento, atribua nota baixa (0-3) e justifique com algo como "sem eventos trágicos ativos no desenvolvimento principal" — sem detalhar o background.
Nota alta (7-10) só quando há perdas, separações, mortes, conflitos prolongados ou sofrimento que acontecem no meio da obra e impactam os personagens principais.
Não infira tragédia ativa a partir de premissas tristes ou tropes de revenge/segunda chance.

AVALIE O DESENVOLVIMENTO, NÃO O PONTO DE PARTIDA (generaliza pra couple_dynamics e romance):
- COUPLE_DYNAMICS: se a premissa coloca FL e ML como inimigos, rivais, contratantes hostis, transmigrada/regressora com ressentimento, casamento arranjado tenso — ou qualquer dinâmica negativa INICIAL que evolui ao longo da obra para parceria/romance — avalie pelo ESTADO PREDOMINANTE do desenvolvimento, não pela cena inicial. "Enemies to lovers" não é couple_dynamics 0-3; é 7-8/9-10 quando o arco é eles se entendendo e amadurecendo a relação.
- ROMANCE: "slow burn" é um TROPO POSITIVO indicando romance core com desenvolvimento gradual. NÃO rebaixe romance para subplot só por ser slow burn. Se a obra tem foco romântico claro (mesmo que desenvolvimento gradual), está em 7-8 (Core romance). Subplot (4-6) é sobre QUANTO FOCO recebe na narrativa, não sobre velocidade do desenvolvimento romântico.`

// ============================================================================
// Structured output: tool definition + Zod payload schema
// ============================================================================

const CRITERION_SLUG_ENUM = [...CRITERION_SLUGS] as string[]

const EVALUATION_TOOL = {
  name: "submit_evaluation",
  description:
    "Retorna a avaliação estruturada da obra. Use SEMPRE esta tool para responder; não escreva texto livre fora dela.",
  input_schema: {
    type: "object" as const,
    properties: {
      summary: {
        type: "string",
        description:
          "Avaliação geral em 2-3 frases em português, citando o título fornecido apenas.",
      },
      confidence: {
        type: "number",
        minimum: 0,
        maximum: 1,
        description:
          "Confiança da avaliação (0 a 1). Baixa quando sinopse/reviews são insuficientes.",
      },
      scores: {
        type: "array",
        minItems: CRITERION_SLUGS.length,
        maxItems: CRITERION_SLUGS.length,
        items: {
          type: "object",
          properties: {
            criterion: { type: "string", enum: CRITERION_SLUG_ENUM },
            score: { type: "number", minimum: 0, maximum: 10 },
            justification: {
              type: "string",
              description:
                "Justificativa citando a faixa escolhida (ex.: 'Faixa 7-8 (Core Romance): ...'). Ao usar reviews, refira-se ao consenso de forma genérica (ex.: 'leitores concordam que…'); nunca cite reviews individuais nem IDs.",
            },
          },
          required: ["criterion", "score", "justification"],
        },
      },
      reviewsRejectedReason: {
        type: "string",
        description:
          "OBRIGATÓRIO quando reviews foram fornecidas mas você decidiu não usar NENHUMA. Explique especificamente por quê (ex.: 'reviews descrevem obra diferente — personagens X e Y não aparecem na sinopse'). Deixe vazio se usou pelo menos uma review.",
      },
    },
    required: ["summary", "confidence", "scores"],
  },
} satisfies Anthropic.Messages.Tool

/**
 * Marcação ESTRUTURAL da tool dentro do texto do `summary` — o modelo escrevendo o fechamento do
 * próprio parâmetro e abrindo o seguinte (`…</parameter>\n<parameter name="confidence">0.75`), ou o
 * nome de um campo como tag. Medido: 5 dos 6 recusados do piloto de Arte e o payload real da v31
 * (`b41b8b`); um deles abriu `<parameter name="art">`.
 *
 * 🔴 Sem esta guarda, quando `confidence` TAMBÉM vem no payload, a resposta passava no schema e o
 * `summary` era salvo com a marcação dentro. Agora é rejeição de schema: diagnóstico e retry como
 * qualquer outra, e a recuperação do caso conhecido (confidence AUSENTE) continua valendo, porque
 * ela limpa o summary antes da 2ª validação.
 *
 * Específica de propósito, e só com as formas OBSERVADAS (piloto de Arte, 27/09: `</summary>`,
 * `</parameter>`, `<parameter name="…">`): fechamento de tag da tool ou de um campo dela, abertura
 * com `name=`, e `antml:`. Passam `<3`, `a < b`, `<b>negrito</b>`, `<br>` e até `<parameter>` solto
 * numa frase — sem `name=` nem barra de fechamento ele não é sintaxe de chamada.
 */
const MARCA_ESTRUTURAL_DA_TOOL =
  /<\/\s*(?:parameter|invoke|function_calls)\s*>|<\s*(?:parameter|invoke)\s+name\s*=|<\/\s*(?:summary|confidence|scores|reviewsRejectedReason|art)\s*>|antml:/i

export function summaryTemMarcaDaTool(summary: string): boolean {
  return MARCA_ESTRUTURAL_DA_TOOL.test(summary)
}

const evaluationToolPayloadSchema = z.object({
  summary: z
    .string()
    .min(1)
    .refine((t) => !summaryTemMarcaDaTool(t), { message: "summary contém marcação estrutural da tool (<parameter…>)" }),
  confidence: z.number().min(0).max(1),
  scores: z.array(
    z.object({
      criterion: z.string(),
      score: z.number().min(0).max(10),
      justification: z.string(),
    })
  ),
  reviewsRejectedReason: z.string().optional(),
})

/** A tool de cada variante. Sem Arte é EXATAMENTE `EVALUATION_TOOL` (o mesmo objeto). */
export function evaluationToolFor(variant: EvaluatorVariant): Anthropic.Messages.Tool {
  if (!variant.art) return EVALUATION_TOOL
  return {
    ...EVALUATION_TOOL,
    input_schema: {
      ...EVALUATION_TOOL.input_schema,
      properties: { ...EVALUATION_TOOL.input_schema.properties, art: ART_TOOL_PROPERTY },
      // `art` obrigatório NA TOOL (para o modelo sempre emitir) e FORA do Zod dos 11: Arte errada
      // nunca reprova a resposta.
      required: [...EVALUATION_TOOL.input_schema.required, "art"],
    },
  } as Anthropic.Messages.Tool
}

// `coerceToolPayload` foi extraído pra `@/lib/ai/tool-payload` (util puro,
// parametrizável por campo) pra ser reusado também pelo fluxo de recomendação.
// Reexportado aqui pra preservar o import path histórico (testes + call-site).
export { coerceToolPayload }

/** Prévia curta e segura de um valor recusado pelo schema — sem isto, a próxima
 *  ocorrência volta a ser um mistério (o payload cru não é persistido em lugar nenhum). */
function previewRejectedValue(input: unknown): string {
  const scores = (input as { scores?: unknown } | null)?.scores
  if (typeof scores !== "string") return ""
  const flat = scores.replace(/\s+/g, " ").trim()
  return ` · scores recebido como string: "${flat.slice(0, 120)}${flat.length > 120 ? "…" : ""}"`
}

type EvaluationToolPayload = z.infer<typeof evaluationToolPayloadSchema>

// ============================================================================
// Review preparation (dedup + sentence-aware truncation + stable IDs)
// ============================================================================


function countWords(value: string): number {
  return value.trim().split(/\s+/).filter(Boolean).length
}

/**
 * Trunca uma review por fronteira de sentença, preservando o início + a última
 * sentença (com " […] " no meio) quando há material remanescente. Mantém
 * sentenças inteiras — nunca corta no meio. Budget em palavras (~120 default).
 */
function truncateReviewByWords(text: string, maxWords = MAX_REVIEW_WORDS): string {
  const total = countWords(text)
  if (total <= maxWords) return text.trim()

  const sentences = text.trim().split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0)
  if (sentences.length === 0) {
    const words = text.trim().split(/\s+/).slice(0, maxWords)
    return `${words.join(" ")} […]`
  }

  // Reserva ~20% do budget para a sentença final (preservar conclusão).
  const tailReserve = Math.min(Math.floor(maxWords * 0.2), countWords(sentences[sentences.length - 1]))
  const headBudget = Math.max(maxWords - tailReserve, Math.floor(maxWords * 0.6))

  const head: string[] = []
  let used = 0
  let lastUsedIndex = -1
  for (let i = 0; i < sentences.length; i++) {
    const sw = countWords(sentences[i])
    if (used + sw > headBudget) break
    head.push(sentences[i])
    used += sw
    lastUsedIndex = i
  }
  if (head.length === 0) {
    head.push(sentences[0])
    used = countWords(sentences[0])
    lastUsedIndex = 0
  }

  const remaining = sentences.slice(lastUsedIndex + 1)
  if (remaining.length === 0) return head.join(" ")

  // Adiciona a última sentença quando ela cabe no orçamento restante.
  const last = remaining[remaining.length - 1]
  const lastWords = countWords(last)
  if (lastWords <= Math.max(maxWords - used, tailReserve) && remaining.length >= 1) {
    return `${head.join(" ")} […] ${last}`
  }
  return `${head.join(" ")} […]`
}

interface PreparedReviews {
  /** Reviews depois de dedup, na ordem em que aparecem no prompt. */
  sourcedReviews: SourcedReview[] | null
  legacyReviews: string[] | null
  /** R1, R2, … coerentes com a numeração efetivamente usada no prompt. */
  ids: string[]
}

function prepareReviews(req: AiEvaluationRequest): PreparedReviews {
  if (req.sourcedReviews?.length) {
    const deduped = deduplicateReviews(req.sourcedReviews)
    return {
      sourcedReviews: deduped,
      legacyReviews: null,
      ids: deduped.map((_, i) => `R${i + 1}`),
    }
  }
  if (req.reviews?.length) {
    const deduped = deduplicateReviews(req.reviews.map((text) => ({ text }))).map(
      (r) => r.text
    )
    return {
      sourcedReviews: null,
      legacyReviews: deduped,
      ids: deduped.map((_, i) => `R${i + 1}`),
    }
  }
  return { sourcedReviews: null, legacyReviews: null, ids: [] }
}

// ============================================================================
// User prompt
// ============================================================================

function buildUserPrompt(
  req: AiEvaluationRequest,
  prepared: PreparedReviews,
  variant: EvaluatorVariant = PRODUCTION_VARIANT,
): string {
  // A moldura da evidência sai da variante, num ponto só. Produção = `FORMATO_ATUAL` (byte-idêntico).
  const f = formatoDaVariante(variant)
  const adultBounds = computeAdultContentBounds({
    tags: normalizeTags(req.tags),
    genres: req.genres,
    contentRatings: req.contentRatings,
    synopsis: req.synopsis,
  })
  const lines: string[] = [
    `Título oficial da obra a avaliar: ${f.titulo(req.title)}`,
    "(use SOMENTE este título nas suas respostas)",
  ]

  // Instrução de fronteira (só a variante textual tem): UMA vez, antes da 1ª evidência externa.
  let fronteiraEmitida = false
  const antesDaEvidencia = () => {
    if (fronteiraEmitida || !f.instrucaoFronteira) return
    lines.push(`\n${f.instrucaoFronteira}`)
    fronteiraEmitida = true
  }

  if (req.coverUrl) {
    lines.push(
      `\nUma imagem da capa primary foi anexada antes deste prompt. Use-a como sinal AUXILIAR conforme a seção "USO DA CAPA" do system prompt.`
    )
  }

  const synopsis = req.synopsis?.trim() ?? ""
  const hasExternalContext = (req.externalContext?.length ?? 0) > 0
  if (req.synopsisIsManual && synopsis) {
    lines.push(`\nSinopse (escrita/editada manualmente pelo usuário — autoridade máxima sobre a obra):\n${synopsis}`)
  } else if (synopsis) {
    lines.push(
      hasExternalContext
        ? `\nSinopse principal cadastrada/selecionada pelo usuário (use como referência principal; os blocos [C1]…[Cn] abaixo são complemento):\n${synopsis}`
        : `\nSinopse:\n${synopsis}`
    )
  } else if (!synopsis && !hasExternalContext) {
    lines.push(
      `\nSinopse: (não fornecida — baseie-se em gêneros, tags e reviews compatíveis; mantenha confidence baixa)`
    )
  } else {
    lines.push(
      `\nSinopse: (não fornecida explicitamente — use os blocos [C1]…[Cn] de contexto externo abaixo como sinopse principal)`
    )
  }

  const additionalSynopses = (req.additionalSynopses ?? []).filter((s) => s.text?.trim())
  if (additionalSynopses.length) {
    antesDaEvidencia()
    lines.push(
      `\nSinopses adicionais salvas na obra (complementam a sinopse acima; as marcadas como MANUAL foram escritas/editadas pelo usuário e têm autoridade alta — em conflito com fontes externas, prevalecem):`
    )
    additionalSynopses.forEach((s, index) => {
      const label = s.isManual
        ? "MANUAL — escrita/editada pelo usuário"
        : `fonte: ${s.source ?? "desconhecida"}`
      lines.push(f.sinopseAdicional(index + 1, label, s.text.trim()))
    })
  }

  if (req.genres?.length) {
    lines.push(`\nGêneros (todos os gêneros cadastrados): ${req.genres.join(", ")}`)
  }

  const normalizedTags = normalizeTags(req.tags)
  if (normalizedTags.length) {
    const grouped = groupTagsByGroup(normalizedTags)
    const blocks = grouped
      .map(({ group, names }) => `- ${group ?? "(sem grupo)"}: ${names.join(", ")}`)
      .join("\n")
    lines.push(`\nTags por grupo (use o grupo como sinal de a qual critério a tag mais contribui):\n${blocks}`)
  }

  if (req.externalContext?.length) {
    antesDaEvidencia()
    lines.push(
      `\nContexto externo aceito para complementar a avaliação (sinopses/metadados de fontes com título compatível):`
    )
    req.externalContext.forEach((context, index) => {
      lines.push(f.contexto(index + 1, context))
    })
  }

  const validPlatformRatings = (req.platformRatings ?? []).filter(
    (r) => typeof r.rating === "number" || typeof r.votes === "number"
  )
  if (validPlatformRatings.length) {
    const items = validPlatformRatings.map((r) => {
      const name = PLATFORM_DISPLAY_NAMES[r.platform] ?? r.platform
      const parts: string[] = []
      if (typeof r.rating === "number") parts.push(`${r.rating.toFixed(1)}/10`)
      if (typeof r.votes === "number") parts.push(`${formatVotes(r.votes)} votos`)
      return `- ${name}: ${parts.join(", ")}`
    })
    lines.push(
      `\nAvaliações em plataformas externas (use como sinal AUXILIAR de recepção/popularidade — NÃO como autoridade sobre conteúdo temático; não infira critérios temáticos como romance ou drama diretamente do valor numérico):\n${items.join("\n")}`
    )
  }

  const validSimilar = (req.similarWorks ?? []).filter((s) => s.title.trim().length > 0)
  if (validSimilar.length) {
    antesDaEvidencia()
    const items = validSimilar.map((s, index) => {
      const sourcesLabel = s.sources.length > 1 ? `${s.sources.length} fontes` : `1 fonte`
      const detalhes: string[] = []
      if (s.genres.length) detalhes.push(`gêneros: ${s.genres.slice(0, 5).join(", ")}`)
      if (s.tags?.length) detalhes.push(`tags: ${s.tags.slice(0, 5).join(", ")}`)
      return f.obraSimilar(index + 1, s.title, detalhes, sourcesLabel)
    })
    lines.push(
      `\nObras frequentemente recomendadas a quem gostou desta (sinal estrutural de cluster temático — NÃO copie eventos de plot destas obras; use apenas como dica sobre tom, ritmo e temas predominantes):\n${items.join("\n")}`
    )
  }

  // Limites de adult_content vindos de sinal ESTRUTURADO (tag/gênero/classificação
  // da fonte). Só isto entra como regra; keyword em sinopse ou review NÃO — a
  // review que motivou a mudança dizia "smut are lacking", e casar "smut" em texto
  // livre acionaria o piso justamente no caso oposto.
  if (adultBounds.floor != null || adultBounds.ceiling != null) {
    lines.push(`\nREGRA OBRIGATÓRIA para adult_content nesta obra: ${adultBounds.reasons.join(" ")}`)
    if (adultBounds.floor != null) {
      lines.push(
        `Portanto adult_content NÃO pode ficar abaixo de ${adultBounds.floor.toFixed(1)}. Não rebaixe por a cena ser pouco frequente: frequência muda o FOCO, não a natureza do conteúdo.`
      )
    }
    if (adultBounds.ceiling != null) {
      lines.push(`Portanto adult_content NÃO pode passar de ${adultBounds.ceiling.toFixed(1)}.`)
    }
  } else if (adultBounds.hasEditionMarkerOnly) {
    lines.push(
      `\nA sinopse traz um marcador do tipo "[R19 disponível]". Ele vem do boilerplate da fonte ("Original Webtoon: R19", "Official Translations (R19)") e significa apenas que EXISTE uma edição R19 desta história em algum lugar — NÃO que a obra avaliada mostre conteúdo explícito. Trate como dica fraca: NÃO há piso obrigatório. Pontue adult_content pela evidência de fato (tags, gêneros, o que as reviews descrevem).`
    )
  }

  if (prepared.sourcedReviews?.length) {
    antesDaEvidencia()
    const withIds = prepared.sourcedReviews.map((r, i) => ({ r, id: prepared.ids[i] }))
    const manual = withIds.filter((x) => x.r.isManual)
    const external = withIds.filter((x) => !x.r.isManual)

    if (manual.length) {
      lines.push(
        `\nReviews fornecidas por você sobre esta obra (evidência DIRETA e confiável — descrevem a obra avaliada; NÃO precisa verificar se é a mesma obra):`
      )
      manual.forEach(({ r, id }) => {
        lines.push(f.reviewManual(id, r.userRating ?? null, truncateReviewByWords(r.text)))
      })
    }

    if (external.length) {
      lines.push(
        `\nReviews de usuários externas (buscadas por similaridade de título — VERIFIQUE se descrevem a mesma obra antes de usar):`
      )
      external.forEach(({ r, id }) => {
        const matchPct = Math.round(r.matchScore * 100)
        lines.push(
          f.reviewExterna(
            id,
            { fonte: r.source, matchPct, nota: r.userRating ?? null, tituloFonte: r.sourceTitle },
            truncateReviewByWords(r.text),
          )
        )
      })
      lines.push(
        `\nLembrete: se uma review externa acima descrever uma obra DIFERENTE da sinopse fornecida, IGNORE-a completamente. Se não houver conflito claro, use a review como evidência auxiliar.`
      )
    }

    lines.push(
      `Instrução obrigatória: para cada nota, pese o CONSENSO dessas reviews (sinais recorrentes/convergentes) junto com sinopse/tags/gêneros — NÃO ancore nenhuma nota numa review isolada. Ao mencioná-las na justificativa, use linguagem genérica de consenso ("segundo os leitores…", "há consenso de que…"); NUNCA cite reviews individuais nem IDs.`
    )
  } else if (prepared.legacyReviews?.length) {
    antesDaEvidencia()
    lines.push(
      `\nReviews de usuários externas:\n${prepared.legacyReviews
        .map((review, index) => f.reviewLegada(prepared.ids[index], truncateReviewByWords(review)))
        .join("\n")}`
    )
    lines.push(
      `Instrução obrigatória: para cada nota, pese o CONSENSO dessas reviews (sinais recorrentes/convergentes) junto com sinopse/tags/gêneros — NÃO ancore nenhuma nota numa review isolada. Ao mencioná-las na justificativa, use linguagem genérica de consenso ("segundo os leitores…", "há consenso de que…"); NUNCA cite reviews individuais nem IDs.`
    )
  } else {
    lines.push(`\nReviews de usuários externas: nenhuma review externa compatível foi encontrada.`)
  }

  lines.push(
    `\nAvalie a obra ${f.titulo(req.title)} com base nas rubricas do sistema. Use todos os gêneros e todas as tags fornecidas. Use o CONSENSO das reviews externas compatíveis como evidência auxiliar, referindo-se a elas de forma genérica (nunca a uma review isolada ou ID). Use apenas evidências presentes nos dados fornecidos; não invente eventos de plot. Retorne todos os ${CRITERION_SLUGS.length} critérios pela tool "submit_evaluation". No "summary", refira-se à obra apenas como ${f.titulo(req.title)}.`
  )

  if (CONCISE_OUTPUT) {
    lines.push(
      `\nFORMATO DAS JUSTIFICATIVAS (conciso): no MÁXIMO 2 frases curtas por critério — vá direto à evidência decisiva, sem reexplicar a rubrica nem o que o critério mede. OBRIGATÓRIO manter a citação da faixa (ex.: "Faixa 7-8"). Ao usar reviews, refira-se ao consenso de forma genérica (nunca a uma review isolada ou ID). O "summary" também deve ficar em no máximo 2 frases.`
    )
  }

  // Arte: blocos ANEXADOS ao fim, só na variante com Arte — nada acima deles muda. O apêndice só
  // aparece quando há trechos; sem ele, a Arte é avaliada só pelas reviews principais.
  if (variant.art && req.artAppendix?.length) {
    lines.push(`\n${INSTRUCAO_APENDICE_ARTE}`)
    for (const item of req.artAppendix) lines.push(f.trechoDeArte(item.id, item.source, item.trecho))
  }
  if (variant.art) lines.push(`\n${INSTRUCAO_ARTE}`)

  return lines.join("\n")
}

/**
 * Cabeçalho do apêndice de Arte. Diz o que os trechos SÃO (outras reviews, escolhidas por falarem da
 * arte) e o que NÃO fazer com eles (pontuar os 11): o apêndice existe para a Arte, e usá-lo nos
 * critérios seria o canal por onde ele perturbaria as notas.
 */
export const INSTRUCAO_APENDICE_ARTE =
  'TRECHOS ADICIONAIS SOBRE ARTE — os blocos A1, A2… são trechos de OUTRAS reviews desta obra (não repetem R1, R2…), escolhidos só por falarem da arte. Use-os APENAS no objeto "art": cada um conta como uma review distinta e pode entrar em judging_reviews e nas citações com o seu id (A1, A2…). NÃO os use para pontuar os critérios acima.'

/**
 * Os textos contra os quais as citações de Arte são conferidas: as reviews como enviadas e, na
 * variante com apêndice, os trechos `A…` como enviados (com o mesmo escape da fronteira).
 */
export function evidenciaDeArteComoEnviada(
  req: AiEvaluationRequest,
  prepared: PreparedReviews,
  variant: EvaluatorVariant,
): Array<{ id: string; text: string }> {
  const f = formatoDaVariante(variant)
  const apendice = variant.art ? (req.artAppendix ?? []).map((a) => ({ id: a.id, text: f.textoExterno(a.trecho) })) : []
  return [...reviewsComoEnviadas(prepared, variant), ...apendice]
}

/**
 * As reviews exatamente como o MODELO as recebeu (id + texto truncado e com a moldura da variante) —
 * a régua contra a qual as citações de Arte são conferidas.
 */
export function reviewsComoEnviadas(
  prepared: PreparedReviews,
  variant: EvaluatorVariant = PRODUCTION_VARIANT,
): Array<{ id: string; text: string }> {
  const f = formatoDaVariante(variant)
  if (prepared.sourcedReviews?.length) {
    return prepared.sourcedReviews.map((r, i) => ({ id: prepared.ids[i], text: f.textoExterno(truncateReviewByWords(r.text)) }))
  }
  return (prepared.legacyReviews ?? []).map((t, i) => ({ id: prepared.ids[i], text: f.textoExterno(truncateReviewByWords(t)) }))
}

// ============================================================================
// Response post-processing
// ============================================================================

function rawObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : { value }
}

function normalizeReviewId(value: unknown): string | null {
  const match = String(value).trim().toUpperCase().match(/R?\s*\[?(\d+)\]?/)
  if (!match) return null
  return `R${Number(match[1])}`
}

/**
 * Quantas reviews foram ao prompt, lido do `evaluationContext` gravado (caminho do cache).
 * Mesma grandeza que `prepared.ids.length` no caminho fresco: as reviews depois do dedup.
 * Exportada para teste.
 */
export function reviewsSentToPromptFromContext(raw: Record<string, unknown> | null | undefined): number {
  const ctx = raw?.evaluationContext as
    | { sourcedReviewsAfterDedup?: unknown; legacyReviewsAfterDedup?: unknown; sourcedReviews?: unknown }
    | undefined
  if (!ctx) return 0
  const sourced = typeof ctx.sourcedReviewsAfterDedup === "number" ? ctx.sourcedReviewsAfterDedup : null
  const legacy = typeof ctx.legacyReviewsAfterDedup === "number" ? ctx.legacyReviewsAfterDedup : null
  if (sourced != null || legacy != null) return (sourced ?? 0) + (legacy ?? 0)
  return Array.isArray(ctx.sourcedReviews) ? ctx.sourcedReviews.length : 0
}

function extractUsedReviewIds(rawResponse: unknown): string[] {
  const raw = rawObject(rawResponse)
  const usage = raw.review_usage
  if (!Array.isArray(usage)) return []

  const ids = new Set<string>()
  for (const entry of usage) {
    if (typeof entry !== "object" || entry === null) continue
    const usedReviewIds = (entry as Record<string, unknown>).usedReviewIds
    if (!Array.isArray(usedReviewIds)) continue

    for (const id of usedReviewIds) {
      const normalized = normalizeReviewId(id)
      if (normalized) ids.add(normalized)
    }
  }

  return [...ids]
}

function buildResponseFromToolPayload(
  payload: EvaluationToolPayload,
  title: string,
  modelName: string,
  inputHash: string,
  promptVersion: string = PROMPT_VERSION,
): AiEvaluationResponse {
  const scoreMap: Record<string, { score: number; justification: string }> = {}
  for (const s of payload.scores) {
    scoreMap[s.criterion] = {
      score: Math.max(0, Math.min(10, s.score)),
      justification: s.justification ?? "",
    }
  }

  // 🔴 Nunca completa critério ausente. Até 2026-10-23 isto escrevia nota 5 e "Não avaliado." no que
  // faltava, e a resposta entrava como avaliação completa. Quem barra o incompleto é
  // `conferirCriterios`, ANTES de chegar aqui; se algum caminho futuro pular a conferência, a
  // montagem falha alto em vez de inventar a nota.
  const scores = CRITERION_SLUGS.map((slug) => {
    const s = scoreMap[slug]
    if (!s) throw new Error(`montagem da avaliação sem o critério "${slug}": a resposta não foi conferida`)
    return { criterionSlug: slug, suggestedScore: s.score, justification: s.justification }
  })

  return {
    modelName,
    promptVersion,
    summary: payload.summary || `Avaliação de "${title}" concluída.`,
    confidence: Math.max(0, Math.min(1, payload.confidence)),
    reviewsUsed: 0,
    scores,
    rawResponse: payload,
    inputHash,
  }
}

/**
 * Piso e teto de `adult_content` por PROCEDÊNCIA do sinal — ver
 * `lib/ai-evaluation/adult-content-rules.ts` para o raciocínio e as medições.
 *
 * Substituiu três regras que eram encadeadas e só sabiam SUBIR (R19 weak/strong,
 * R15-derivado-de-R19, content rating externo). O problema não era o encadeamento:
 * era a premissa. A antiga procurava o token "R19" em qualquer texto — incluindo o
 * marcador que o próprio pipeline reinjeta na sinopse a partir de boilerplate como
 * "Original Webtoon: R19" — e 48% dos pisos aplicados vinham daí. Marcador de
 * EDIÇÃO deixou de virar limite; virou dica no prompt.
 */
/** Os mesmos limites, para registrar no `evaluationContext`. Fica separado porque
 *  `attachEvaluationContext` roda depois e não recebe o resultado do enforce. */
function adultBoundsForContext(req: AiEvaluationRequest) {
  const b = computeAdultContentBounds({
    tags: normalizeTags(req.tags),
    genres: req.genres,
    contentRatings: req.contentRatings,
    synopsis: req.synopsis,
  })
  return {
    floor: b.floor,
    ceiling: b.ceiling,
    explicitSignals: b.explicitSignals,
    hasEditionMarkerOnly: b.hasEditionMarkerOnly,
    conflict: b.conflict,
  }
}

function enforceAdultContentBounds(
  response: AiEvaluationResponse,
  req: AiEvaluationRequest
): AiEvaluationResponse {
  const bounds = computeAdultContentBounds({
    tags: normalizeTags(req.tags),
    genres: req.genres,
    contentRatings: req.contentRatings,
    synopsis: req.synopsis,
  })
  if (bounds.floor == null && bounds.ceiling == null) {
    return {
      ...response,
      rawResponse: {
        ...rawObject(response.rawResponse),
        adultContentBounds: { floor: null, ceiling: null, hasEditionMarkerOnly: bounds.hasEditionMarkerOnly },
      },
    }
  }

  let applied = false
  const scores = response.scores.map((score) => {
    if (score.criterionSlug !== "adult_content") return score
    // 🔴 Dono único do par (nota, texto) — ver `adult-content-apply.ts`. Este bloco já fazia a
    // coisa certa; quem não fazia era o script retroativo, e era por eles serem DOIS.
    const r = aplicarLimiteAdulto(score.suggestedScore, score.justification, bounds)
    if (!r.aplicou) return score
    applied = true
    return { ...score, suggestedScore: r.score, justification: r.justification }
  })

  return {
    ...response,
    scores,
    rawResponse: {
      ...rawObject(response.rawResponse),
      adultContentBounds: {
        floor: bounds.floor,
        ceiling: bounds.ceiling,
        applied,
        conflict: bounds.conflict,
        explicitSignals: bounds.explicitSignals,
        hasEditionMarkerOnly: bounds.hasEditionMarkerOnly,
        reasons: bounds.reasons,
      },
    },
  }
}

/**
 * `enforceNeutralCoupleDynamicsWhenNoRomance` foi REMOVIDO em 2026-08-09 (v23).
 *
 * Ele forçava `couple_dynamics = 5.0` sempre que `romance ≤ 3`, com a justificativa
 * "critério não é aplicável". A premissa — "sem romance, não há dinâmica a avaliar" —
 * morreu quando o critério foi renomeado "Dinâmica do Casal" → "Dinâmica entre
 * Protagonistas" (95226f7, 2026-07-27) e a rubrica passou a falar de VÍNCULOS
 * CENTRAIS: numa obra sem romance os vínculos continuam existindo (família, irmãos,
 * mestre/discípulo, equipe, rivais) e a rubrica sabe pontuá-los.
 *
 * Medido antes da remoção: das 18 obras com `romance ≤ 3`, **17 (94,4%)** estavam
 * travadas em 5,0 — o clamp apagava o critério justamente no público que a ampliação
 * queria atender.
 *
 * ⚠️ O guard-rail não sumiu, MUDOU DE LUGAR: quem decide "não aplicável" agora é o
 * prompt (`REGRA PARA COUPLE_DYNAMICS`), que reserva o 5 pra ausência de VÍNCULO
 * CENTRAL avaliável — não pra ausência de romance. Se o modelo voltar a devolver
 * 0-3 alegando "não há casal", o conserto é a instrução, não um clamp derivado de
 * outro critério.
 */

const SYNOPSIS_MIN_CHARS = 50
const LOW_EVIDENCE_CONFIDENCE_CAP = 0.55
// Reviews TAMBÉM são evidência: um punhado de reviews substantivas dá base pra o
// modelo pontuar com confiança acima do teto mesmo sem sinopse. Sem contar reviews,
// uma obra de sinopse fraca mas bem-comentada era rebaixada a 0.55 à toa.
const SUBSTANTIVE_REVIEW_MIN_CHARS = 80
const MIN_SUBSTANTIVE_REVIEWS = 3

function enforceConfidenceCapWhenLowEvidence(
  response: AiEvaluationResponse,
  req: AiEvaluationRequest
): AiEvaluationResponse {
  const synopsisLength = (req.synopsis ?? "").trim().length
  const hasExternalContext = (req.externalContext?.length ?? 0) > 0
  const hasAdditionalSynopsisEvidence = (req.additionalSynopses ?? []).some(
    (s) => (s.text?.trim().length ?? 0) >= SYNOPSIS_MIN_CHARS,
  )
  const substantiveReviews = (req.sourcedReviews ?? []).filter(
    (r) => (r.text?.trim().length ?? 0) >= SUBSTANTIVE_REVIEW_MIN_CHARS,
  ).length
  const hasReviewEvidence = substantiveReviews >= MIN_SUBSTANTIVE_REVIEWS
  // "Baixa evidência" = sinopse curta E sem contexto externo E sem reviews
  // substantivas. Sinopse adicional persistida também é evidência.
  const lowEvidence =
    synopsisLength < SYNOPSIS_MIN_CHARS &&
    !hasExternalContext &&
    !hasReviewEvidence &&
    !hasAdditionalSynopsisEvidence

  if (!lowEvidence) return response
  if (response.confidence <= LOW_EVIDENCE_CONFIDENCE_CAP) return response

  return {
    ...response,
    confidence: LOW_EVIDENCE_CONFIDENCE_CAP,
    rawResponse: {
      ...rawObject(response.rawResponse),
      confidenceCapWhenLowEvidenceApplied: true,
      confidenceBeforeCap: response.confidence,
    },
  }
}

function enforceAuditableReviewUsage(
  response: AiEvaluationResponse,
  prepared: PreparedReviews
): AiEvaluationResponse {
  if (prepared.ids.length === 0) {
    return {
      ...response,
      rawResponse: {
        ...rawObject(response.rawResponse),
        reviewAudit: {
          required: false,
          passed: true,
          reason: "Nenhuma review externa foi encontrada para incluir no prompt.",
        },
      },
    }
  }

  // Citação GENÉRICA de reviews é aceita (decisão de produto 2026-06-27): não
  // exigimos mais IDs específicos (R1, R2…) nem rejeitamos a avaliação por falta
  // deles / por inconsistência de citação. Apenas registramos, de forma
  // INFORMATIVA, quais IDs válidos o modelo por acaso citou — nunca joga.
  const expected = new Set(prepared.ids)
  const usedReviewIds = extractUsedReviewIds(response.rawResponse).filter((id) => expected.has(id))
  return {
    ...response,
    rawResponse: {
      ...rawObject(response.rawResponse),
      reviewAudit: {
        // required = "havia reviews no prompt" (a UI usa isto pra contar/exibir).
        // NÃO significa mais "exigir IDs" — a auditoria por ID foi desativada
        // (citação genérica aceita); só não jogamos mais.
        required: true,
        passed: true,
        expectedReviewIds: prepared.ids,
        usedReviewIds,
        reviewsDeclinedByModel: usedReviewIds.length === 0,
        reason: "Auditoria por ID desativada — citação genérica de reviews é aceita.",
      },
    },
  }
}

function attachEvaluationContext(
  response: AiEvaluationResponse,
  req: AiEvaluationRequest,
  prepared: PreparedReviews
): AiEvaluationResponse {
  const normalizedTags = normalizeTags(req.tags)
  return {
    ...response,
    // Quantas reviews FORAM AO PROMPT. Até 2026-11-16 era o número de IDs (R1, R2…) que o
    // modelo citou em `review_usage` — campo que saiu da tool no eval-2 (2026-07-07). Desde
    // então dava 0 em toda avaliação, e o toast dizia "sem reviews externas" sobre obras
    // avaliadas com 30.
    reviewsUsed: prepared.ids.length,
    rawResponse: {
      ...rawObject(response.rawResponse),
      evaluationContext: {
        title: req.title,
        synopsis: req.synopsis ?? null,
        synopsisIsManual: req.synopsisIsManual ?? false,
        additionalSynopses: (req.additionalSynopses ?? []).map((s) => ({
          text: s.text,
          source: s.source ?? null,
          isManual: s.isManual ?? false,
        })),
        additionalSynopsesCount: req.additionalSynopses?.length ?? 0,
        synopsisOmittedFromPrompt: false,
        genres: req.genres ?? [],
        tagsGrouped: groupTagsByGroup(normalizedTags),
        genresCount: req.genres?.length ?? 0,
        tagsCount: req.tags?.length ?? 0,
        sourcedReviewsCount: req.sourcedReviews?.length ?? 0,
        legacyReviewsCount: req.reviews?.length ?? 0,
        sourcedReviewsAfterDedup: prepared.sourcedReviews?.length ?? 0,
        legacyReviewsAfterDedup: prepared.legacyReviews?.length ?? 0,
        externalContextCount: req.externalContext?.length ?? 0,
        reviewsIncludedInPrompt: prepared.ids.length > 0,
        externalContext: req.externalContext ?? [],
        sourcedReviews:
          prepared.sourcedReviews?.map((review, index) => ({
            id: prepared.ids[index] ?? `R${index + 1}`,
            source: review.source,
            sourceTitle: review.sourceTitle,
            matchScore: review.matchScore,
            text: review.text,
            userRating: review.userRating,
          })) ?? [],
        legacyReviews:
          prepared.legacyReviews?.map((text, index) => ({
            id: prepared.ids[index] ?? `R${index + 1}`,
            text,
          })) ?? [],
        // `r19Detected` continua existindo pro painel "Dados usados na avaliação"
        // (é o único leitor), mas agora significa "há sinal ESTRUTURADO de conteúdo
        // adulto", não "a string R19 apareceu em algum lugar".
        r19Detected: adultBoundsForContext(req).floor != null,
        adultContentBounds: adultBoundsForContext(req),
        coverUrlSentToModel: req.coverUrl ?? null,
      },
    },
  }
}

function postProcessEvaluation(
  response: AiEvaluationResponse,
  req: AiEvaluationRequest,
  prepared: PreparedReviews
): AiEvaluationResponse {
  return attachEvaluationContext(
    enforceAuditableReviewUsage(
      enforceConfidenceCapWhenLowEvidence(
        enforceAdultContentBounds(response, req),
        req
      ),
      prepared
    ),
    req,
    prepared
  )
}

// ============================================================================
// In-memory hash cache (Sprint 1; persistir em ai_evaluations fica para Sprint 2)
// ============================================================================

const CACHE_TTL_MS = 30 * 60 * 1000
const CACHE_MAX_ENTRIES = 200

interface CacheEntry {
  response: AiEvaluationResponse
  expiresAt: number
}

const evaluationCache = new Map<string, CacheEntry>()

function canonicalAdditionalSynopses(req: AiEvaluationRequest) {
  return (req.additionalSynopses ?? []).map((s) => ({
    text: s.text,
    source: s.source ?? null,
    isManual: s.isManual ?? false,
  }))
}

function canonicalInputHash(req: AiEvaluationRequest): string {
  const normalizedTags = normalizeTags(req.tags)
    .map((t) => `${t.group ?? ""}::${t.name}`)
    .sort()
  const canonical = {
    model: req.model ?? MODEL,
    promptVersion: PROMPT_VERSION,
    title: req.title,
    synopsis: req.synopsis ?? "",
    synopsisIsManual: req.synopsisIsManual ?? false,
    // Só entra no hash quando existe: obra de sinopse única mantém o hash antigo
    // (mesma garantia de byte-identidade da união fresco+persistido das reviews).
    ...(req.additionalSynopses?.length
      ? { additionalSynopses: canonicalAdditionalSynopses(req) }
      : {}),
    genres: [...(req.genres ?? [])].sort(),
    tags: normalizedTags,
    externalContext: req.externalContext ?? [],
    sourcedReviews:
      req.sourcedReviews?.map((r) => ({
        source: r.source,
        sourceTitle: r.sourceTitle,
        matchScore: Math.round(r.matchScore * 1000) / 1000,
        userRating: r.userRating ?? null,
        text: r.text,
      })) ?? [],
    reviews: req.reviews ?? [],
    coverUrl: req.coverUrl ?? null,
    contentRatings: [...(req.contentRatings ?? [])].map((r) => r.toLowerCase().trim()).sort(),
    // O apêndice de Arte é input do prompt: entra no hash quando existe (cache servido com outro
    // apêndice seria uma resposta construída sobre outra evidência).
    ...(req.artAppendix?.length ? { artAppendix: canonicalArtAppendix(req) } : {}),
  }
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex")
}

/**
 * Chave canônica V2 (dual-read): mesma semântica do legado, porém pela chave
 * central de lib/ai-cache (chaves de objeto ordenadas, null/ausente/"" distintos)
 * e incluindo `output_schema_version` no hash. Escritas novas usam ESTA chave;
 * a leitura tenta V2 e cai pra `canonicalInputHash` (legado) — o L2 persistente
 * migra pra V2 conforme as obras são reacessadas, sem invalidação em massa.
 */
function canonicalInputHashV2(req: AiEvaluationRequest): string {
  const normalizedTags = normalizeTags(req.tags)
    .map((t) => `${t.group ?? ""}::${t.name}`)
    .sort()
  return buildCacheKey({
    operation: "ai_evaluation",
    model: req.model ?? MODEL,
    promptVersion: PROMPT_VERSION,
    outputSchemaVersion: EVAL_OUTPUT_SCHEMA_VERSION,
    input: {
      title: req.title,
      synopsis: req.synopsis ?? "",
      synopsisIsManual: req.synopsisIsManual ?? false,
      ...(req.additionalSynopses?.length
        ? { additionalSynopses: canonicalAdditionalSynopses(req) }
        : {}),
      genres: [...(req.genres ?? [])].sort(),
      tags: normalizedTags,
      externalContext: req.externalContext ?? [],
      sourcedReviews:
        req.sourcedReviews?.map((r) => ({
          source: r.source,
          sourceTitle: r.sourceTitle,
          matchScore: Math.round(r.matchScore * 1000) / 1000,
          userRating: r.userRating ?? null,
          text: r.text,
        })) ?? [],
      reviews: req.reviews ?? [],
      coverUrl: req.coverUrl ?? null,
      contentRatings: [...(req.contentRatings ?? [])].map((r) => r.toLowerCase().trim()).sort(),
      ...(req.artAppendix?.length ? { artAppendix: canonicalArtAppendix(req) } : {}),
    },
  })
}

/** O apêndice como entra na chave: id, fonte e o trecho exato enviado. */
function canonicalArtAppendix(req: AiEvaluationRequest) {
  return (req.artAppendix ?? []).map((a) => ({ id: a.id, source: a.source, trecho: a.trecho }))
}

/**
 * Converte o pool de evidência (`artEvidencePool`) no apêndice de Arte, UMA vez, antes da chave de
 * cache e do prompt — e tira o pool do request. Só na variante com Arte; sem pool, sem apêndice
 * (a Arte é avaliada só com as reviews principais). Quem já passou `artAppendix` é respeitado.
 */
export function comApendiceDeArte(req: AiEvaluationRequest, variant: EvaluatorVariant = PRODUCTION_VARIANT): AiEvaluationRequest {
  const { artEvidencePool, ...resto } = req
  if (!variant.art || resto.artAppendix || !artEvidencePool?.length) return resto
  const enviadas = prepareReviews(resto).sourcedReviews ?? []
  return { ...resto, artAppendix: selecionarApendiceArte(artEvidencePool, enviadas).itens }
}

// Expostos para testes (mesmo padrão de coerceToolPayload).
export { buildUserPrompt, canonicalInputHash, canonicalInputHashV2, evaluationToolPayloadSchema, prepareReviews }

function readCache(hash: string): AiEvaluationResponse | null {
  const entry = evaluationCache.get(hash)
  if (!entry) return null
  if (entry.expiresAt < Date.now()) {
    evaluationCache.delete(hash)
    return null
  }
  evaluationCache.delete(hash)
  evaluationCache.set(hash, entry)
  return entry.response
}

function writeCache(hash: string, response: AiEvaluationResponse) {
  evaluationCache.set(hash, { response, expiresAt: Date.now() + CACHE_TTL_MS })
  while (evaluationCache.size > CACHE_MAX_ENTRIES) {
    const oldestKey = evaluationCache.keys().next().value
    if (oldestKey === undefined) break
    evaluationCache.delete(oldestKey)
  }
}

// ============================================================================
// DB cache lookup (L2) — usa ai_evaluations.input_hash da migration 032.
// Falhas de DB são silenciosas: cache é otimização, não fonte de verdade.
// ============================================================================

async function readDbCache(
  hash: string,
  modelName: string
): Promise<AiEvaluationResponse | null> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin")
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("ai_evaluations")
      .select("model_name, prompt_version, summary, confidence, raw_response, ai_evaluation_scores(criterion_slug, suggested_score, justification)")
      .eq("input_hash", hash)
      .eq("model_name", modelName)
      .eq("prompt_version", PROMPT_VERSION)
      .eq("status", "completed")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error || !data) return null

    type ScoreRow = { criterion_slug: string; suggested_score: number | null; justification: string | null }
    const rows = (data.ai_evaluation_scores as ScoreRow[] | null) ?? []
    if (rows.length === 0) return null

    // A mesma régua da aceitação: uma linha gravada que não forma os 11 (ou que traz o preenchimento
    // antigo, nota 5 + "Não avaliado.") não é servida como avaliação completa — vira falta de cache.
    // `numeric` do PostgREST pode vir como string; a conversão vem antes da conferência.
    const registros = rows.map((r) => ({
      criterion: r.criterion_slug,
      score: r.suggested_score != null ? Number(r.suggested_score) : null,
      justification: r.justification,
    }))
    const conferencia = conferirCriterios(registros, CRITERION_SLUGS)
    if (!conferencia.completa) {
      console.warn(
        `[AI] Cache L2 ignorado (hash=${hash.slice(0, 8)}): a avaliação gravada não forma os ${CRITERION_SLUGS.length} critérios — ${descreverConferencia(conferencia, CRITERION_SLUGS.length)}.`,
      )
      return null
    }
    const byCriterion = new Map(registros.map((r) => [r.criterion, r]))
    const scores = CRITERION_SLUGS.map((slug) => {
      const r = byCriterion.get(slug)!
      return { criterionSlug: slug, suggestedScore: r.score as number, justification: r.justification as string }
    })

    const raw = data.raw_response as Record<string, unknown> | null
    const reviewsUsed = reviewsSentToPromptFromContext(raw)

    return {
      modelName: data.model_name ?? modelName,
      promptVersion: data.prompt_version ?? PROMPT_VERSION,
      summary: data.summary ?? "",
      confidence: data.confidence != null ? Number(data.confidence) : 0.5,
      reviewsUsed,
      scores,
      rawResponse: raw ?? {},
      inputHash: hash,
    }
  } catch (err) {
    console.warn("[AI] readDbCache falhou — caindo pra API call:", err)
    return null
  }
}

// ============================================================================
// Provider call (chamada real + tentativas estruturadas). Extraída de
// requestAiEvaluation para rodar sob single-flight (dedup em processo). Persiste
// o resultado em `cacheKey` (V2). NÃO faz lookup de cache — quem chama já fez.
// ============================================================================

/**
 * O resultado de interpretar UMA resposta da tool. Dono único do caminho coerção → schema →
 * recuperação → montagem → pós-processamento → Arte: o laço de produção (e qualquer harness de
 * auditoria) passa por AQUI, sem uma 2ª cópia do parse.
 * Puro (sem IO): diagnóstico, avisos e cache ficam com quem chama.
 */
export type InterpretacaoDaTool =
  | {
      tipo: "aceita"
      resposta: AiEvaluationResponse
      coerced: string[]
      recuperacao: { motivo: string; formas: string[] } | null
    }
  | {
      tipo: "recusada"
      /** `incompleta`: o formato passou, mas a resposta não forma os 11 critérios (`conferirCriterios`). */
      classe: "schema" | "pos_processamento" | "incompleta"
      erro: unknown
      coerced: string[]
      recuperacao: { motivo: string; formas: string[] } | null
      /** Só em `incompleta`: o que a resposta trouxe de aproveitável. */
      parcial?: ParcialDaResposta
    }

/**
 * O que uma resposta INCOMPLETA trouxe, exatamente como o modelo mandou: sem clamp, sem completar o que
 * falta, sem pós-processamento (as regras de `adult_content` e de confiança supõem a avaliação inteira).
 * Serve ao diagnóstico e a um aproveitamento declarado FORA do produto — nunca vira avaliação gravada.
 */
export interface ParcialDaResposta {
  criterios: ConferenciaDosCriterios
  /** Os registros recebidos uma única vez e válidos, na ordem em que vieram. */
  scores: Array<{ criterion: string; score: number; justification: string }>
  summary: string
  confidence: number
  /** Só na variante com Arte: a Arte normalizada, com a mesma rede da resposta aceita. Um defeito nos
   *  11 não a descarta, como um defeito nela não descarta os 11. */
  art?: ArtAvaliacao
}

/** A Arte da resposta, com rede própria: nada aqui transforma a interpretação em recusa. */
function arteDaResposta(
  payloadFinal: unknown,
  req: AiEvaluationRequest,
  prepared: PreparedReviews,
  variant: EvaluatorVariant,
): { art: ArtAvaliacao; artBruto: unknown } {
  const artBruto = (payloadFinal as Record<string, unknown> | null)?.art ?? null
  let art: ArtAvaliacao
  try {
    art = normalizarArte(artBruto, evidenciaDeArteComoEnviada(req, prepared, variant))
  } catch (err) {
    art = normalizarArte(null, [])
    art.rebaixamentos.push(`erro ao montar a régua de citações: ${err instanceof Error ? err.message : String(err)}`)
  }
  return { art, artBruto }
}

export function interpretarRespostaDaTool(
  rawInput: unknown,
  req: AiEvaluationRequest,
  prepared: PreparedReviews,
  modelName: string,
  inputHash: string,
  variant: EvaluatorVariant = PRODUCTION_VARIANT,
): InterpretacaoDaTool {
  // Duplo-encode (campo estruturado vindo como string de JSON) é recuperável — ver `coerceToolPayload`.
  const { value: toolInput, coerced } = coerceToolPayload(rawInput)

  let parsed = evaluationToolPayloadSchema.safeParse(toolInput)
  let recuperacao: { motivo: string; formas: string[] } | null = null
  // O payload de onde sai a Arte: o recuperado, quando houve recuperação (o `art` pode ter vindo
  // de dentro do summary).
  let payloadFinal: unknown = toolInput
  if (!parsed.success) {
    const recusa = new Error(
      `Payload da tool não atende ao schema: ${parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}${previewRejectedValue(toolInput)}`
    )
    // Só depois de o schema reprovar, e o resultado volta pelo MESMO schema: payload válido
    // nunca passa pela recuperação, e recuperar não dispensa validar. Ver o arquivo para as
    // formas aceitas — todas observadas, todas fail-closed na ambiguidade. `art` vazado só é
    // recuperável na variante que o pede.
    const { value: recuperado, recovered } = recoverEvaluationToolPayload(toolInput, CRITERION_SLUGS, {
      allowArt: variant.art,
    })
    const reparsed = recovered.length > 0 ? evaluationToolPayloadSchema.safeParse(recuperado) : null
    if (!reparsed?.success) return { tipo: "recusada", classe: "schema", erro: recusa, coerced, recuperacao: null }
    parsed = reparsed
    payloadFinal = recuperado
    recuperacao = { motivo: recusa.message, formas: recovered }
  }

  // Os 11, cada um uma vez, ANTES de montar: o schema confere o formato de cada registro, não o
  // conjunto. A resposta incompleta não é montada nem pós-processada; o que veio fica em `parcial`.
  // Vale também para o que as regras 1 e 2 recuperam — a mesma régua das regras novas.
  const conferencia = conferirCriterios(parsed.data.scores, CRITERION_SLUGS)
  if (!conferencia.completa) {
    const recebidos = new Set(conferencia.recebidos)
    const parcial: ParcialDaResposta = {
      criterios: conferencia,
      scores: parsed.data.scores
        .filter((s) => recebidos.has(s.criterion))
        .map((s) => ({ criterion: s.criterion, score: s.score, justification: s.justification })),
      summary: parsed.data.summary,
      confidence: parsed.data.confidence,
      ...(variant.art ? { art: arteDaResposta(payloadFinal, req, prepared, variant).art } : {}),
    }
    const erro = new Error(`Resposta da IA incompleta: ${descreverConferencia(conferencia, CRITERION_SLUGS.length)}.`)
    return { tipo: "recusada", classe: "incompleta", erro, coerced, recuperacao, parcial }
  }

  let final: AiEvaluationResponse
  try {
    const built = buildResponseFromToolPayload(parsed.data, req.title, modelName, inputHash, variant.promptVersion)
    final = postProcessEvaluation(built, req, prepared)
  } catch (err) {
    return { tipo: "recusada", classe: "pos_processamento", erro: err, coerced, recuperacao }
  }

  // Arte, só na variante com Arte — FORA do try dos 11 e com rede própria: nada nela consegue
  // transformar uma resposta aceita em recusa nem disparar retry.
  if (variant.art) {
    const { art, artBruto } = arteDaResposta(payloadFinal, req, prepared, variant)
    final.art = art
    final.artAppendix = req.artAppendix ?? []
    final.rawResponse = { ...(final.rawResponse as Record<string, unknown>), art, art_bruto: artBruto }
  }
  return { tipo: "aceita", resposta: final, coerced, recuperacao }
}

/**
 * O parcial na forma em que vai para `ai_api_calls.metadata.payload_recusado.parcial`: estruturado e
 * SEM o corte de 16 mil code points do `bruto` — o tamanho já é limitado pela saída do modelo
 * (`max_tokens`). A Arte só entra válida. A sanitização para o Postgres (`pgSafeDeep`) acontece na
 * gravação; aqui só se registra se ela vai mudar algum texto.
 */
export function parcialParaDiagnostico(p: ParcialDaResposta): ParcialPreservado {
  const bloco: Omit<ParcialPreservado, "alterado_pela_sanitizacao"> = {
    versao: 1,
    criterios: p.criterios,
    scores: p.scores.map((s) => ({ criterion: s.criterion, score: s.score, justification: s.justification })),
    summary: p.summary,
    confidence: p.confidence,
    ...(p.art && p.art.status !== "invalid" ? { art: p.art } : {}),
  }
  return { ...bloco, alterado_pela_sanitizacao: JSON.stringify(pgSafeDeep(bloco)) !== JSON.stringify(bloco) }
}

/**
 * Guarda a resposta RECUSADA na linha de `ai_api_calls` da tentativa. É só diagnóstico: nada
 * aqui pode mudar a decisão (aceitar/recusar) nem quantas tentativas acontecem — por isso
 * descrever E gravar ficam dentro do mesmo `try`, e o erro morre num warn.
 */
async function registrarRecusa(
  apiCallId: string | null,
  input: unknown,
  motivo: string,
  classe: ClassePayloadRecusado,
  recuperado?: readonly string[],
  parcial?: ParcialDaResposta,
): Promise<void> {
  try {
    const detalhe = {
      ...descreverPayloadRecusado(input, motivo, classe),
      ...(recuperado?.length ? { recuperado: [...recuperado] } : {}),
      ...(parcial ? { parcial: parcialParaDiagnostico(parcial) } : {}),
    }
    await anotarPayloadRecusado(apiCallId, detalhe)
  } catch (err) {
    console.warn("[AI] diagnóstico da resposta recusada falhou:", err instanceof Error ? err.message : err)
  }
}

async function runEvaluationProvider(
  req: AiEvaluationRequest,
  cacheKey: string,
  logicalRequestId: string,
  workloadType: AiWorkloadType,
): Promise<AiEvaluationResponse> {
  const prepared = prepareReviews(req)
  // maxRetries: 8 absorve janelas longas de 529 "Overloaded" da Anthropic com
  // backoff exponencial automático (~90s no worst-case). Mais alto que os
  // outros callers porque a avaliação IA é a única que mostra o erro inline
  // pro usuário no meio de um batch — vale aguentar mais antes de falhar.
  const client = getAnthropicClient({ maxRetries: 8 })
  const userPrompt = buildUserPrompt(req, prepared)
  const modelToUse = req.model ?? MODEL
  let lastError: unknown = null

  // Opus 4.7 não aceita o parâmetro temperature.
  const supportsTemperature = !/opus-4-7/i.test(modelToUse)

  // Pré-busca a capa NO NOSSO servidor e envia em base64 (a Anthropic NÃO baixa a
  // URL). Elimina os 400 "Unable to download image" de hosts com Cloudflare/hotlink:
  // quando o fetch local falha, `coverImage` é null e avaliamos direto sem imagem,
  // sem desperdiçar uma primeira chamada com URL inacessível.
  const coverOutcome = req.coverUrl
    ? await fetchCoverForModelWithStatus(req.coverUrl)
    : { image: null, status: "not_requested" as AiImageStatus }
  const coverImage = coverOutcome.image

  // Rede de segurança: se o MODELO recusar a imagem (400 image/media_type/base64),
  // retentamos sem ela na mesma attempt.
  let imageFetchFailed = false

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const promptText =
      attempt === 0
        ? userPrompt
        : `${userPrompt}\n\nA tentativa anterior retornou um payload inválido ou não usou a tool. Responda usando SEMPRE a tool "submit_evaluation", preenchendo todos os ${CRITERION_SLUGS.length} critérios e os campos obrigatórios.`

    const includeImage = !!coverImage && !imageFetchFailed
    // Status da capa NESTA tentativa: enviada (fetch_success) / fallback após
    // recusa do modelo / motivo da falha de prefetch (ou not_requested).
    const imageStatusForAttempt: AiImageStatus = includeImage
      ? coverOutcome.status
      : imageFetchFailed
        ? "fallback_without_image"
        : coverOutcome.status
    const messageContent: Anthropic.Messages.ContentBlockParam[] = includeImage
      ? [
          {
            type: "image",
            source: { type: "base64", media_type: coverImage!.mediaType, data: coverImage!.data },
          },
          { type: "text", text: promptText },
        ]
      : [{ type: "text", text: promptText }]

    let message: Anthropic.Messages.Message
    let apiCallId: string | null = null
    try {
      const logged = await createLoggedMessage(
        client,
        {
          model: modelToUse,
          // 4500 nas duas tentativas: a saída estruturada das 9 notas +
          // justificativas + review_usage frequentemente passava de 3500 na
          // attempt 0, truncava (stop_reason="max_tokens") e forçava a 2ª
          // tentativa inteira (~2× o tempo). Subir o teto elimina esse retry
          // desperdiçado sem custo extra quando a resposta cabe.
          max_tokens: 4500,
          ...(supportsTemperature ? { temperature: attempt === 0 ? 0.2 : 0 } : {}),
          system: [
            {
              type: "text",
              text: SYSTEM_PROMPT,
              cache_control: { type: "ephemeral" },
            },
          ],
          tools: [evaluationToolFor(PRODUCTION_VARIANT)],
          tool_choice: { type: "tool", name: EVALUATION_TOOL.name },
          messages: [{ role: "user", content: messageContent }],
        },
        {
          operation: "ai_evaluation",
          promptVersion: PROMPT_VERSION,
          workId: req.workId,
          attempt,
          logicalRequestId,
          workloadType,
          cacheStatus: "miss",
          imageStatus: imageStatusForAttempt,
          metadata: {
            hasImage: includeImage,
            hasReviews: prepared.ids.length > 0,
            isOverride: !!req.model,
          },
        },
      )
      message = logged.message
      apiCallId = logged.apiCallId
    } catch (err) {
      // Só retenta sem imagem quando o erro é COMPROVADAMENTE da imagem (400 +
      // image/media_type/base64). NÃO retenta para rate limit, auth, timeout geral,
      // indisponibilidade ou validação de resposta — esses propagam normalmente.
      if (includeImage && isImageRelatedModelError(err)) {
        console.warn(`[AI] Imagem recusada pelo modelo (400 image/media_type/base64). Retentando sem imagem.`)
        imageFetchFailed = true
        attempt -= 1
        continue
      }
      throw err
    }

    const toolUseBlock = message.content.find(
      (b): b is Extract<typeof b, { type: "tool_use" }> => b.type === "tool_use"
    )

    if (!toolUseBlock) {
      const semTool = new Error(
        message.stop_reason === "max_tokens"
          ? "Resposta da IA foi cortada por limite de tokens."
          : "Resposta da IA não usou a tool submit_evaluation."
      )
      lastError = semTool
      // Sem tool não há payload: guarda os blocos que vieram (o texto, e só o TIPO dos demais).
      const blocos = message.content.map((b) => (b.type === "text" ? { type: b.type, text: b.text } : { type: b.type }))
      await registrarRecusa(apiCallId, blocos, semTool.message, "sem_tool")
      continue
    }

    // O warn NÃO é decorativo: sem ele a recuperação vira silenciosa e a gente perde o sinal de que
    // o modelo/prompt regrediu.
    const interp = interpretarRespostaDaTool(toolUseBlock.input, req, prepared, modelToUse, cacheKey)
    const coerced = interp.coerced
    if (coerced.length > 0) {
      console.warn(
        `[AI] Payload da tool veio com JSON duplo-encodado em ${coerced.join(", ")} — recuperado (modelo=${modelToUse}, prompt=${PROMPT_VERSION}, work=${req.workId ?? "?"}).`
      )
    }

    // Resposta recusada pelo schema e SALVA pela recuperação: o diagnóstico da resposta original
    // ainda é gravado (o modelo respondeu mal, e isso não pode sumir só porque deu para salvar),
    // mas uma vez só por tentativa — depois do pós-processamento, que decide a classe final.
    const recuperacao = interp.recuperacao
    if (recuperacao) {
      console.warn(
        `[AI] Payload da tool recuperado (${recuperacao.formas.join(", ")}) sem retentativa (modelo=${modelToUse}, prompt=${PROMPT_VERSION}, work=${req.workId ?? "?"}).`
      )
    }

    if (interp.tipo === "recusada") {
      lastError = interp.erro
      // A resposta foi paga e vai ser descartada: guarda o que o modelo mandou (o input CRU,
      // antes da coerção), senão a causa da recusa se perde junto.
      await registrarRecusa(
        apiCallId,
        toolUseBlock.input,
        interp.erro instanceof Error ? interp.erro.message : String(interp.erro),
        interp.classe,
        recuperacao?.formas,
        interp.parcial,
      )
      // 🔴 Incompleta NÃO repete (decisão de 2026-10-23): a 2ª tentativa seria uma chamada paga
      // automática para completar critérios. O recebido fica no diagnóstico acima, e quem decide
      // pedir de novo é a pessoa. As demais recusas seguem com a repetição de sempre.
      if (interp.classe === "incompleta") break
      continue
    }

    if (recuperacao) {
      await registrarRecusa(apiCallId, toolUseBlock.input, recuperacao.motivo, "schema", recuperacao.formas)
    }
    writeCache(cacheKey, interp.resposta)
    return interp.resposta
  }

  console.error("[AI] Erro ao interpretar resposta:", lastError)
  // Expõe a causa REAL (schema / auditoria de reviews / max_tokens) em vez de
  // engolir num erro genérico — senão fica impossível diagnosticar pela UI.
  const detail = lastError instanceof Error ? lastError.message : String(lastError ?? "desconhecida")
  throw new Error(`Erro ao interpretar resposta da IA: ${detail} Nenhuma avaliação foi salva.`)
}

// ============================================================================
// Public entry point
// ============================================================================

export async function requestAiEvaluation(
  reqEntrada: AiEvaluationRequest
): Promise<AiEvaluationResponse> {
  // 🔴 Modo dos níveis (mig 233): a v32 está aposentada. Barreira FINAL, antes do cache e do provider —
  // cada porta do app já recusa antes, inclusive dos passos pagos anteriores (`lib/attributes/v32-retired.ts`).
  exigirAvaliacaoV32Ativa()
  // O apêndice de Arte sai do pool UMA vez, aqui, e o mesmo `req` alimenta chave, prompt e validação.
  const req = comApendiceDeArte(reqEntrada)
  // 🔴 ANTES de qualquer gasto — e antes do cache, que devolveria os MESMOS slugs e bateria na
  // mesma FK. As notas são gravadas depois da chamada ao provider (`server/actions/ai.ts`), então
  // `CRITERION_SLUGS` divergir do banco alvo custa a chamada inteira e descarta a resposta já
  // comprada. Medido em 2026-09-21: US$0,0647 debitados e a avaliação salva vazia. Ver
  // `criteria-guard.ts` para por que esta guarda falha FECHADA.
  await exigirCriteriosNoBanco()
  // Contrato canônico (migration 202): a versão deste producer tem de estar entre as que o banco
  // aceita. Mesmo motivo de morar aqui — antes do cache e do provider.
  await exigirVersaoCanonica(PROMPT_VERSION)

  // Observabilidade (Plano 1): 1 id por SOLICITAÇÃO lógica, compartilhado por
  // todas as tentativas físicas. workload = experiment quando há override de
  // modelo (botão "Reavaliar com…"/compare-models).
  // Nota: HITS de cache NÃO são logados (curto-circuitam antes do logger) — isso
  // evita distorcer custo/latência das linhas de provider. A taxa de hit fica
  // como item do Plano 2 (contador dedicado); aqui só marcamos as linhas que
  // foram ao provider como cache_status="miss".
  const logicalRequestId = randomUUID()
  const workloadType: AiWorkloadType = req.model ? "experiment" : "recurring"

  const cacheKey = canonicalInputHashV2(req)
  const legacyCacheKey = canonicalInputHash(req)
  // Telemetria de cache (Plano 2 §8): mede a CONSULTA (vai pra ai_cache_events),
  // não a chamada ao provider. Best-effort (fire-and-forget) — não soma latência
  // ao hit nem altera o retorno funcional. Hits aparecem SÓ aqui, nunca em
  // ai_api_calls (que segue representando tentativas do provider).
  const cacheEventBase = {
    operation: "ai_evaluation" as const,
    workloadType,
    inputHash: cacheKey,
    modelName: req.model ?? MODEL,
    promptVersion: PROMPT_VERSION,
    outputSchemaVersion: EVAL_OUTPUT_SCHEMA_VERSION,
    workId: req.workId ?? null,
    logicalRequestId,
  }

  // L1 (memória) — dual-read: chave V2, cai pro legado (migração suave do cache).
  const cached = readCache(cacheKey) ?? readCache(legacyCacheKey)
  if (cached) {
    console.info(`[AI] Cache hit (memory) para "${req.title}" (hash=${cacheKey.slice(0, 8)})`)
    recordCacheEventAsync({ ...cacheEventBase, cacheLayer: "resolution", cacheStatus: "hit_memory" })
    return { ...cached, fromCache: "memory" }
  }

  // L2 (banco) — dual-read: V2 → legado; promove o hit pra V2 na memória.
  const dbCached =
    (await readDbCache(cacheKey, req.model ?? MODEL)) ??
    (await readDbCache(legacyCacheKey, req.model ?? MODEL))
  if (dbCached) {
    console.info(`[AI] Cache hit (db) para "${req.title}" (hash=${cacheKey.slice(0, 8)})`)
    writeCache(cacheKey, dbCached)
    recordCacheEventAsync({ ...cacheEventBase, cacheLayer: "resolution", cacheStatus: "hit_persistent" })
    return { ...dbCached, fromCache: "db" }
  }

  // Miss → single-flight (plano §10): solicitações IDÊNTICAS concorrentes (mesma
  // cacheKey V2) compartilham UMA chamada ao provider em vez de pagar N vezes. O
  // double-check em memória fecha a corrida entre o lookup acima e a aquisição.
  return runSingleFlight(
    `ai_evaluation:${cacheKey}`,
    async () => {
      const recheck = readCache(cacheKey)
      if (recheck) {
        recordCacheEventAsync({ ...cacheEventBase, cacheLayer: "memory", cacheStatus: "hit_memory" })
        return { ...recheck, fromCache: "memory" as const }
      }
      recordCacheEventAsync({ ...cacheEventBase, cacheLayer: "resolution", cacheStatus: "miss_not_found" })
      return runEvaluationProvider(req, cacheKey, logicalRequestId, workloadType)
    },
    {
      // Waiter dedupado: evitou uma chamada paga ao aguardar a líder. Marcado com
      // cache_miss_reason p/ o painel separar dedup de hit de cache real.
      onWaiter: () =>
        recordCacheEventAsync({
          ...cacheEventBase,
          cacheLayer: "memory",
          cacheStatus: "hit_memory",
          cacheMissReason: "single_flight_dedup",
        }),
    },
  )
}
