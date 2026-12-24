/**
 * Inferência ESTRUTURAL da nota de Conteúdo Adulto por versão das obras `mixed` — módulo PURO e dono
 * ÚNICO da política. Nada aqui lê ou grava banco: recebe os fatos da obra e devolve um PLANO por
 * versão. Quem executa é `server/editions/structural-inference-sync.ts`.
 *
 * A pergunta que ela responde: quando a estrutura editorial já restringe a faixa plausível da nota,
 * qual é o valor conservador que dá para afirmar SEM avaliar a versão?
 *
 * | versão  | quando                                                                 | nota                          | regra                |
 * |---------|------------------------------------------------------------------------|-------------------------------|----------------------|
 * | padrão  | mixed, rótulo R15/R16, natureza sexual da adulta confirmada | topo da faixa 4–6 (Sugestivo) | `base_padrao_r15`    |
 * | adulta  | mixed, natureza sexual confirmada                           | início da faixa 9–10 (Smut)   | `piso_adulta_sexual` |
 *
 * ⚠️ R18 só nos capítulos extras (`work_edition_state.r18_extra_chapters`) NÃO muda nenhuma das duas
 * (decisão da Ana, 2026-11-24): os extras fazem parte da obra, e o dado é informação para o leitor, não
 * filtro da nota. Até então a padrão dessas obras ficava sem base — e sem Nota Prevista na versão que a
 * conta nova vê (ocultar 18+ vem ligado). O conserto de verdade é a avaliação de IA dar uma nota por
 * versão; esta base é a reserva até lá.
 *
 * 🔴 A fronteira é a REGRA DE PRODUTO das obras mixed (2026-10-16): a versão padrão nunca entra na
 * faixa explícita, e a versão adulta de natureza sexual nunca fica abaixo dela. O limiar é o da régua
 * da avaliação (`EXPLICIT_FLOOR`, faixa 9–10 "há cena de sexo explícito"), e o mesmo predicado
 * (`editionBoundsViolation`) vale para a inferência, para a curadoria e para a tela.
 *
 * O piso NÃO estima intensidade: diz "esta é a edição adulta sexual; este é o menor valor compatível
 * com a categoria". Avaliação ou curadoria podem subir dentro da faixa. Uma leitura humana abaixo do
 * piso numa edição adulta sexual é conflito de CLASSIFICAÇÃO (estado ou subtipo da versão) ou de
 * nota — nunca autoriza quebrar a fronteira.
 *
 * Os valores DERIVAM das constantes da régua (`R15_FROM_R19_CEILING`, `EXPLICIT_FLOOR`): a base da
 * padrão é o teto que a avaliação aplica a obra R15, e o piso da adulta é o limiar explícito.
 *
 * ⚠️ Nunca substitui nota mais forte (`curator_confirmed`, `ai_evaluated`, `reused_existing`) nem o
 * "não avaliado" que a CURADORIA registrou. E só RETIRA o que ela mesma inferiu (as regras de
 * `OWNED_STRUCTURAL_RULES`). A base provisória legada da migration 214 (`baseline_normal_mixed_v1`,
 * 5,0) é a predecessora da base R15: pode ser atualizada para ela, mas nunca retirada sozinha — quando
 * a política não a sustenta, vira CONFLITO para a curadoria.
 */
import {
  ADULT_LABEL_FLOOR,
  CONTENT_RATING_BOUNDS,
  EXPLICIT_FLOOR,
  EXPLICIT_GENRES,
  R15_FROM_R19_CEILING,
} from "@/lib/ai-evaluation/adult-content-rules"
import type { EditionScoreSource, MixedEdition } from "@/lib/editions/mixed-edition"

// ── A fronteira editorial e os valores ───────────────────────────────────────────────────────

/** Onde começa a faixa EXPLÍCITA da régua de Conteúdo Adulto — a fronteira entre as versões de uma mixed. */
export const EDITION_EXPLICIT_THRESHOLD = EXPLICIT_FLOOR

export type EditionBoundsViolation = "padrao_na_faixa_explicita" | "adulta_abaixo_do_explicito"

/**
 * A nota de uma versão de obra MIXED fora da fronteira editorial — ou null. A padrão nunca entra na
 * faixa explícita (qualquer que seja a natureza da adulta); a adulta só tem piso quando a natureza
 * sexual dela está confirmada (`sexualNatureSignals`) — adulta por violência não é a edição explícita.
 */
