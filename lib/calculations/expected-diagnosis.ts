/**
 * O que impede a Nota Prevista de uma obra — módulo PURO e dono do diagnóstico que a página da obra
 * mostra à curadoria (`components/titles/expected-blockers-panel.tsx`).
 *
 * 🔴 Ele NÃO tem regra própria: cada motivo sai do mesmo dono que decide a nota.
 *   · os 9 atributos: `missingScoringAttributes` (`scoring-features.ts`), o gate do próprio recálculo
 *     (`server/actions/calculations.ts`), sobre o mapa de `predictionAttributeMap` — a mesma montagem
 *     do `buildWork` (transição de `fantasy` + Conteúdo Adulto da versão). A equivalência com o
 *     `buildWork` é conferida em `tests/unit/calculations/diagnostico-da-prevista.test.ts`.
 *   · a nota exibida por versão: `predictionForEdition`.
 *   · por que a versão não foi preenchida sozinha: `planStructuralInference` e `explainSexualNature`.
 * Um diagnóstico com regra própria diria uma coisa enquanto o recálculo faz outra.
 */
import { CRITERIA_INFO } from "@/lib/constants/criteria"
import { EXPLICIT_GENRES } from "@/lib/ai-evaluation/adult-content-rules"
import { SCORING_CRITERION_SLUGS, missingScoringAttributes } from "@/lib/calculations/scoring-features"
import type { ScoringCriterionSlug } from "@/lib/calculations/scoring-features"
import { applyTransitionalFantasy, resolveTransitionalFantasy } from "@/lib/calculations/fantasy-scoring-transition"
import {
  EDITION_AWARE_SCORING_CONTRACTS,
  adultContentFor,
  editionScoreProvenance,
  predictionForEdition,
  scoresForEdition,
} from "@/lib/editions/mixed-edition"
import type { AdultContentResolution, EditionScoreRow, EditionScoreSource, MixedEdition } from "@/lib/editions/mixed-edition"
import {
  ADULT_EDITION_SEXUAL_FLOOR,
  AI_EVALUATION_VERSIONS_THAT_CONFIRM,
  SEXUAL_EXTERNAL_RATINGS,
  SEXUAL_RATING_LABEL_TAGS,
  STANDARD_EDITION_BASE,
  explainSexualNature,
  planStructuralInference,
} from "@/lib/editions/structural-inference"
import type { AiEvaluationMiss, SexualNatureExplanation, StructuralFacts, StructuralGap } from "@/lib/editions/structural-inference"
import { formatProvenanceWhen } from "@/lib/date-utils"

// ── A régua do recálculo ─────────────────────────────────────────────────────────────────────

/**
 * O mapa de notas que a PREVISÃO vê numa versão — a mesma montagem do `buildWork`: as linhas de
 * `category_scores` (com o mesmo `Number()`), o slot `fantasy` pela transição e o Conteúdo Adulto
 * trocado pelo da versão (ou removido, quando ela não tem).
 */
export function predictionAttributeMap(
  rows: ReadonlyArray<{ criterion_slug: string; score: unknown }>,
  resolution: AdultContentResolution,
): Record<string, number> {
  const raw: Record<string, number> = {}
  for (const r of rows) raw[r.criterion_slug] = Number(r.score)
  applyTransitionalFantasy({ raw, calibrated: {} }, resolveTransitionalFantasy(rows))
  return scoresForEdition(raw, resolution)
}

// ── O diagnóstico ───────────────────────────────────────────────────────────────────────────

/** Quem marcou "não avaliado" numa versão, e quando. */
export interface EditionMark {
  decidedBy: string | null
  updatedAt: string | null
}

/** Por que a inferência estrutural não preencheu (ou vai preencher) o Conteúdo Adulto da versão. */
export type EditionInferenceView =
  /** O próximo recálculo preenche sozinho (a política tem alvo e a linha aceita). */
  | { kind: "vai_preencher"; score: number }
  /** A política não tem alvo para esta versão. */
  | { kind: "lacuna"; gap: StructuralGap }
  /** A curadoria registrou "não avaliado": a inferência nunca sobrescreve. */
  | { kind: "curadoria_nao_avaliado" }
  /** Os fatos não foram lidos (erro de leitura). */
  | { kind: "indisponivel" }

