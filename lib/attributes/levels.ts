// ============================================================
// Os 15 atributos em NÍVEIS no app — dono ÚNICO (puro, sem I/O)
// ============================================================
// Decisão da curadora (30/12/2026, alternativa B): obra com avaliação VÁLIDA na configuração definitiva
// (B: Opus 5.5, effort medium, `niveis-b1`) usa os níveis, a Nota Prevista e a Chance novas; obra sem ela
// fica PENDENTE — sem esses indicadores, nunca preenchida com a v32 nem com nível inventado.
//
// Daqui saem, para todo o app:
//   · o tipo `WorkLevels` (o que a view `current_attribute_levels` devolve, já agrupado por obra);
//   · a codificação do modelo (um indicador por nível, a forma "não linear" da etapa 5), com a MESMA
//     ordem de colunas do teste (`comparar-prevista-vu.ts`, braço `niveis_nao_lineares`);
//   · se a avaliação ainda casa com a estrutura de versões da obra (`levelsUsable`);
//   · a regra 18+ pelo nível (`adultByLevel`);
//   · o lacre de exibição dos atributos protegidos (`isLevelSealed`).

import { NIVEIS_ATRIBUTOS, niveisAtributo, niveisExplicitosDeConteudoAdulto } from "@/lib/ai-evaluation/niveis/atributos"
import type { NiveisAtributo } from "@/lib/ai-evaluation/niveis/atributos"
/** O modelo da avaliação dos níveis (selo de procedência da ficha). Reexportado: o app lê os Níveis só por aqui. */
export { NIVEIS_MODELO as LEVEL_EVALUATION_MODEL } from "@/lib/ai-evaluation/niveis/publico"

export type LevelOrigin = "ia" | "listas" | "ia_sem_lista"

export interface LevelValue {
  attribute: string
  level: string
  /** Posição na tabela da ferramenta (0 = o primeiro nível). Nas categorias, só a ordem do enum. */
  index: number
  ordered: boolean
  lowConfidence: boolean
  /** Vazio nas leituras de lista (que não trazem o texto). */
  justification: string
  origin: LevelOrigin
}

export interface WorkLevels {
  workId: string
  evaluationId: string
  evaluatedAt: string
  /** Quando a evidência lida pela avaliação foi tirada — a régua de "reviews novas desde a avaliação". */
  evidenceAsOf: string
  evidenceSource: string
  evidenceFlags: string[]
  promptVersion: string
  configId: string
  /** A entrada tinha o bloco VERSÕES (obra com duas versões no momento da avaliação). */
  twoVersions: boolean
  summary: string | null
  /** Os 15, edição `obra`. Em obra com duas versões, `conteudo_adulto` aqui é o da versão ADULTA. */
  attrs: Record<string, LevelValue>
  /** Só em obra com duas versões: o Conteúdo Adulto da versão normal. */
  adultNormal: LevelValue | null
}

/** Linha da view `current_attribute_levels` (e de `work_attribute_levels`). */
export interface LevelRow {
  work_id: string
  attribute: string
  edition: "obra" | "normal"
  level: string
  level_index: number
  ordered: boolean
  low_confidence: boolean
  justification?: string | null
  origin: LevelOrigin
}

/** Linha de `attribute_level_evaluations` que o app lê. */
export interface LevelEvaluationRow {
  id: string
  work_id: string
  evaluated_at: string
  evidence_as_of: string
  evidence_source: string
  evidence_flags: string[] | null
  prompt_version: string
  config_id: string
  two_versions: boolean
  summary: string | null
}

/**
 * Agrupa as linhas por obra. FALHA ALTO se uma obra corrente vier sem os 15 atributos: completar o que
 * faltou é exatamente o que a régua proíbe, e uma obra pela metade tem que aparecer como defeito.
 */
export function groupWorkLevels(evaluations: LevelEvaluationRow[], rows: LevelRow[]): Map<string, WorkLevels> {
  const out = new Map<string, WorkLevels>()
  for (const e of evaluations) {
    out.set(e.work_id, {
      workId: e.work_id,
      evaluationId: e.id,
      evaluatedAt: e.evaluated_at,
      evidenceAsOf: e.evidence_as_of,
      evidenceSource: e.evidence_source,
      evidenceFlags: e.evidence_flags ?? [],
      promptVersion: e.prompt_version,
      configId: e.config_id,
      twoVersions: e.two_versions,
      summary: e.summary,
      attrs: {},
      adultNormal: null,
    })
  }
  for (const r of rows) {
    const w = out.get(r.work_id)
    if (!w) continue
    const v: LevelValue = {
      attribute: r.attribute,
      level: r.level,
      index: r.level_index,
      ordered: r.ordered,
      lowConfidence: r.low_confidence,
      justification: r.justification ?? "",
      origin: r.origin,
    }
    if (r.edition === "normal") w.adultNormal = v
    else w.attrs[r.attribute] = v
  }
  for (const w of out.values()) {
    const faltam = NIVEIS_ATRIBUTOS.filter((a) => !w.attrs[a.campo]).map((a) => a.campo)
    if (faltam.length) throw new Error(`níveis: a avaliação em vigor da obra ${w.workId} veio sem ${faltam.join(", ")}`)
    if (w.twoVersions && !w.adultNormal) throw new Error(`níveis: a obra ${w.workId} tem duas versões e veio sem a versão normal`)
  }
  return out
}