export function editionBoundsViolation(edition: MixedEdition, score: number, adultEditionSexual: boolean): EditionBoundsViolation | null {
  if (edition === "normal") return score >= EDITION_EXPLICIT_THRESHOLD ? "padrao_na_faixa_explicita" : null
  return adultEditionSexual && score < EDITION_EXPLICIT_THRESHOLD ? "adulta_abaixo_do_explicito" : null
}

/** Base da versão PADRÃO R15 (topo da faixa 4–6 "Sugestivo": cenas cortadas ou atenuadas). */
export const STANDARD_EDITION_BASE = R15_FROM_R19_CEILING
/**
 * Piso da versão ADULTA de natureza sexual confirmada: o início da faixa explícita. ⚠️ Os sinais (Smut,
 * erotica, tag sexual) confirmam a NATUREZA sexual da edição adulta; não provam sozinhos intensidade 9.
 * O 9 vem da classificação: mixed + edição adulta + natureza sexual confirmada ⇒ é a edição explícita.
 */
export const ADULT_EDITION_SEXUAL_FLOOR = EDITION_EXPLICIT_THRESHOLD

export const STRUCTURAL_RULES = {
  standardBase: "base_padrao_r15",
  adultFloor: "piso_adulta_sexual",
} as const
export type StructuralRule = (typeof STRUCTURAL_RULES)[keyof typeof STRUCTURAL_RULES]

/** As regras que a reconciliação CONTROLA: só linhas com elas podem ser criadas, ajustadas ou retiradas. */
export const OWNED_STRUCTURAL_RULES: readonly StructuralRule[] = [STRUCTURAL_RULES.standardBase, STRUCTURAL_RULES.adultFloor]

/** A base provisória 5,0 da migration 214 — predecessora da base R15 (atualizável, nunca retirada sozinha). */
export const LEGACY_STANDARD_BASE_RULE = "baseline_normal_mixed_v1"

/** Fontes que a inferência nunca toca: avaliação, reaproveitamento auditado, curadoria. */
export const STRONGER_EDITION_SOURCES: ReadonlySet<EditionScoreSource> = new Set([
  "reused_existing",
  "ai_evaluated",
  "curator_confirmed",
])

// ── Natureza sexual confirmada ───────────────────────────────────────────────────────────────

/**
 * Subgrupos de tag que NOMEIAM sexo (dado do banco, `tag_subgroup.slug`).
 *
 * 🔴 Estar no subgrupo NÃO basta. Dentro deles há descritores e fetiches SEM nível de nota (tier
 * nulo, só `adult_indicator`) — Whipping, Big Breasts, Gagged, Lingerie, Nudity, Aphrodisiac —, que a
 * própria régua da avaliação trata como "aviso/dinâmica, sem piso". Whipping, em particular, é a
 * marca de obra adulta por VIOLÊNCIA (medido: a única "confirmação" de uma mixed com Torture/Whipping
 * vinha dela). Por isso, dentro do subgrupo, só conta tag com nível `explicit`/`label` (ato ou
 * circunstância sexual, com piso na régua) ou com a flag FORTE de 18+ (`adult_indicator_strong`,
 * curada na migration 210: Creampie, Deepthroat, BDSM…).
 * ⚠️ A violência sexual (Sexual Assault…) mora em `sexual-themes` SEM flag nenhuma desde a migration
 * 203 — fica fora pela mesma regra.
 * ⚠️ `rating-labels` fica FORA: ali moram Adult, Mature, R19, R19 Version — rótulos de idade, que
 * podem ser por violência.
 */
export const SEXUAL_TAG_SUBGROUPS: readonly string[] = ["explicit", "sexual-acts", "sexual-themes"]
const TIERS_COM_PISO: readonly string[] = ["explicit", "label"]
/**
 * Tags de RÓTULO que nomeiam sexo — nenhuma flag do banco as separa de "Adult" (todas são `label`,
 * sem `strong`), daí a lista:
 *   · "Sexual Content" e "Borderline H" (`rating-labels`): ensaio aprovado em 2026-10-15.
 *   · "Erotica" (gênero das fontes, como o do MAL, que entra como tag): decisão da Ana, 2026-11-24. A
 *     classificação "erotica" do MangaDex/ComicK já confirmava (`SEXUAL_EXTERNAL_RATINGS`); a mesma
 *     palavra vinda como tag não confirmava.
 */
