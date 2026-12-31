import { ACTIVE_MODELS, SONNET_MODEL } from "@/lib/ai/models"
import { LEVEL_EVALUATION_MODEL } from "@/lib/attributes/levels"
/**
 * Observabilidade das chamadas de IA (Plano 1 — Fase B, "observabilidade mínima").
 *
 * Catálogo ESTÁVEL das operações + taxonomias (workload, erro, status de imagem,
 * status de cache). NÃO altera nenhum fluxo de IA — só dá nomes estáveis ao que
 * já existe para que a telemetria (ai_api_calls) possa ser agregada com honestidade.
 *
 * Fonte da verdade dos custos/tokens segue sendo `ai_api_calls` (migration 059);
 * o cálculo de custo continua em `lib/ai/pricing.ts` (não duplicar aqui).
 *
 * Tudo neste módulo é PURO: sem acesso a banco, sem `Date.now()` implícito,
 * sem mutação de input. As tabelas/queries vivem em `server/queries/ai-usage.ts`.
 */

// ── Operações ───────────────────────────────────────────────────────────────
// Chaves exatamente como gravadas em ai_api_calls.operation pelos call sites.
// tag_inference/tag_verify vêm do pipeline de tags da SINOPSE (lib/tags/*);
// tag_clustering/classifier/enricher vêm das ações administrativas de
// tag-consolidation (podem ter 0 chamadas no período).

export const AI_OPERATION_KEYS = [
  "ai_evaluation",
  "attribute_levels",
  "synopsis_quality_predict",
  "recommendation_rank",
  "recommendation_taste_profile",
  "recommendation_chat",
  "calibration_audit",
  "calibration_bias",
  "review_summarizer",
  "review_digest",
  "deep_dive",
  "synopsis_consolidator",
  "tag_inference",
  "tag_verify",
  "tag_clustering",
  "tag_classifier",
  "tag_enricher",
] as const

export type AiOperationKey = (typeof AI_OPERATION_KEYS)[number]

// ── Tipo de workload (origem da chamada) ─────────────────────────────────────
// Plano §9: na dúvida, "unknown" — NUNCA inventar "recurring" sem evidência.

export const AI_WORKLOAD_TYPES = [
  "recurring",
  "backfill",
  "test",
  "development",
  "manual_reprocess",
  "admin",
  "experiment",
  "unknown",
] as const

export type AiWorkloadType = (typeof AI_WORKLOAD_TYPES)[number]

// ── Categoria de erro ────────────────────────────────────────────────────────
// Falhas de uma TENTATIVA (status="error" em ai_api_calls ou throw capturado).
// O status de IMAGEM é separado (AiImageStatus) — uma imagem pode ser rejeitada
// localmente sem que a chamada falhe (avalia-se sem imagem).

export const AI_ERROR_CATEGORIES = [
  "provider_rate_limit", // 429
  "provider_overloaded", // 529 (Anthropic "Overloaded")
  "provider_timeout",
  "provider_network",
  "provider_5xx",
  "provider_image_invalid_request", // 400 + menção a image/media_type/base64
  "provider_invalid_request", // outro 400
  "structured_output_invalid", // sem tool_use / cortado por max_tokens
  "schema_validation_failed", // payload da tool reprovado no Zod
  "audit_rejected", // enforceAuditableReviewUsage
  "internal_error",
  "cancelled",
  "unknown",
] as const

export type AiErrorCategory = (typeof AI_ERROR_CATEGORIES)[number]

// ── Etapa em que o erro ocorreu (ajuda a classificar) ────────────────────────

export const AI_CALL_STAGES = [
  "pre_request",
  "provider",
  "structured_output",
  "audit",
  "persistence",
  "unknown",
] as const

export type AiCallStage = (typeof AI_CALL_STAGES)[number]

// ── Status do ciclo de vida da capa (avaliação IA) ───────────────────────────
// Espelha os resultados de lib/server/covers/fetch-cover-for-model.ts +
// o caso do MODELO recusar a imagem já enviada (provider_rejected).

export const AI_IMAGE_STATUSES = [
  "not_requested", // obra sem coverUrl
  "source_invalid_url", // URL inválida / protocolo não-http
  "host_not_allowed", // fora da allowlist
  "host_blocked", // bloqueio temporário (TTL)
  "blocked_redirect", // redirect pra host/URL inválido
  "http_error", // resposta !ok do host
  "too_large", // excede o limite (header ou stream)
  "unsupported_format", // magic bytes não reconhecidos
  "fetch_timeout",
  "fetch_error",
  "fetch_success", // base64 obtido e enviado
  "provider_rejected", // modelo recusou a imagem (400 image/media_type/base64)
  "fallback_without_image", // avaliou sem imagem após recusa/falha
  "unknown",
] as const

export type AiImageStatus = (typeof AI_IMAGE_STATUSES)[number]

// ── Status do cache de RESULTADO (não confundir com cache de prompt) ─────────
// O cache de resultado (ai_evaluation: L1 memória + L2 ai_evaluations por hash)
// curto-circuita ANTES da chamada ao provider. "memory"/"db" = HIT; "miss" =
// foi ao provider; "bypass" = cache ignorado de propósito.
// (O cache de PROMPT da Anthropic é medido pelos tokens cache_read/cache_creation,
// que são outra coisa.)