// ── estrutura de versões ──────────────────────────────────────────────────────────────────────

export type LevelsUsability = { ok: true } | { ok: false; reason: "versions_changed" }

/**
 * A avaliação ainda descreve a obra? Ela foi feita sabendo se havia duas versões; se a estrutura mudou
 * depois (a obra passou a ter duas versões, ou deixou de ter), o Conteúdo Adulto dela descreve outra
 * coisa. Nesse caso a obra conta como PENDENTE (reavaliar), nunca com o nível de uma versão no lugar da outra.
 */
/**
 * "Ficha incompleta — esperando o curador": a obra nunca passou por avaliação nenhuma. Dono único da pergunta (a faixa
 * da ficha e os pedidos do leitor a fazem).
 *
 * 🔴 `ai_eval_status` é o status da avaliação ANTIGA (v32), e a avaliação em níveis não mexe nele: obra criada depois
 * da troca fica `pending` para sempre. Por isso obra com avaliação em níveis em vigor já conta como avaliada, mesmo com
 * o status antigo `pending` (em 31/12/2026 eram 12 das 25 obras ativas `pending`, todas com a faixa por engano). Obra
 * avaliada só na v32 tem o status `done` e também não está incompleta. A avaliação em níveis que deixou de valer
 * (versões mudaram) segue contando como avaliada: quem diz que falta reavaliar é o cartão Atributos.
 */
export function isAwaitingFirstEvaluation(aiEvalStatus: string | null | undefined, levels: WorkLevels | null): boolean {
  return aiEvalStatus === "pending" && levels == null
}

export function levelsUsable(levels: WorkLevels, editionState: string | null | undefined): LevelsUsability {
  const mixedNow = editionState === "mixed"
  return mixedNow === levels.twoVersions ? { ok: true } : { ok: false, reason: "versions_changed" }
}

/** O Conteúdo Adulto de uma edição: obra de uma versão ⇒ o da obra; mixed ⇒ normal ou adulta. */
export function adultLevelFor(levels: WorkLevels, edition: "normal" | "r18" | null): LevelValue | null {
  if (!levels.twoVersions) return levels.attrs.conteudo_adulto ?? null
  return edition === "normal" ? levels.adultNormal : levels.attrs.conteudo_adulto ?? null
}

// ── codificação do modelo (Nota Prevista e Chance) ─────────────────────────────────────────────

/**
 * Ordem das colunas do modelo, a do teste da etapa 5 (`comparar-prevista-vu.ts`): os 12 ordenados na
 * ordem das seções do sistema e, depois, os 3 sem ordem na ordem do teste (Dinamismo, Época, Região).
 * Um indicador por nível, menos o primeiro (referência).
 */
const MODEL_CATEGORICAL_ORDER = ["dinamismo", "epoca", "regiao"] as const

function modelAttributes(): readonly NiveisAtributo[] {
  const ordenados = NIVEIS_ATRIBUTOS.filter((a) => a.tipo === "ordenado")
  const categorias = MODEL_CATEGORICAL_ORDER.map((c) => niveisAtributo(c))
  return [...ordenados, ...categorias]
}

export const LEVEL_MODEL_ATTRIBUTES: readonly NiveisAtributo[] = modelAttributes()

/** Os 15 por campo (nome de exibição, níveis, tipo). Reexportado para quem é do app e não do avaliador. */
export const LEVEL_ATTRIBUTES_BY_FIELD: ReadonlyMap<string, NiveisAtributo> = new Map(NIVEIS_ATRIBUTOS.map((a) => [a.campo, a]))
export const LEVEL_ATTRIBUTES: readonly NiveisAtributo[] = NIVEIS_ATRIBUTOS
export type { NiveisAtributo as LevelAttribute }

/** Nome da coluna do indicador do nível `i` (1..k−1) do atributo. */
export const levelFeatureName = (attribute: string, i: number) => `x_${attribute}_${i}`

export const LEVEL_MODEL_FEATURES: readonly string[] = LEVEL_MODEL_ATTRIBUTES.flatMap((a) =>
  a.niveis.slice(1).map((_, i) => levelFeatureName(a.campo, i + 1)),
)