export const SEXUAL_RATING_LABEL_TAGS: readonly string[] = ["Sexual Content", "Borderline H", "Erotica"]
/**
 * Classificações externas (MangaDex/ComicK) que já valem, na régua da avaliação, pelo menos o piso
 * adulto — `erotica` (7) e `pornographic` (9). `suggestive` (5) é faixa 4–6 e não confirma nada.
 */
export const SEXUAL_EXTERNAL_RATINGS: readonly string[] = Object.entries(CONTENT_RATING_BOUNDS)
  .filter(([, bound]) => bound >= ADULT_LABEL_FLOOR)
  .map(([rating]) => rating)

/**
 * Procedências de VÍNCULO obra↔tag (`work_tags.source`) que podem confirmar a natureza sexual — lista
 * de PERMISSÃO, então procedência nova fica de fora até ser decidida aqui.
 *   · `null` — legado, formulário da obra e "Atualizar dados" (tags das fontes): humano ou externo.
 *   · `"imported"` — backfill das tags das fontes.
 *   · `"curadoria"` — decisão humana auditada (migration 212).
 * 🔴 Fora: `"ai_inferred"` é a IA lendo a sinopse e o resumo das reviews — a mesma prosa que a política
 * recusa como confirmação. Virar tag não a torna fato estrutural. `"synopsis_marker"` é marcador de
 * texto da sinopse. Medido em 2026-10-16: 3 das 47 adultas do legado se confirmavam só por uma
 * "Sexual Content" `ai_inferred`.
 */
export const TAG_SOURCES_THAT_CONFIRM: ReadonlySet<string | null> = new Set([null, "imported", "curadoria"])

export interface StructuralTagFacts {
  name: string
  tier: string | null
  adultIndicator: boolean
  adultIndicatorStrong: boolean
  subgroup: string | null
  /** `work_tags.source` do vínculo. `undefined` = não foi lida ⇒ não confirma (nunca libera por omissão). */
  source: string | null | undefined
}

export interface CurrentEditionRow {
  source: EditionScoreSource
  score: number | null
  decidedBy: string | null
  /** `evidence.regra` da linha (null quando não houver). */
  rule: string | null
}

/**
 * Versões de prompt da avaliação de IA cuja nota de Conteúdo Adulto pode confirmar a natureza sexual
 * da versão R18 (decisão da Ana, 2026-11-15) — lista de PERMISSÃO. As anteriores subiam a nota só por
 * existir marcador R19, então uma nota alta delas não prova nada. Trocar o `PROMPT_VERSION` da
 * avaliação exige decidir aqui: fora da lista, a avaliação nova deixa de confirmar e a reconciliação
 * RETIRA o piso que ela sustentava (guardado por `tests/unit/editions/inferencia-estrutural.test.ts`).
 */
export const AI_EVALUATION_VERSIONS_THAT_CONFIRM: ReadonlySet<string> = new Set(["v32"])

/** A avaliação de IA concluída MAIS RECENTE da obra, pelo que importa à natureza sexual da R18. */
export interface AiEvaluationAdultFacts {
  /** `ai_evaluations.prompt_version`. */
  promptVersion: string | null
  /** `adult_content` gravado da avaliação (`ai_evaluation_scores.suggested_score`), já com piso/teto de tag. */
  adultContent: number | null
  /**
   * Piso de tag aplicado à nota (`raw_response.adultContentBounds.floor`). `undefined` = a avaliação
   * não registrou o limite, e aí não dá para saber se o número veio da leitura ou de uma tag.
   */
  tagFloor: number | null | undefined
}

/** Por que a avaliação de IA NÃO confirma a natureza sexual da R18 (`aiEvaluationSexualVerdict`). */
export type AiEvaluationMiss =
  /** A obra não tem avaliação concluída (ou ela não foi lida). */
  | "sem_avaliacao"
  /** Prompt fora de `AI_EVALUATION_VERSIONS_THAT_CONFIRM`. */
  | "versao_de_prompt"
  /** A avaliação não gravou nota de Conteúdo Adulto. */
  | "sem_nota"
  /** Nota abaixo da faixa explícita (`EXPLICIT_FLOOR`). */
  | "abaixo_do_limiar"
  /** A avaliação não registrou o limite de tag: não dá para saber se o número veio da leitura. */
  | "sem_registro_do_limite"
  /** Havia piso de tag na faixa explícita: o número pode ter vindo da tag, não da leitura. */
  | "piso_de_tag"