export const AI_CACHE_STATUSES = ["memory", "db", "miss", "bypass"] as const

export type AiCacheStatus = (typeof AI_CACHE_STATUSES)[number]

export function isCacheHit(status: AiCacheStatus | null | undefined): boolean {
  return status === "memory" || status === "db"
}

// ── Definição documentada de uma operação (plano §5) ─────────────────────────

interface AiOperationCommon {
  key: AiOperationKey
  label: string
  /** Categoria de workload TÍPICA da operação (não substitui a classificação por linha). */
  typicalWorkload: AiWorkloadType
  /** Possui cache de resultado que pode curto-circuitar a chamada? */
  hasResultCache: boolean
  description: string
}

/** Operação com executor vivo — tem configuração operacional corrente. */
export interface AiOperationActive extends AiOperationCommon {
  status: "active"
  /** Modelo padrão (pode ser sobrescrito por override A/B em ai_evaluation). */
  defaultModel: string
}

/**
 * Operação APOSENTADA: o executor saiu do código, mas a chave continua aqui porque as
 * linhas históricas de `ai_api_calls` precisam resolver rótulo e workload.
 *
 * 🔴 **Sem `defaultModel`, e o `?: never` faz o `tsc` recusar** — não é convenção, é o
 * tipo. Operação sem executor não tem "modelo padrão": qualquer valor ali seria uma
 * afirmação sobre o passado, e passado mora no DADO (`ai_api_calls.model_name`,
 * `calibration_runs.model_name`), não no catálogo de configuração.
 */
export interface AiOperationRetired extends AiOperationCommon {
  status: "retired"
  defaultModel?: never
}

export type AiOperationDefinition = AiOperationActive | AiOperationRetired

/**
 * Catálogo das operações conhecidas. Documentação — não muda execução.
 *
 * Responde "qual é a CONFIGURAÇÃO ATUAL desta operação", nunca "o que já rodou aqui":
 * `active` traz `defaultModel` (a constante do respectivo serviço em `lib/ai-*`);
 * `retired` não traz nenhum, e o histórico é lido dos dados persistidos.
 *
 * 🔴 E "reflete" precisa ser DERIVAÇÃO, não cópia. Até 23/08/2026 as operações Sonnet traziam
 * o literal `"claude-sonnet-4-6"` enquanto os serviços já chamavam `SONNET_MODEL`
 * (= `claude-sonnet-5`): dez operações declaravam um modelo que não era o da chamada, e o
 * `/curation/ai-usage` exibia esse nome. Pior era `synopsis_consolidator`, que declarava
 * HAIKU e roda SONNET — divergência de TIER, não de versão.
 *
 * ⚠️ As quatro entradas Haiku (`review_summarizer`, `tag_classifier`, `tag_enricher`,
 * `tag_inference`) derivam de `ACTIVE_MODELS.haiku`, não de `SONNET_MODEL`: elas escolhem
 * o modelo BARATO e não acompanham a troca do Sonnet — o registry tem um tier POR decisão,
 * e é isso que preserva a intenção sem deixá-las com literal próprio.
 *
 * 🔴 Elas eram literais até 24/08/2026, classificadas como "só display". Deixou de valer
 * quando `status` passou a existir: numa entrada `active`, `defaultModel` É a configuração
 * operacional corrente, e configuração corrente não se copia à mão.
 */