export type ExpectedBlocker =
  /** O recálculo não calcula obra arquivada. */
  | { kind: "arquivada" }
  /** Atributos do cálculo sem nota (fora o Conteúdo Adulto da versão de uma mixed). */
  | { kind: "faltam_atributos"; slugs: ScoringCriterionSlug[] }
  /** Obra mixed: a versão não tem nota de Conteúdo Adulto própria. */
  | { kind: "conteudo_adulto_da_versao"; edition: MixedEdition; row: EditionScoreRow | null; mark: EditionMark | null; inference: EditionInferenceView }
  /** Não há linha de notas desta obra para quem vê. */
  | { kind: "sem_recalculo" }
  /** Obra mixed com a linha gravada por um contrato que não conhece versão. */
  | { kind: "calculo_anterior_as_versoes"; contract: string | null }
  /** Nada bloqueia: os atributos estão completos e a nota aparece no próximo recálculo. */
  | { kind: "aguarda_recalculo" }

export interface ExpectedTargetDiagnosis {
  /** null = obra não-mixed (uma nota só). */
  edition: MixedEdition | null
  /** A nota que a página mostraria nesta versão. */
  score: number | null
  /** Vazio = tem nota. */
  blockers: ExpectedBlocker[]
  /** O Conteúdo Adulto que a versão tem (para a linha da versão que está bem). */
  adultResolution: AdultContentResolution
}

export interface ExpectedDiagnosis {
  targets: ExpectedTargetDiagnosis[]
  /** As provas checadas, quando alguma versão para em "natureza sexual não confirmada". */
  sexualNature: SexualNatureExplanation | null
}

export interface ExpectedDiagnosisInput {
  isArchived: boolean
  isMixed: boolean
  /** A linha de notas COMO LIDA (antes de `predictionForEdition`), ou null quando não há. */
  scoresRow: Record<string, unknown> | null | undefined
  categoryRows: ReadonlyArray<{ criterion_slug: string; score: unknown }>
  editionRows: ReadonlyArray<EditionScoreRow>
  /** Quem marcou cada versão — só a tela da curadoria lê (fora do select compartilhado). */
  editionMarks?: Partial<Record<MixedEdition, EditionMark>>
  /** Os fatos da política. `undefined` = não pedidos; `null` = a leitura falhou. */
  structuralFacts?: StructuralFacts | null
}

const RECALC_ONLY: ReadonlySet<ExpectedBlocker["kind"]> = new Set(["sem_recalculo", "calculo_anterior_as_versoes", "aguarda_recalculo"])

export function diagnoseExpected(input: ExpectedDiagnosisInput): ExpectedDiagnosis {
  const editions: Array<MixedEdition | null> = input.isMixed ? ["normal", "r18"] : [null]
  const plan = input.structuralFacts ? planStructuralInference(input.structuralFacts) : null
  const contract = typeof input.scoresRow?.scoring_contract === "string" ? input.scoresRow.scoring_contract : null

  const targets = editions.map((edition): ExpectedTargetDiagnosis => {
    const adultResolution = adultContentFor(
      { isMixed: input.isMixed, legacyScore: legacyAdult(input.categoryRows), editionRows: input.editionRows },
      edition,
    )
    const shown = input.scoresRow ? predictionForEdition(input.scoresRow, input.isMixed, edition).row : null
    const score = numOrNull(shown?.expected_score)
    if (score != null) return { edition, score, blockers: [], adultResolution }
    if (input.isArchived) return { edition, score, blockers: [{ kind: "arquivada" }], adultResolution }

    const blockers: ExpectedBlocker[] = []
    let missing = missingScoringAttributes(predictionAttributeMap(input.categoryRows, adultResolution))
    if (edition && adultResolution.kind === "absent") {
      blockers.push({
        kind: "conteudo_adulto_da_versao",
        edition,
        row: adultResolution.row,
        mark: adultResolution.row ? input.editionMarks?.[edition] ?? null : null,
        inference: inferenceView(plan, edition, input.structuralFacts),
      })
      missing = missing.filter((s) => s !== "adult_content")
    }
    if (missing.length > 0) blockers.push({ kind: "faltam_atributos", slugs: missing })
    if (blockers.length === 0) {
      if (!input.scoresRow) blockers.push({ kind: "sem_recalculo" })
      else if (input.isMixed && !(contract && EDITION_AWARE_SCORING_CONTRACTS.has(contract)))
        blockers.push({ kind: "calculo_anterior_as_versoes", contract })
      else blockers.push({ kind: "aguarda_recalculo" })
    }
    return { edition, score, blockers, adultResolution }
  })

  const paraNaNatureza = targets.some((t) =>
    t.blockers.some((b) => b.kind === "conteudo_adulto_da_versao" && b.inference.kind === "lacuna" && b.inference.gap.kind === "natureza_sexual"),
  )
  const f = input.structuralFacts
  const sexualNature =
    paraNaNatureza && f
      ? explainSexualNature({
          tags: f.tags,
          muGenres: f.muGenres,
          externalRatings: f.externalRatings,
          aiEvaluation: f.aiEvaluation,
          adultEditionRow: f.current.r18,
        })
      : null
  return { targets, sexualNature }
}