/**
 * A avaliação de IA confirma a natureza sexual da R18? Só com prompt da lista, nota na faixa explícita
 * (≥ `EXPLICIT_FLOOR`) e SEM piso de tag na faixa explícita — senão o 9 pode ter vindo de uma tag que a
 * própria IA inferiu (`ai_inferred`), que a política recusa como prova. Com piso abaixo de 9, nota ≥ 9
 * só existe se o modelo a deu. Numa obra mixed a normal é R15 e não mostra cena explícita, então uma
 * leitura de "cena de sexo explícita" das reviews é da R18.
 *
 * Dono da regra: `aiEvaluationConfirmsSexual` e a explicação da tela (`explainSexualNature`) leem daqui.
 */
export function aiEvaluationSexualVerdict(
  a: AiEvaluationAdultFacts | null | undefined,
): { counts: true } | { counts: false; why: AiEvaluationMiss } {
  if (!a) return { counts: false, why: "sem_avaliacao" }
  if (a.promptVersion == null || !AI_EVALUATION_VERSIONS_THAT_CONFIRM.has(a.promptVersion)) return { counts: false, why: "versao_de_prompt" }
  if (a.adultContent == null) return { counts: false, why: "sem_nota" }
  if (a.adultContent < EXPLICIT_FLOOR) return { counts: false, why: "abaixo_do_limiar" }
  if (a.tagFloor === undefined) return { counts: false, why: "sem_registro_do_limite" }
  if (a.tagFloor != null && a.tagFloor >= EXPLICIT_FLOOR) return { counts: false, why: "piso_de_tag" }
  return { counts: true }
}

export function aiEvaluationConfirmsSexual(a: AiEvaluationAdultFacts | null | undefined): boolean {
  return aiEvaluationSexualVerdict(a).counts
}

export interface SexualSignalInput {
  tags: ReadonlyArray<StructuralTagFacts>
  /** Gêneros do MangaUpdates gravados na evidência de edição (`work_genres` não guarda os adultos). */
  muGenres: ReadonlyArray<string>
  /** `externalContentRating` da avaliação mais recente da obra (é a classificação da FONTE, não da IA). */
  externalRatings: ReadonlyArray<string>
  /**
   * A linha atual da versão adulta — só conta se for de fonte mais forte E já estiver na faixa
   * explícita (≥ `ADULT_EDITION_SEXUAL_FLOOR`). Abaixo dela, a própria nota não confirma a natureza
   * sexual: não pode criar o piso que ela mesma violaria (a curadoria usa a mesma régua, sem ela).
   */
  adultEditionRow: CurrentEditionRow | null | undefined
  /** A avaliação de IA mais recente da obra (`aiEvaluationConfirmsSexual`). */
  aiEvaluation?: AiEvaluationAdultFacts | null
}

/** Por que uma tag NÃO confirma a natureza sexual (`tagSexualVerdict`). */
export type TagSexualMiss =
  /** A procedência do vínculo não está em `TAG_SOURCES_THAT_CONFIRM` (ex.: inferida pela IA). */
  | "procedencia"
  /** Rótulo de idade (`rating-labels`: Adult, Mature, R19…): pode ser por violência. */
  | "rotulo_de_idade"
  /** Descritor sem nível de nota nem flag forte (ex.: Whipping, Nudity). */
  | "sem_nivel_sexual"

/** Uma tag confirma a natureza sexual da versão adulta? Dono da regra das tags. */
export function tagSexualVerdict(t: StructuralTagFacts): { counts: true; signal: string } | { counts: false; why: TagSexualMiss } {
  if (t.source === undefined || !TAG_SOURCES_THAT_CONFIRM.has(t.source)) return { counts: false, why: "procedencia" }
  if (t.tier === "explicit") return { counts: true, signal: `tag de ato explícito: ${t.name}` }
  if (t.subgroup && SEXUAL_TAG_SUBGROUPS.includes(t.subgroup) && ((t.tier != null && TIERS_COM_PISO.includes(t.tier)) || t.adultIndicatorStrong))
    return { counts: true, signal: `tag sexual: ${t.name}` }
  if (SEXUAL_RATING_LABEL_TAGS.includes(t.name)) return { counts: true, signal: `tag sexual: ${t.name}` }
  return { counts: false, why: t.subgroup === "rating-labels" ? "rotulo_de_idade" : "sem_nivel_sexual" }
}

