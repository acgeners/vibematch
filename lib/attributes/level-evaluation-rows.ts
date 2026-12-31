// ============================================================
// As LINHAS de uma avaliação em níveis — dono único (importador e avaliador do app)
// ============================================================
// Uma resposta conferida (`conferirResultado`) vira: 1 linha em `attribute_level_evaluations` (válida ou
// inválida, com a procedência e as datas) e — só na avaliação EM VIGOR — as 15 linhas de
// `work_attribute_levels` (+ o Conteúdo Adulto da versão normal nas obras com duas versões).
// Puro: quem grava é o chamador. A interpretação é a do avaliador validado (`interpretarNiveis`).

import { NIVEIS_ATRIBUTOS } from "@/lib/ai-evaluation/niveis/atributos"
import { interpretarNiveis } from "@/lib/ai-evaluation/niveis/resposta"
import type { ConferenciaDaResposta } from "@/lib/ai-evaluation/niveis/resposta"
import type { WorkLevels } from "@/lib/attributes/levels"

export type EvaluatedAtSource = "lote_concluido" | "lote_enviado" | "chamada"

export interface LevelEvaluationMeta {
  id: string
  workId: string
  isCurrent: boolean
  duasVersoes: boolean
  config: { configId: string; promptVersion: string; modelo: string; effort: string; sistemaSha256: string; ferramentaSha256: string }
  messageSha256: string | null
  evidenceSha256: string | null
  coverSha256: string | null
  evidenceAsOf: string
  evidenceSource: string
  evidenceFlags: string[]
  evaluatedAt: string
  evaluatedAtSource: EvaluatedAtSource
  originRun: string
  batchId: string | null
  customId: string | null
  costUsd: number | null
  importManifestSha256?: string | null
}

export type Row = Record<string, unknown>

export interface LevelEvaluationRows {
  evaluation: Row
  /** Vazio quando a avaliação não é a em vigor (inválida, ou uma válida mais antiga). */
  levels: Row[]
  /** Para o 18+ pelo nível (`adultByLevel`); null quando não está em vigor. */
  workLevels: WorkLevels | null
}

export function buildLevelEvaluationRows(conf: ConferenciaDaResposta, m: LevelEvaluationMeta): LevelEvaluationRows {
  const valida = conf.situacao !== "invalida"
  if (m.isCurrent && !valida) throw new Error(`níveis: avaliação inválida não pode ficar em vigor (${m.workId})`)
  const evaluation: Row = {
    id: m.id,
    work_id: m.workId,
    status: valida ? "valid" : "invalid",
    situation: conf.situacao,
    is_current: m.isCurrent,
    config_id: m.config.configId,
    prompt_version: m.config.promptVersion,
    model: m.config.modelo,
    effort: m.config.effort,
    system_sha256: m.config.sistemaSha256,
    tool_sha256: m.config.ferramentaSha256,
    message_sha256: m.messageSha256,
    evidence_sha256: m.evidenceSha256,
    cover_sha256: m.coverSha256,
    two_versions: m.duasVersoes,
    evidence_as_of: m.evidenceAsOf,
    evidence_source: m.evidenceSource,
    evidence_flags: m.evidenceFlags,
    evaluated_at: m.evaluatedAt,
    evaluated_at_source: m.evaluatedAtSource,
    origin_run: m.originRun,
    batch_id: m.batchId,
    custom_id: m.customId,
    problems: conf.problemas,
    summary: typeof conf.entrada?.resumo === "string" ? conf.entrada.resumo : null,
    tool_input: conf.entrada,
    cost_usd: m.costUsd,
    import_manifest_sha256: m.importManifestSha256 ?? null,
  }
  if (!m.isCurrent) return { evaluation, levels: [], workLevels: null }

  const interp = interpretarNiveis(conf, { duasVersoes: m.duasVersoes })
  const levels: Row[] = []
  for (const a of NIVEIS_ATRIBUTOS) {
    const v = interp.atributos[a.campo]
    levels.push({
      evaluation_id: m.id, work_id: m.workId, attribute: a.campo, edition: "obra", level: v.nivel, level_index: a.niveis.indexOf(v.nivel),
      ordered: a.tipo === "ordenado", low_confidence: v.baixaConfianca, justification: v.justificativa, origin: v.origem, ai_level: v.nivelDaIa, extras: v.extras,
    })
  }
  const n = interp.conteudoAdultoVersaoNormal
  if (n) {
    levels.push({
      evaluation_id: m.id, work_id: m.workId, attribute: "conteudo_adulto", edition: "normal", level: n.nivel, level_index: n.ordem,
      ordered: true, low_confidence: n.baixaConfianca, justification: n.justificativa, origin: "ia", ai_level: n.nivel, extras: {},
    })
  }
  const workLevels: WorkLevels = {
    workId: m.workId, evaluationId: m.id, evaluatedAt: m.evaluatedAt, evidenceAsOf: m.evidenceAsOf, evidenceSource: m.evidenceSource,
    evidenceFlags: m.evidenceFlags, promptVersion: m.config.promptVersion, configId: m.config.configId, twoVersions: m.duasVersoes, summary: null,
    attrs: Object.fromEntries(
      NIVEIS_ATRIBUTOS.map((a) => [a.campo, { attribute: a.campo, level: interp.atributos[a.campo].nivel, index: 0, ordered: true, lowConfidence: false, justification: "", origin: "ia" as const }]),
    ),
    adultNormal: n ? { attribute: "conteudo_adulto", level: n.nivel, index: 0, ordered: true, lowConfidence: false, justification: "", origin: "ia" } : null,
  }
  return { evaluation, levels, workLevels }
}