function inferenceView(
  plan: ReturnType<typeof planStructuralInference> | null,
  edition: MixedEdition,
  facts: StructuralFacts | null | undefined,
): EditionInferenceView {
  if (!plan || !facts) return { kind: "indisponivel" }
  const d = plan.decisions[edition]
  if (d.kind === "infer") return { kind: "vai_preencher", score: d.target.score }
  if (d.kind === "preserve" && d.current.source === "not_rated" && d.current.decidedBy === "curator") return { kind: "curadoria_nao_avaliado" }
  const gap = plan.gaps[edition]
  if (gap) return { kind: "lacuna", gap }
  return { kind: "indisponivel" }
}

/** Alguma versão sem nota? É o que decide se o painel aparece. */
export function hasBlockedTarget(d: ExpectedDiagnosis): boolean {
  return d.targets.some((t) => t.blockers.length > 0)
}

/** Alguma versão para no Conteúdo Adulto da versão? Só então vale ler os fatos da política. */
export function needsStructuralFacts(d: ExpectedDiagnosis): boolean {
  return d.targets.some((t) => t.blockers.some((b) => b.kind === "conteudo_adulto_da_versao"))
}

// ── O texto da tela ─────────────────────────────────────────────────────────────────────────

export interface ExpectedDiagnosisView {
  headline: string
  summary: string
  targets: Array<{ label: string; ok: boolean; scoreText: string; lines: string[] }>
  proofs: { intro: string; items: Array<{ source: string; text: string }> } | null
  steps: string[]
}

const EDITION_NAME: Record<MixedEdition, string> = { normal: "versão normal", r18: "versão R18" }
const SOURCE_NAME: Partial<Record<EditionScoreSource, string>> = {
  curator_confirmed: "Nota da curadoria na R18",
  ai_evaluated: "Avaliação de IA da R18",
  reused_existing: "Nota da R18 (da avaliação da obra)",
}

/** O texto do painel. Null quando nenhuma versão está sem nota (o painel não aparece). */
export function describeExpectedDiagnosis(d: ExpectedDiagnosis): ExpectedDiagnosisView | null {
  const blocked = d.targets.filter((t) => t.blockers.length > 0)
  if (blocked.length === 0) return null
  const isMixed = d.targets.length > 1
  const allBlockers = blocked.flatMap((t) => t.blockers)
  const onlyRecalc = allBlockers.every((b) => RECALC_ONLY.has(b.kind))

  const qual = !isMixed ? "" : blocked.length === 2 ? " nas duas versões" : ` da ${EDITION_NAME[blocked[0].edition!]}`
  const headline = onlyRecalc
    ? `Nota Prevista${isMixed && blocked.length === 1 ? qual : ""} ainda não calculada`
    : isMixed && blocked.length === 1
      ? `Nota Prevista${qual} bloqueada`
      : `Nota Prevista bloqueada${qual}`

  return {
    headline,
    summary: onlyRecalc ? "nada bloqueia: ela aparece no próximo recálculo" : summaryOf(blocked),
    targets: d.targets.map((t) => targetView(t, isMixed)),
    proofs: d.sexualNature ? proofsView(d, d.sexualNature) : null,
    steps: stepsOf(d, blocked, onlyRecalc),
  }
}