/**
 * Cada prova da natureza sexual da versão adulta, checada contra os fatos da obra — o que a obra tem
 * e se conta. É a MESMA conta de `sexualNatureSignals` (que deriva daqui), exposta para a tela que
 * explica por que a inferência não preencheu uma versão (`lib/calculations/expected-diagnosis.ts`).
 */
export interface SexualNatureExplanation {
  /** Os sinais que confirmam — exatamente o que `sexualNatureSignals` devolve. */
  signals: string[]
  /** As tags adultas da obra, cada uma com o veredito. */
  tags: Array<{ name: string; source: string | null | undefined; verdict: ReturnType<typeof tagSexualVerdict> }>
  /** Os gêneros de `EXPLICIT_GENRES` que a obra tem no MangaUpdates (vazio = nenhum). */
  muExplicitGenres: string[]
  /** As classificações da fonte, cada uma dizendo se confirma. */
  externalRatings: Array<{ rating: string; counts: boolean }>
  /** A avaliação de IA mais recente e o veredito dela. */
  aiEvaluation: { facts: AiEvaluationAdultFacts | null; verdict: ReturnType<typeof aiEvaluationSexualVerdict> }
  /**
   * A nota atual da versão adulta, quando é de fonte mais forte (só ela pode confirmar). `counts` =
   * já está na faixa explícita. Null quando não há linha forte.
   */
  adultEditionRow: { score: number; source: EditionScoreSource; counts: boolean } | null
}

export function explainSexualNature(input: SexualSignalInput): SexualNatureExplanation {
  const signals: string[] = []
  const generos = input.muGenres.map((g) => g.trim().toLowerCase())
  const muExplicitGenres = EXPLICIT_GENRES.filter((g) => generos.includes(g))
  for (const g of muExplicitGenres) signals.push(`gênero do MangaUpdates: ${g}`)
  const tags = input.tags.map((t) => {
    const verdict = tagSexualVerdict(t)
    if (verdict.counts) signals.push(verdict.signal)
    return { name: t.name, source: t.source, verdict }
  })
  const externalRatings = input.externalRatings.map((r) => {
    const rating = r.trim().toLowerCase()
    const counts = SEXUAL_EXTERNAL_RATINGS.includes(rating)
    if (counts) signals.push(`classificação externa: ${rating}`)
    return { rating, counts }
  })
  const ia = input.aiEvaluation ?? null
  const iaVerdict = aiEvaluationSexualVerdict(ia)
  if (ia && iaVerdict.counts) signals.push(`avaliação de IA (${ia.promptVersion}): ${ia.adultContent!.toFixed(1)}`)
  const adulta = input.adultEditionRow
  let adultEditionRow: SexualNatureExplanation["adultEditionRow"] = null
  if (adulta && STRONGER_EDITION_SOURCES.has(adulta.source) && adulta.score != null) {
    const counts = adulta.score >= ADULT_EDITION_SEXUAL_FLOOR
    if (counts) signals.push(`versão adulta já avaliada: ${adulta.score.toFixed(1)} (${adulta.source})`)
    adultEditionRow = { score: adulta.score, source: adulta.source, counts }
  }
  return {
    signals: [...new Set(signals)],
    tags,
    muExplicitGenres,
    externalRatings,
    aiEvaluation: { facts: ia, verdict: iaVerdict },
    adultEditionRow,
  }
}

/**
 * Os sinais que CONFIRMAM a natureza sexual da versão adulta. Vazio ⇒ não confirmada. Confirmam a
 * NATUREZA, não a intensidade: o 9 vem da classificação (ver `ADULT_EDITION_SEXUAL_FLOOR`).
 *
 * Não confirmam sozinhos (de propósito): tag ou gênero de IDADE (Adult, Mature, R19), "Uncensored" no
 * MangaUpdates (a censura pode ser de gore), aviso do digest e texto de review (prosa), tag que a IA
 * inferiu dessa prosa (`TAG_SOURCES_THAT_CONFIRM`). Uma tag de IA não impede a inferência: só não
 * conta — se houver outro sinal, ele basta.
 * A nota da AVALIAÇÃO de IA conta desde 2026-11-15, só nas condições de `aiEvaluationConfirmsSexual`.
 */
