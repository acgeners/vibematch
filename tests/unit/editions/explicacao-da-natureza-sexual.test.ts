import { describe, it, expect } from "vitest"
import {
  aiEvaluationConfirmsSexual,
  aiEvaluationSexualVerdict,
  explainSexualNature,
  planStructuralInference,
  sexualNatureSignals,
  tagSexualVerdict,
} from "@/lib/editions/structural-inference"
import type { SexualSignalInput, StructuralFacts, StructuralTagFacts } from "@/lib/editions/structural-inference"

/**
 * A explicação das provas da natureza sexual da R18 — o que o painel "o que impede a Nota Prevista"
 * mostra. Ela é a MESMA conta dos sinais (`sexualNatureSignals` deriva de `explainSexualNature`); o que
 * este arquivo trava é o MOTIVO de cada prova que não conta, que só a tela lê.
 */

const tag = (over: Partial<StructuralTagFacts>): StructuralTagFacts => ({
  name: "X",
  tier: null,
  adultIndicator: true,
  adultIndicatorStrong: false,
  subgroup: null,
  source: null,
  ...over,
})

describe("tagSexualVerdict: por que cada tag conta ou não", () => {
  it("tag inferida pela IA não conta, nem sendo de ato explícito", () => {
    expect(tagSexualVerdict(tag({ name: "Sexual Content", tier: "label", subgroup: "rating-labels", source: "ai_inferred" }))).toEqual({ counts: false, why: "procedencia" })
    expect(tagSexualVerdict(tag({ name: "Smut", tier: "explicit", subgroup: "explicit", source: "ai_inferred" }))).toEqual({ counts: false, why: "procedencia" })
  })
  it("procedência não lida (undefined) nunca libera", () => {
    expect(tagSexualVerdict(tag({ tier: "explicit", source: undefined }))).toEqual({ counts: false, why: "procedencia" })
  })
  it("rótulo de idade (R19, Adult) não conta", () => {
    expect(tagSexualVerdict(tag({ name: "R19", tier: "label", adultIndicatorStrong: true, subgroup: "rating-labels" }))).toEqual({ counts: false, why: "rotulo_de_idade" })
  })
  it("descritor sem nível no subgrupo sexual (Whipping) não conta", () => {
    expect(tagSexualVerdict(tag({ name: "Whipping", subgroup: "sexual-acts" }))).toEqual({ counts: false, why: "sem_nivel_sexual" })
  })
  it("ato explícito, tag sexual com nível e as tags de rótulo sexual contam", () => {
    expect(tagSexualVerdict(tag({ name: "Anal Sex", tier: "explicit", subgroup: "explicit" }))).toEqual({ counts: true, signal: "tag de ato explícito: Anal Sex" })
    expect(tagSexualVerdict(tag({ name: "Doggy Style", tier: "label", subgroup: "sexual-acts" }))).toEqual({ counts: true, signal: "tag sexual: Doggy Style" })
    expect(tagSexualVerdict(tag({ name: "Erotica", tier: "label", subgroup: "rating-labels", source: "curadoria" }))).toEqual({ counts: true, signal: "tag sexual: Erotica" })
  })
})

describe("aiEvaluationSexualVerdict: por que a avaliação de IA confirma ou não", () => {
  const casos: Array<[Parameters<typeof aiEvaluationSexualVerdict>[0], ReturnType<typeof aiEvaluationSexualVerdict>]> = [
    [null, { counts: false, why: "sem_avaliacao" }],
    [{ promptVersion: "v17", adultContent: 9.5, tagFloor: null }, { counts: false, why: "versao_de_prompt" }],
    [{ promptVersion: "v32", adultContent: null, tagFloor: null }, { counts: false, why: "sem_nota" }],
    [{ promptVersion: "v32", adultContent: 8, tagFloor: 7 }, { counts: false, why: "abaixo_do_limiar" }],
    [{ promptVersion: "v32", adultContent: 9, tagFloor: undefined }, { counts: false, why: "sem_registro_do_limite" }],
    [{ promptVersion: "v32", adultContent: 9, tagFloor: 9 }, { counts: false, why: "piso_de_tag" }],
    [{ promptVersion: "v32", adultContent: 9, tagFloor: 7 }, { counts: true }],
    [{ promptVersion: "v32", adultContent: 9.5, tagFloor: null }, { counts: true }],
  ]
  for (const [a, esperado] of casos) {
    it(`${JSON.stringify(a)} → ${JSON.stringify(esperado)}`, () => {
      expect(aiEvaluationSexualVerdict(a)).toEqual(esperado)
      expect(aiEvaluationConfirmsSexual(a)).toBe(esperado.counts)
    })
  }
})