function summaryOf(blocked: ExpectedTargetDiagnosis[]): string {
  const frases: string[] = []
  const adulto = blocked.filter((t) => t.blockers.some((b) => b.kind === "conteudo_adulto_da_versao"))
  if (blocked.some((t) => t.blockers.some((b) => b.kind === "arquivada"))) frases.push("obra arquivada: o recálculo não calcula obras arquivadas")
  if (adulto.length > 0) frases.push(adulto.length === 2 ? "falta o Conteúdo Adulto de cada versão" : "falta o Conteúdo Adulto desta versão")
  const faltam = blocked.flatMap((t) => t.blockers).find((b) => b.kind === "faltam_atributos")
  if (faltam && faltam.kind === "faltam_atributos") frases.push(missingPhrase(faltam.slugs, false))
  return frases.join("; ")
}

function missingPhrase(slugs: readonly ScoringCriterionSlug[], comLista: boolean): string {
  const nomes = joinPt(slugs.map(criterionName))
  if (slugs.length === SCORING_CRITERION_SLUGS.length) return comLista ? `Faltam os ${slugs.length} atributos do cálculo: ${nomes}.` : `faltam os ${slugs.length} atributos do cálculo`
  if (slugs.length === 1) return comLista ? `Falta o atributo ${nomes}.` : `falta o atributo ${nomes}`
  return comLista ? `Faltam ${slugs.length} atributos: ${nomes}.` : `faltam ${slugs.length} atributos: ${nomes}`
}

function targetView(t: ExpectedTargetDiagnosis, isMixed: boolean): ExpectedDiagnosisView["targets"][number] {
  const label = t.edition ? (t.edition === "normal" ? "Versão normal" : "Versão R18") : "Obra"
  if (t.blockers.length === 0) {
    const lines: string[] = []
    if (isMixed && t.adultResolution.kind === "edition") {
      const prov = editionScoreProvenance(t.adultResolution)
      lines.push(`Conteúdo Adulto ${num(t.adultResolution.score, 1)}${prov ? ` · ${prov.label}` : ""}.`)
    }
    return { label, ok: true, scoreText: t.score == null ? "—" : num(t.score, 2), lines }
  }
  const lines: string[] = []
  for (const b of t.blockers) {
    switch (b.kind) {
      case "arquivada":
        lines.push("Obra arquivada: o recálculo não calcula obras arquivadas.")
        break
      case "faltam_atributos":
        lines.push(missingPhrase(b.slugs, true))
        break
      case "conteudo_adulto_da_versao":
        lines.push("Falta: Conteúdo Adulto desta versão.")
        lines.push(markLine(b))
        lines.push(...inferenceLines(b.inference))
        break
      case "sem_recalculo":
        lines.push("Nenhum recálculo gravou nota para esta obra ainda.")
        break
      case "calculo_anterior_as_versoes":
        lines.push("A nota gravada é de um cálculo anterior às versões.")
        break
      case "aguarda_recalculo":
        lines.push("Os atributos estão completos: a nota aparece no próximo recálculo.")
        break
    }
  }
  return { label, ok: false, scoreText: "sem nota", lines: lines.filter(Boolean) }
}

function markLine(b: Extract<ExpectedBlocker, { kind: "conteudo_adulto_da_versao" }>): string {
  if (!b.row) return "Ainda não tem nota de Conteúdo Adulto."
  const quem = b.mark?.decidedBy === "audit" ? " pela auditoria" : b.mark?.decidedBy === "curator" ? " pela curadoria" : ""
  const quando = formatProvenanceWhen(b.mark?.updatedAt)
  return `Marcado “não avaliado”${quem}${quando ? ` (${quando})` : ""}.`
}