export function sexualNatureSignals(input: SexualSignalInput): string[] {
  return explainSexualNature(input).signals
}

/**
 * A natureza sexual da versão adulta por sinais que NÃO dependem da nota da própria versão — a régua
 * de quem está REVENDO essa nota (curadoria): a nota em revisão não pode travar a si mesma.
 */
export function independentSexualSignals(f: Pick<StructuralFacts, "tags" | "muGenres" | "externalRatings" | "aiEvaluation">): string[] {
  return sexualNatureSignals({
    tags: f.tags,
    muGenres: f.muGenres,
    externalRatings: f.externalRatings,
    aiEvaluation: f.aiEvaluation,
    adultEditionRow: null,
  })
}

// ── Rótulo etário da versão padrão ──────────────────────────────────────────────────────────

export type StandardEditionLabel = "R15" | "abaixo de R15" | "R17" | "desconhecido"

/**
 * O rótulo etário da versão PADRÃO, lido das linhas do MangaUpdates (R12–R17). Só R15/R16 sustentam a
 * base: abaixo de R15 a versão é mais limpa (a base exageraria) e R17 pode mostrar parcialmente (a
 * base subestimaria). Havendo mais de um rótulo, vence o que EXCLUI — dúvida não vira base.
 */
export function standardEditionLabel(lines: ReadonlyArray<string>): StandardEditionLabel {
  const idades = new Set<number>()
  for (const l of lines) for (const m of l.matchAll(/\bR(1[2-7])\b/gi)) idades.add(Number(m[1]))
  if ([...idades].some((i) => i >= 17)) return "R17"
  if ([...idades].some((i) => i <= 14)) return "abaixo de R15"
  if (idades.has(15) || idades.has(16)) return "R15"
  return "desconhecido"
}

// ── O plano ─────────────────────────────────────────────────────────────────────────────────

export interface StructuralFacts {
  isMixed: boolean
  standardLines: ReadonlyArray<string>
  tags: ReadonlyArray<StructuralTagFacts>
  muGenres: ReadonlyArray<string>
  externalRatings: ReadonlyArray<string>
  /** A avaliação de IA concluída mais recente (ausente = sem avaliação, ou não lida). */
  aiEvaluation?: AiEvaluationAdultFacts | null
  current: Partial<Record<MixedEdition, CurrentEditionRow>>
}

export interface StructuralTarget {
  score: number
  rule: StructuralRule
}

export type EditionDecision =
  /** Grava a inferência — cria (sem linha) ou atualiza a linha de `over`. */
  | { kind: "infer"; target: StructuralTarget; over: CurrentEditionRow | null }
  /** A inferência própria já está certa: nada a gravar. */
  | { kind: "keep"; current: CurrentEditionRow }
  /** Inferência própria que deixou de valer: retirar (e devolver o que havia antes dela). */
  | { kind: "retract"; current: CurrentEditionRow; reason: string }
  /** Nota mais forte, ou "não avaliado" da curadoria: nunca tocada. */
  | { kind: "preserve"; current: CurrentEditionRow; reason: string }
  /**
   * Fica como está e vai para a curadoria: base legada (ou de regra alheia) que a política não sustenta,
   * ou nota mais forte FORA da fronteira editorial — nunca sobrescrita, mas também não aceita calada.
   */
  | { kind: "conflict"; current: CurrentEditionRow; reason: string }
  /** Segue sem nota. */
  | { kind: "none"; reason: string }

/**
 * Por que a política não tem ALVO para uma versão (sem alvo ⇒ a inferência não preenche). Estruturado
 * para a tela explicar sem casar texto; o `reason` das decisões continua sendo o texto de log.
 */
export type StructuralGap =
  | { kind: "nao_mixed" }
  /** Só a versão padrão: o rótulo do MangaUpdates não é R15/R16. */
  | { kind: "rotulo_padrao"; label: StandardEditionLabel }
  | { kind: "natureza_sexual" }

export interface StructuralPlan {
  sexualSignals: string[]
  standardLabel: StandardEditionLabel
  decisions: Record<MixedEdition, EditionDecision>
  /** A lacuna da política em cada versão (null = há alvo). */
  gaps: Record<MixedEdition, StructuralGap | null>
}

const EDITIONS: MixedEdition[] = ["normal", "r18"]