export const AI_OPERATIONS: Record<AiOperationKey, AiOperationDefinition> = {
  ai_evaluation: {
    key: "ai_evaluation",
    status: "active",
    label: "Avaliação IA (9 critérios)",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: true,
    description: "Avaliação dos 9 critérios via tool/Zod, com capa em base64 e auditoria de reviews.",
  },
  attribute_levels: {
    key: "attribute_levels",
    status: "active",
    label: "Avaliação dos atributos em níveis (configuração B)",
    // Derivado do dono da configuração congelada (via `lib/attributes`), nunca copiado.
    defaultModel: LEVEL_EVALUATION_MODEL,
    typicalWorkload: "admin",
    hasResultCache: false,
    description:
      "Os 15 atributos em níveis (Opus 5.5, effort medium, sistema e ferramenta congelados). No app, uma chamada por obra, desligada por padrão (NIVEIS_AVALIAR_NO_APP).",
  },
  synopsis_quality_predict: {
    key: "synopsis_quality_predict",
    status: "active",
    /**
     * A chave (`synopsis_quality_predict`) e a coluna (`synopsis_quality`) são
     * identificadores e ficam — o que mudou foi o CONCEITO: o modelo não julga a
     * qualidade do texto da sinopse, ele prevê o quanto a pessoa vai querer ler a obra
     * depois de lê-la. É o ♥..♥♥♥♥ do Interesse.
     */
    label: "Previsão de Interesse",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description:
      "Prevê o Interesse (♥ a ♥♥♥♥) a partir da sinopse; vira feature do Ridge da Nota Prevista (expected_score).",
  },
  recommendation_rank: {
    key: "recommendation_rank",
    status: "active",
    label: "Ranking de recomendação",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description: "Re-rank de favoritos pelo LLM; persiste em recommendation_runs.",
  },
  recommendation_taste_profile: {
    key: "recommendation_taste_profile",
    status: "active",
    label: "Perfil de gosto",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description: "Gera o taste_profile a partir das obras rotuladas.",
  },
  recommendation_chat: {
    key: "recommendation_chat",
    status: "active",
    label: "Chat de recomendação",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description: "Turno conversacional de recomendação (pago).",
  },
  // 🔴 As duas `calibration_*` são APOSENTADAS: `lib/ai-calibration/` foi removido em
  // 16/08/2026 e nenhuma das duas tem call site. Por isso não declaram `defaultModel` —
  // o modelo que cada execução usou está no DADO (`ai_api_calls.model_name` e
  // `calibration_runs.model_name`), não aqui.
  //
  // ⚠️ Um comentário anterior afirmava que o literal `"claude-sonnet-4-6"` descrevia o
  // modelo real dessas chamadas. Medido no banco: as 28 linhas de `calibration_audit`
  // em `ai_api_calls` são **100% `claude-sonnet-5`**, e as execuções em 4.6 (12 runs,
  // 05–06/2026) são anteriores ao início do log e só existem em `calibration_runs`.
  calibration_audit: {
    key: "calibration_audit",
    status: "retired",
    label: "Auditoria de calibração",
    typicalWorkload: "admin",
    hasResultCache: false,
    description: "Auditoria administrativa de calibração (aposentada em 16/08/2026).",
  },
  calibration_bias: {
    key: "calibration_bias",
    status: "retired",
    label: "Relatório de viés",
    typicalWorkload: "admin",
    hasResultCache: false,
    description: "Relatório administrativo de viés de calibração (aposentado em 16/08/2026).",
  },
  review_summarizer: {
    key: "review_summarizer",
    status: "active",
    label: "Resumo de reviews",
    defaultModel: ACTIVE_MODELS.haiku,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description: "Resumo curto por review (Haiku).",
  },
  review_digest: {
    key: "review_digest",
    status: "active",
    label: "Digest de reviews",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description: "Digest agregado das reviews de uma obra (Sonnet).",
  },
  deep_dive: {
    key: "deep_dive",
    status: "active",
    label: "Deep dive",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description: "Análise profunda com extended thinking; persiste em deep_dive_results.",
  },
  synopsis_consolidator: {
    key: "synopsis_consolidator",
    status: "active",
    label: "Consolidador de sinopse",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "recurring",
    hasResultCache: false,
    // ⚠️ "(Sonnet)": o `defaultModel` já vinha do dono, mas esta frase seguia dizendo
    // "(Haiku)" — as duas metades da MESMA entrada afirmando modelos diferentes, e a
    // frase é o que a pessoa lê no `/curation/ai-usage`. Migrou para Sonnet no prompt v3.
    description: "Funde múltiplas sinopses externas numa só (Sonnet).",
  },
  tag_inference: {
    key: "tag_inference",
    status: "active",
    label: "Inferência de tags",
    defaultModel: ACTIVE_MODELS.haiku,
    typicalWorkload: "recurring",
    hasResultCache: false,
    description:
      "Infere tags de uma obra a partir da sinopse (+ contexto de reviews), restrita ao vocabulário existente e com evidência (Haiku).",
  },
  tag_verify: {
    key: "tag_verify",
    status: "active",
    label: "Verificação de tags",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "backfill",
    hasResultCache: false,
    description:
      "Revalida as tags candidatas inferidas numa passada rica (Sonnet); usada no backfill de tags via scripts/infer-tags.ts.",
  },
  tag_clustering: {
    key: "tag_clustering",
    status: "active",
    label: "Clusterização de tags",
    defaultModel: SONNET_MODEL,
    typicalWorkload: "admin",
    hasResultCache: false,
    description: "Propõe clusters/sub-grupos de tags (administrativo).",
  },
  tag_classifier: {
    key: "tag_classifier",
    status: "active",
    label: "Classificador de tags",
    defaultModel: ACTIVE_MODELS.haiku,
    typicalWorkload: "admin",
    hasResultCache: false,
    description: "Classifica tags por grupo (administrativo).",
  },
  tag_enricher: {
    key: "tag_enricher",
    status: "active",
    label: "Enriquecedor de tags",
    defaultModel: ACTIVE_MODELS.haiku,
    typicalWorkload: "admin",
    hasResultCache: false,
    description: "Enriquece tags novas de um grupo (administrativo).",
  },
}

/** Operações inerentemente administrativas (sinal forte de workload=admin). */
export const ADMIN_OPERATIONS: ReadonlySet<string> = new Set<string>([
  "calibration_audit",
  "calibration_bias",
  "tag_clustering",
  "tag_classifier",
  "tag_enricher",
])

export function isKnownAiOperation(op: string): op is AiOperationKey {
  return (AI_OPERATION_KEYS as readonly string[]).includes(op)
}