function inferenceLines(v: EditionInferenceView): string[] {
  switch (v.kind) {
    case "vai_preencher":
      return [`O preenchimento automático dá ${num(v.score, 1)} a esta versão no próximo recálculo.`]
    case "curadoria_nao_avaliado":
      return ["O preenchimento automático não sobrescreve o “não avaliado” da curadoria."]
    case "indisponivel":
      return ["Não consegui conferir o preenchimento automático (erro ao ler o banco)."]
    case "lacuna":
      if (v.gap.kind === "rotulo_padrao")
        return [`No MangaUpdates a versão normal está como ${v.gap.label}: só R15/R16 tem base automática.`]
      return []
  }
}

function proofsView(d: ExpectedDiagnosis, e: SexualNatureExplanation): NonNullable<ExpectedDiagnosisView["proofs"]> {
  const naNatureza = d.targets
    .filter((t) => t.blockers.some((b) => b.kind === "conteudo_adulto_da_versao" && b.inference.kind === "lacuna" && b.inference.gap.kind === "natureza_sexual"))
    .map((t) => t.edition)
  const base = num(STANDARD_EDITION_BASE, 1)
  const piso = num(ADULT_EDITION_SEXUAL_FLOOR, 1)
  const intro =
    naNatureza.length === 2
      ? `O preenchimento automático (${base} na normal, ${piso} na R18) só entra quando a versão R18 é comprovadamente sexual. Nada comprova:`
      : naNatureza[0] === "normal"
        ? `A versão normal (R15) ganha ${base} sozinha só quando a versão R18 é comprovadamente sexual. Nada comprova:`
        : `A versão R18 ganha ${piso} sozinha só quando é comprovadamente sexual. Nada comprova:`

  const items: Array<{ source: string; text: string }> = []
  const limiar = `comprova a partir de ${num(ADULT_EDITION_SEXUAL_FLOOR, 0)}`
  if (e.adultEditionRow && !e.adultEditionRow.counts)
    items.push({ source: `${SOURCE_NAME[e.adultEditionRow.source] ?? "Nota da R18"}: ${num(e.adultEditionRow.score, 1)}`, text: limiar })

  const ia = e.aiEvaluation
  if (!ia.verdict.counts) {
    const v = ia.facts?.promptVersion ? ` (${ia.facts.promptVersion})` : ""
    const nota = ia.facts?.adultContent != null ? `: ${num(ia.facts.adultContent, 1)}` : ""
    const versoes = [...AI_EVALUATION_VERSIONS_THAT_CONFIRM].join(", ")
    const texto: Record<AiEvaluationMiss, string> = {
      // O carregador da política só guarda a avaliação da versão de prompt que pode comprovar: ausente
      // aqui é "nenhuma avaliação nessa versão", não "nenhuma avaliação".
      sem_avaliacao: `nenhuma avaliação na versão de prompt que pode comprovar (${versoes})`,
      versao_de_prompt: `versão de prompt que não comprova (comprova a ${versoes})`,
      sem_nota: "sem nota de Conteúdo Adulto",
      abaixo_do_limiar: limiar,
      sem_registro_do_limite: "não registrou o limite de tag: não dá para saber se a nota veio da leitura",
      piso_de_tag: "a nota veio de um piso de tag, não da leitura",
    }
    items.push({ source: `Avaliação de IA${v}${nota}`, text: texto[ia.verdict.why] })
  }

  // Tags agrupadas pelo motivo — "Adult" e "R19" são o mesmo caso.
  const grupos = new Map<string, string[]>()
  for (const t of e.tags) {
    if (t.verdict.counts) continue
    const motivo =
      t.verdict.why === "procedencia"
        ? t.source === "ai_inferred"
          ? "inferida pela IA, não comprova"
          : t.source === "synopsis_marker"
            ? "marcador da sinopse, não comprova"
            : "procedência que não comprova"
        : t.verdict.why === "rotulo_de_idade"
          ? "rótulo de idade, não comprova"
          : "sem nível de conteúdo sexual, não comprova"
    grupos.set(motivo, [...(grupos.get(motivo) ?? []), t.name])
  }
  if (e.tags.length === 0) items.push({ source: "Tags", text: "nenhuma tag de ato ou de conteúdo sexual" })
  for (const [motivo, nomes] of grupos)
    items.push({ source: `${nomes.length === 1 ? "Tag" : "Tags"} ${joinPt(nomes.map((n) => `“${n}”`))}`, text: motivo })

  if (e.muExplicitGenres.length === 0)
    items.push({ source: "MangaUpdates", text: `nenhum gênero ${joinPt(EXPLICIT_GENRES.map(capitalize), "ou")}` })

  const sexuais = joinPt([...SEXUAL_EXTERNAL_RATINGS], "ou")
  if (e.externalRatings.length === 0) items.push({ source: "Classificação da fonte (MangaDex/ComicK)", text: "nenhuma" })
  for (const r of e.externalRatings) if (!r.counts) items.push({ source: `Classificação da fonte: ${r.rating}`, text: `comprovam só ${sexuais}` })

  return { intro, items }
}