const FEATURE_RE = /^x_([a-z_]+)_(\d+)$/
/** De uma coluna do modelo, o atributo e o nível. `null` se o nome não for de nível. */
export function parseLevelFeature(name: string): { attribute: string; index: number; level: string } | null {
  const m = FEATURE_RE.exec(name)
  if (!m) return null
  const a = NIVEIS_ATRIBUTOS.find((x) => x.campo === m[1])
  const index = Number(m[2])
  if (!a || index < 1 || index >= a.niveis.length) return null
  return { attribute: a.campo, index, level: a.niveis[index] }
}

/**
 * O mapa de colunas de uma obra: 1 no nível dela, 0 nos outros. `adultEdition` escolhe o Conteúdo Adulto
 * (obra de uma versão ignora o argumento). Sem nível de Conteúdo Adulto na edição pedida ⇒ null (a
 * previsão dessa edição não existe).
 */
export function levelFeatureMap(levels: WorkLevels, adultEdition: "normal" | "r18" | null): Record<string, number> | null {
  const m: Record<string, number> = {}
  for (const a of LEVEL_MODEL_ATTRIBUTES) {
    const v = a.campo === "conteudo_adulto" ? adultLevelFor(levels, adultEdition) : levels.attrs[a.campo]
    if (!v) return null
    const c = a.niveis.indexOf(v.level)
    if (c < 0) throw new Error(`níveis: ${a.campo} com nível fora da tabela (${v.level})`)
    a.niveis.slice(1).forEach((_, i) => (m[levelFeatureName(a.campo, i + 1)] = c === i + 1 ? 1 : 0))
  }
  return m
}

/**
 * A edição de Conteúdo Adulto do RÓTULO (treino), como no teste: a versão lida, se for a normal e houver
 * nível dela; em todo outro caso, o nível da avaliação (a versão adulta, nas obras com duas versões).
 */
export function trainingAdultEdition(levels: WorkLevels, readEdition: string | null | undefined): "normal" | "r18" | null {
  if (!levels.twoVersions) return null
  return readEdition === "normal" && levels.adultNormal ? "normal" : "r18"
}

// ── regra 18+ (troca/REGRA-CONTEUDO-ADULTO.md, 27/12/2026) ─────────────────────────────────────

const EXPLICITOS = new Set(niveisExplicitosDeConteudoAdulto())
export const isExplicitAdultLevel = (level: string | null | undefined) => level != null && EXPLICITOS.has(level)

/**
 * `works.adult_by_level`: obra de uma versão ⇒ o nível da obra é explícito; obra mixed ⇒ o da versão
 * NORMAL (a adulta já fica escondida pelo estado editorial). Sem avaliação, ou com a estrutura de versões
 * mudada, é `false`: o gate fica exatamente o de hoje. O nível nunca libera — a coluna só SOMA.
 */
export function adultByLevel(levels: WorkLevels | null | undefined, editionState: string | null | undefined): boolean {
  if (!levels || !levelsUsable(levels, editionState).ok) return false
  const v = levels.twoVersions ? levels.adultNormal : levels.attrs.conteudo_adulto
  return isExplicitAdultLevel(v?.level)
}

// ── exibição ─────────────────────────────────────────────────────────────────────────────────

/**
 * Atributos sob LACRE de exibição: protegidos pela auditoria (decisão da curadora) — não aparecem em
 * ficha, filtro, coluna, comparador nem explicação por obra enquanto o lacre valer. Continuam no
 * CÁLCULO (são parte da configuração validada). `NEXT_PUBLIC_NIVEIS_LACRE` troca a lista ("" = sem lacre).
 */
const LACRE_PADRAO = "tragedia,protagonista_marcante"
export function sealedLevelAttributes(raw = process.env.NEXT_PUBLIC_NIVEIS_LACRE): ReadonlySet<string> {
  const lista = (raw ?? LACRE_PADRAO).split(",").map((s) => s.trim()).filter(Boolean)
  return new Set(lista)
}
export const isLevelSealed = (attribute: string, sealed = sealedLevelAttributes()) => sealed.has(attribute)

/** Os atributos que a tela mostra, na ordem do sistema (seções 1–15), sem os lacrados. */
export function visibleLevelAttributes(sealed = sealedLevelAttributes()): readonly NiveisAtributo[] {
  return NIVEIS_ATRIBUTOS.filter((a) => !sealed.has(a.campo))
}

/** Para a barra discreta do nível: posição (1..k) e total. Categoria ⇒ null (não tem "mais" nem "menos"). */
export function levelStep(attribute: string, level: string): { position: number; total: number } | null {
  const a = niveisAtributo(attribute)
  if (a.tipo === "categoria") return null
  const i = a.niveis.indexOf(level)
  if (i < 0) return null
  return { position: i + 1, total: a.niveis.length }
}