export function planStructuralInference(f: StructuralFacts): StructuralPlan {
  const sexualSignals = sexualNatureSignals({
    tags: f.tags,
    muGenres: f.muGenres,
    externalRatings: f.externalRatings,
    aiEvaluation: f.aiEvaluation,
    adultEditionRow: f.current.r18,
  })
  const sexual = sexualSignals.length > 0
  const standardLabel = standardEditionLabel(f.standardLines)

  const gaps: Record<MixedEdition, StructuralGap | null> = {
    normal: !f.isMixed
      ? { kind: "nao_mixed" }
      : standardLabel !== "R15"
        ? { kind: "rotulo_padrao", label: standardLabel }
        : !sexual
          ? { kind: "natureza_sexual" }
          : null,
    r18: !f.isMixed ? { kind: "nao_mixed" } : !sexual ? { kind: "natureza_sexual" } : null,
  }
  const alvo: Record<MixedEdition, { target: StructuralTarget | null; why: string }> = {
    normal: gaps.normal
      ? { target: null, why: gapReason(gaps.normal) }
      : { target: { score: STANDARD_EDITION_BASE, rule: STRUCTURAL_RULES.standardBase }, why: "" },
    r18: gaps.r18
      ? { target: null, why: gapReason(gaps.r18) }
      : { target: { score: ADULT_EDITION_SEXUAL_FLOOR, rule: STRUCTURAL_RULES.adultFloor }, why: "" },
  }

  const decisions = {} as Record<MixedEdition, EditionDecision>
  for (const ed of EDITIONS) {
    const cur = f.current[ed] ?? null
    const fora = f.isMixed && cur?.score != null ? editionBoundsViolation(ed, cur.score, sexual) : null
    decisions[ed] = decide(cur, alvo[ed].target, alvo[ed].why, fora)
  }
  return { sexualSignals, standardLabel, decisions, gaps }
}

/** O texto de log de cada lacuna (o mesmo que o `reason` das decisões sempre teve). */
function gapReason(g: StructuralGap): string {
  switch (g.kind) {
    case "nao_mixed":
      return "obra não é mixed"
    case "rotulo_padrao":
      return `versão padrão ${g.label}`
    case "natureza_sexual":
      return "natureza sexual da versão adulta não confirmada"
  }
}

const FORA_DA_FRONTEIRA: Record<EditionBoundsViolation, string> = {
  padrao_na_faixa_explicita: "versão padrão na faixa explícita",
  adulta_abaixo_do_explicito: "versão adulta sexual abaixo da faixa explícita",
}

function decide(cur: CurrentEditionRow | null, target: StructuralTarget | null, why: string, fora: EditionBoundsViolation | null): EditionDecision {
  if (cur && STRONGER_EDITION_SOURCES.has(cur.source)) {
    // Nunca sobrescrita — a curadoria decide se o erro é da nota ou da classificação da versão.
    if (fora) return { kind: "conflict", current: cur, reason: `nota mais forte (${cur.source}) fora da fronteira: ${FORA_DA_FRONTEIRA[fora]}` }
    return { kind: "preserve", current: cur, reason: `nota mais forte (${cur.source})` }
  }
  if (cur && cur.source === "not_rated" && cur.decidedBy === "curator")
    return { kind: "preserve", current: cur, reason: "a curadoria registrou 'não avaliado'" }

  if (cur && cur.source === "inferred_base") {
    const propria = cur.rule != null && (OWNED_STRUCTURAL_RULES as readonly string[]).includes(cur.rule)
    const predecessora = cur.rule === LEGACY_STANDARD_BASE_RULE
    if (target) {
      if (propria && cur.rule === target.rule && cur.score === target.score) return { kind: "keep", current: cur }
      if (propria || (predecessora && target.rule === STRUCTURAL_RULES.standardBase)) return { kind: "infer", target, over: cur }
      return { kind: "conflict", current: cur, reason: `inferência de outra regra (${cur.rule ?? "sem regra"})` }
    }
    if (propria) return { kind: "retract", current: cur, reason: why }
    return { kind: "conflict", current: cur, reason: `base legada sem respaldo na política: ${why}` }
  }

  // Sem linha, ou "não avaliado" automático (auditoria): a inferência pode preencher.
  if (target) return { kind: "infer", target, over: cur }
  return { kind: "none", reason: why }
}

/** A decisão escreve no banco? */
export function decisionWrites(d: EditionDecision): boolean {
  return d.kind === "infer" || d.kind === "retract"
}