function stepsOf(d: ExpectedDiagnosis, blocked: ExpectedTargetDiagnosis[], onlyRecalc: boolean): string[] {
  if (onlyRecalc) return ["Recalcular notas."]
  const steps: string[] = []
  const all = blocked.flatMap((t) => t.blockers)
  if (all.some((b) => b.kind === "arquivada")) {
    steps.push("Desarquive a obra: o recálculo não calcula obras arquivadas.")
    return steps
  }
  if (all.some((b) => b.kind === "faltam_atributos")) steps.push("Avaliar com IA (aba Análise da IA).")

  const adulto = all.filter((b): b is Extract<ExpectedBlocker, { kind: "conteudo_adulto_da_versao" }> => b.kind === "conteudo_adulto_da_versao")
  const manuais = adulto.filter((b) => b.inference.kind !== "vai_preencher").map((b) => b.edition)
  const naNatureza = adulto.filter((b) => b.inference.kind === "lacuna" && b.inference.gap.kind === "natureza_sexual").map((b) => b.edition)
  if (naNatureza.length > 0) {
    const tags = joinPt([...SEXUAL_RATING_LABEL_TAGS], "ou")
    const r18Forte = d.sexualNature?.adultEditionRow != null && !d.sexualNature.adultEditionRow.counts
    const quem = naNatureza.length === 2 ? "as duas versões ganham nota sozinhas" : naNatureza[0] === "normal" ? "a versão normal ganha nota sozinha" : "a versão R18 ganha nota sozinha"
    steps.push(
      `Se a versão R18 tem sexo explícito: a tag ${tags} pelo Editar da obra${r18Forte ? `, ou a nota da R18 em ${num(ADULT_EDITION_SEXUAL_FLOOR, 0)} ou mais` : ""} — ${quem}.`,
    )
  }
  if (manuais.length > 0) {
    const qual = manuais.length === 2 ? "das duas versões" : `da ${EDITION_NAME[manuais[0]]}`
    steps.push(`Se você leu a obra: dê o Conteúdo Adulto ${qual} em ⋯ › Versões da obra…`)
  }
  steps.push("Depois: Recalcular notas.")
  return steps
}

// ── Utilidades ──────────────────────────────────────────────────────────────────────────────

function legacyAdult(rows: ReadonlyArray<{ criterion_slug: string; score: unknown }>): number | null {
  const r = rows.find((x) => x.criterion_slug === "adult_content")
  return r == null || r.score == null ? null : Number(r.score)
}

function criterionName(slug: string): string {
  return CRITERIA_INFO[slug]?.name ?? slug
}

function num(n: number, casas: number): string {
  return n.toFixed(casas).replace(".", ",")
}

function numOrNull(v: unknown): number | null {
  if (v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function joinPt(xs: readonly string[], conj: "e" | "ou" = "e"): string {
  if (xs.length <= 1) return xs.join("")
  return `${xs.slice(0, -1).join(", ")} ${conj} ${xs[xs.length - 1]}`
}