describe("explainSexualNature", () => {
  const base: SexualSignalInput = {
    tags: [tag({ name: "R19", tier: "label", subgroup: "rating-labels" })],
    muGenres: ["Fantasy", "Smut"],
    externalRatings: ["suggestive"],
    aiEvaluation: { promptVersion: "v32", adultContent: 8, tagFloor: 7 },
    adultEditionRow: { source: "curator_confirmed", score: 7, decidedBy: "curator", rule: null },
  }
  it("os sinais são exatamente os de sexualNatureSignals", () => {
    expect(explainSexualNature(base).signals).toEqual(sexualNatureSignals(base))
    expect(explainSexualNature(base).signals).toEqual(["gênero do MangaUpdates: smut"])
  })
  it("a nota forte da R18 abaixo de 9 aparece como prova que não conta; acima, conta", () => {
    expect(explainSexualNature(base).adultEditionRow).toEqual({ score: 7, source: "curator_confirmed", counts: false })
    const nove = explainSexualNature({ ...base, adultEditionRow: { source: "curator_confirmed", score: 9, decidedBy: "curator", rule: null } })
    expect(nove.adultEditionRow?.counts).toBe(true)
    expect(nove.signals).toContain("versão adulta já avaliada: 9.0 (curator_confirmed)")
  })
  it("linha inferida ou não avaliada não é prova (não aparece)", () => {
    expect(explainSexualNature({ ...base, adultEditionRow: { source: "inferred_base", score: 9, decidedBy: null, rule: "piso_adulta_sexual" } }).adultEditionRow).toBeNull()
    expect(explainSexualNature({ ...base, adultEditionRow: { source: "not_rated", score: null, decidedBy: "audit", rule: null } }).adultEditionRow).toBeNull()
  })
  it("classificação da fonte: cada uma diz se conta", () => {
    expect(explainSexualNature({ ...base, externalRatings: ["suggestive", "erotica"] }).externalRatings).toEqual([
      { rating: "suggestive", counts: false },
      { rating: "erotica", counts: true },
    ])
  })
})

describe("planStructuralInference: a lacuna de cada versão, estruturada", () => {
  const facts = (over: Partial<StructuralFacts>): StructuralFacts => ({
    isMixed: true,
    standardLines: ["Original Webtoon: R15: KakaoPage"],
    tags: [],
    muGenres: [],
    externalRatings: [],
    aiEvaluation: null,
    current: {},
    ...over,
  })
  it("sem prova sexual: as duas versões param na natureza sexual", () => {
    expect(planStructuralInference(facts({})).gaps).toEqual({ normal: { kind: "natureza_sexual" }, r18: { kind: "natureza_sexual" } })
  })
  it("versão padrão R17: a normal para no rótulo, mesmo com prova sexual", () => {
    const p = planStructuralInference(facts({ standardLines: ["Original Webtoon: R17: X"], muGenres: ["Smut"] }))
    expect(p.gaps).toEqual({ normal: { kind: "rotulo_padrao", label: "R17" }, r18: null })
    // o texto de log das decisões continua o mesmo
    expect(p.decisions.normal).toMatchObject({ kind: "none", reason: "versão padrão R17" })
  })
  it("obra não mixed", () => {
    expect(planStructuralInference(facts({ isMixed: false })).gaps).toEqual({ normal: { kind: "nao_mixed" }, r18: { kind: "nao_mixed" } })
  })
  it("com prova: sem lacuna", () => {
    expect(planStructuralInference(facts({ muGenres: ["Hentai"] })).gaps).toEqual({ normal: null, r18: null })
  })
})
