import { describe, it, expect } from "vitest"
import { buildWork } from "@/server/actions/calculations"
import type { RawWork, RecalcEditionContext } from "@/server/actions/calculations"
import { SCORING_CRITERION_SLUGS, missingScoringAttributes } from "@/lib/calculations/scoring-features"
import {
  describeExpectedDiagnosis,
  diagnoseExpected,
  hasBlockedTarget,
  needsStructuralFacts,
  predictionAttributeMap,
} from "@/lib/calculations/expected-diagnosis"
import type { ExpectedDiagnosisInput } from "@/lib/calculations/expected-diagnosis"
import { adultContentFor, groupEditionRows } from "@/lib/editions/mixed-edition"
import type { EditionScoreRow, MixedEdition } from "@/lib/editions/mixed-edition"
import type { StructuralFacts } from "@/lib/editions/structural-inference"

/**
 * O painel "o que impede a Nota Prevista" (página da obra, só curadoria). O que este arquivo trava:
 *   · o diagnóstico vê os MESMOS atributos que o recálculo vê — `predictionAttributeMap` contra o
 *     `buildWork` de verdade, em obra normal, mixed, com o `fantasy` da transição e com nota nula;
 *   · os casos medidos na nuvem em 23/12/2026 (Father, I Don't Want This Marriage antes e depois da
 *     nota da R18; Lucia; obra sem avaliação de IA) saem com o motivo e o caminho certos.
 */

const todas = (over: Record<string, number | null> = {}) =>
  SCORING_CRITERION_SLUGS.map((slug) => ({ criterion_slug: slug, score: slug in over ? over[slug] : 5, source: "ai_accepted" }))

const row = (edition: MixedEdition, score: number | null, source: EditionScoreRow["source"]): EditionScoreRow => ({
  work_id: "w1",
  edition,
  criterion_slug: "adult_content",
  score,
  source,
  status: source === "not_rated" ? "not_rated" : source === "inferred_base" ? "provisional" : "rated",
  confidence: null,
})

function raw(category_scores: RawWork["category_scores"], edition_state: string | null = null): RawWork {
  return {
    id: "w1",
    publication_status_id: null,
    total_chapters: 100,
    synopsis_quality: null,
    observation_adjustment: 0,
    user_score: null,
    is_archived: false,
    year: 2021,
    year_end: null,
    original_title: null,
    post_story_score: null,
    post_fl_score: null,
    post_ml_score: null,
    post_character_development_score: null,
    post_pacing_score: null,
    post_art_visual_score: null,
    post_impact_immersion_score: null,
    post_originality_score: null,
    category_scores,
    platform_ratings: [],
    work_tags: [],
    edition_state,
  }
}

describe("o diagnóstico vê os mesmos atributos que o recálculo (buildWork)", () => {
  const casos: Array<{ nome: string; cats: RawWork["category_scores"]; mixed: boolean; linhas: EditionScoreRow[] }> = [
    { nome: "obra normal completa", cats: todas(), mixed: false, linhas: [] },
    { nome: "obra normal sem romance", cats: todas().filter((c) => c.criterion_slug !== "romance"), mixed: false, linhas: [] },
    { nome: "sem nenhuma nota", cats: [], mixed: false, linhas: [] },
    {
      nome: "fantasy só pelo legado fantasy_nobility",
      cats: [...todas().filter((c) => c.criterion_slug !== "fantasy"), { criterion_slug: "fantasy_nobility", score: 8, source: "ai_accepted" }],
      mixed: false,
      linhas: [],
    },
    { nome: "nota nula numa linha (o Number() do buildWork)", cats: todas({ humor: null }), mixed: false, linhas: [] },
    { nome: "mixed sem linha de versão", cats: todas(), mixed: true, linhas: [] },
    { nome: "mixed: normal não avaliada, R18 da curadoria", cats: todas(), mixed: true, linhas: [row("normal", null, "not_rated"), row("r18", 7, "curator_confirmed")] },
    { nome: "mixed: as duas não avaliadas", cats: todas(), mixed: true, linhas: [row("normal", null, "not_rated"), row("r18", null, "not_rated")] },
    { nome: "mixed: normal inferida, R18 sem linha", cats: todas(), mixed: true, linhas: [row("normal", 6, "inferred_base")] },
  ]

  for (const c of casos) {
    it(c.nome, () => {
      const ctx: RecalcEditionContext = { hideAdult: false, rowsByWork: groupEditionRows(c.linhas) }
      const w = buildWork(raw(c.cats, c.mixed ? "mixed" : null), {}, ctx)
      const edicoes: Array<MixedEdition | null> = c.mixed ? ["normal", "r18"] : [null]
      for (const ed of edicoes) {
        const doRecalculo = ed ? w.editionMaps![ed].raw : w.predictionCategoryScores
        const resolucao = adultContentFor({ isMixed: c.mixed, legacyScore: null, editionRows: c.linhas }, ed)
        const doDiagnostico = predictionAttributeMap(c.cats, resolucao)
        expect(missingScoringAttributes(doDiagnostico)).toEqual(missingScoringAttributes(doRecalculo))
        for (const slug of SCORING_CRITERION_SLUGS) expect(doDiagnostico[slug]).toBe(doRecalculo[slug])
      }
    })
  }
})

// ── Os casos medidos na nuvem ─────────────────────────────────────────────────────────────────

const fatherFacts = (r18: StructuralFacts["current"]["r18"]): StructuralFacts => ({
  isMixed: true,
  standardLines: ["Original Webtoon: R15: KakaoPage , Daum"],
  tags: [{ name: "R19", tier: "label", adultIndicator: true, adultIndicatorStrong: true, subgroup: "rating-labels", source: null }],
  muGenres: [],
  externalRatings: [],
  aiEvaluation: { promptVersion: "v32", adultContent: 8, tagFloor: 7 },
  current: { normal: { source: "not_rated", score: null, decidedBy: "audit", rule: null }, r18 },
})

const comContrato = (porEdicao: Record<MixedEdition, number | null>) => ({
  scoring_contract: "s9-fantasy-b-edicao-v2",
  expected_score: porEdicao.r18,
  expected_by_edition: {
    normal: { expected_score: porEdicao.normal, expected_is_stub: false, chance_score: null, chance_is_stub: false, expected_baseline: null, expected_quality_adj: null },
    r18: { expected_score: porEdicao.r18, expected_is_stub: false, chance_score: null, chance_is_stub: false, expected_baseline: null, expected_quality_adj: null },
  },
})

describe("Father, I Don't Want This Marriage (nuvem, 23/12/2026)", () => {
  it("depois da nota da R18 (7,0): a normal segue bloqueada, e o painel diz que 7 não comprova", () => {
    const input: ExpectedDiagnosisInput = {
      isArchived: false,
      isMixed: true,
      scoresRow: comContrato({ normal: null, r18: 7.92 }),
      categoryRows: todas({ adult_content: 8 }),
      editionRows: [row("normal", null, "not_rated"), row("r18", 7, "curator_confirmed")],
      editionMarks: { normal: { decidedBy: "audit", updatedAt: "2026-10-11T19:35:13Z" } },
      structuralFacts: fatherFacts({ source: "curator_confirmed", score: 7, decidedBy: "curator", rule: null }),
    }
    const d = diagnoseExpected(input)
    const [normal, r18] = d.targets
    expect(r18.blockers).toEqual([])
    expect(r18.score).toBe(7.92)
    expect(normal.blockers).toHaveLength(1)
    expect(normal.blockers[0]).toMatchObject({ kind: "conteudo_adulto_da_versao", inference: { kind: "lacuna", gap: { kind: "natureza_sexual" } } })

    const v = describeExpectedDiagnosis(d)!
    expect(v.headline).toBe("Nota Prevista da versão normal bloqueada")
    expect(v.summary).toBe("falta o Conteúdo Adulto desta versão")
    expect(v.targets[1]).toMatchObject({ label: "Versão R18", ok: true, scoreText: "7,92" })
    expect(v.targets[0].lines).toContain("Marcado “não avaliado” pela auditoria (11/10/2026).")
    expect(v.proofs!.intro).toMatch(/^A versão normal \(R15\) ganha 6,0 sozinha/)
    expect(v.proofs!.items).toEqual([
      { source: "Nota da curadoria na R18: 7,0", text: "comprova a partir de 9" },
      { source: "Avaliação de IA (v32): 8,0", text: "comprova a partir de 9" },
      { source: "Tag “R19”", text: "rótulo de idade, não comprova" },
      { source: "MangaUpdates", text: "nenhum gênero Smut ou Hentai" },
      { source: "Classificação da fonte (MangaDex/ComicK)", text: "nenhuma" },
    ])
    expect(v.steps.some((s) => /ou a nota da R18 em 9 ou mais/.test(s))).toBe(true)
    expect(v.steps).toContain("Se você leu a obra: dê o Conteúdo Adulto da versão normal em ⋯ › Versões da obra…")
    expect(v.steps.at(-1)).toBe("Depois: Recalcular notas.")
  })

  it("antes: as duas versões bloqueadas, pelo mesmo motivo", () => {
    const d = diagnoseExpected({
      isArchived: false,
      isMixed: true,
      scoresRow: comContrato({ normal: null, r18: null }),
      categoryRows: todas({ adult_content: 8 }),
      editionRows: [row("normal", null, "not_rated"), row("r18", null, "not_rated")],
      structuralFacts: fatherFacts({ source: "not_rated", score: null, decidedBy: "audit", rule: null }),
    })
    const v = describeExpectedDiagnosis(d)!
    expect(v.headline).toBe("Nota Prevista bloqueada nas duas versões")
    expect(v.summary).toBe("falta o Conteúdo Adulto de cada versão")
    expect(v.proofs!.intro).toMatch(/^O preenchimento automático \(6,0 na normal, 9,0 na R18\)/)
    // A R18 não tem nota forte: o item da "nota da R18" não aparece, nem o caminho "R18 em 9".
    expect(v.proofs!.items.some((i) => i.source.startsWith("Nota da"))).toBe(false)
    expect(v.steps.some((s) => /R18 em 9/.test(s))).toBe(false)
    expect(v.steps).toContain("Se você leu a obra: dê o Conteúdo Adulto das duas versões em ⋯ › Versões da obra…")
  })
})

describe("os outros motivos", () => {
  it("Lucia: a tag Sexual Content inferida pela IA não comprova (e o painel diz isso)", () => {
    const d = diagnoseExpected({
      isArchived: false,
      isMixed: true,
      scoresRow: comContrato({ normal: 7.91, r18: null }),
      categoryRows: todas(),
      editionRows: [row("normal", 6, "reused_existing"), row("r18", null, "not_rated")],
      structuralFacts: {
        isMixed: true,
        standardLines: ["Original Webtoon: R15: KakaoPage"],
        tags: [
          { name: "Sexual Content", tier: "label", adultIndicator: true, adultIndicatorStrong: false, subgroup: "rating-labels", source: "ai_inferred" },
          { name: "Adult", tier: "label", adultIndicator: true, adultIndicatorStrong: false, subgroup: "rating-labels", source: null },
          { name: "R19", tier: "label", adultIndicator: true, adultIndicatorStrong: true, subgroup: "rating-labels", source: null },
        ],
        muGenres: ["Mature"],
        externalRatings: ["suggestive"],
        aiEvaluation: null,
        current: { normal: { source: "reused_existing", score: 6, decidedBy: "audit", rule: null }, r18: { source: "not_rated", score: null, decidedBy: "audit", rule: null } },
      },
    })
    const v = describeExpectedDiagnosis(d)!
    expect(v.headline).toBe("Nota Prevista da versão R18 bloqueada")
    expect(v.targets[0]).toMatchObject({ ok: true, scoreText: "7,91" })
    expect(v.proofs!.items).toContainEqual({ source: "Tag “Sexual Content”", text: "inferida pela IA, não comprova" })
    expect(v.proofs!.items).toContainEqual({ source: "Tags “Adult” e “R19”", text: "rótulo de idade, não comprova" })
    expect(v.proofs!.items).toContainEqual({ source: "Classificação da fonte: suggestive", text: "comprovam só erotica ou pornographic" })
    // Lucia TEM avaliações (v31): o que falta é uma na versão que pode comprovar — o painel não pode
    // dizer "sem avaliação" (erro visto na tela em 23/12/2026).
    expect(v.proofs!.items).toContainEqual({ source: "Avaliação de IA", text: "nenhuma avaliação na versão de prompt que pode comprovar (v32)" })
  })

  it("obra sem avaliação de IA: faltam os 9, e o caminho é avaliar", () => {
    const d = diagnoseExpected({ isArchived: false, isMixed: false, scoresRow: { expected_score: null }, categoryRows: [], editionRows: [] })
    expect(needsStructuralFacts(d)).toBe(false)
    const v = describeExpectedDiagnosis(d)!
    expect(v.headline).toBe("Nota Prevista bloqueada")
    expect(v.summary).toBe("faltam os 9 atributos do cálculo")
    expect(v.steps).toEqual(["Avaliar com IA (aba Análise da IA).", "Depois: Recalcular notas."])
    expect(v.proofs).toBeNull()
  })

  it("atributos completos e nota vazia: nada bloqueia, falta recalcular", () => {
    const v = describeExpectedDiagnosis(diagnoseExpected({ isArchived: false, isMixed: false, scoresRow: { expected_score: null }, categoryRows: todas(), editionRows: [] }))!
    expect(v.headline).toBe("Nota Prevista ainda não calculada")
    expect(v.steps).toEqual(["Recalcular notas."])
  })

  it("sem linha de notas: nenhum recálculo gravou ainda", () => {
    const d = diagnoseExpected({ isArchived: false, isMixed: false, scoresRow: null, categoryRows: todas(), editionRows: [] })
    expect(d.targets[0].blockers).toEqual([{ kind: "sem_recalculo" }])
  })

  it("mixed com linha de contrato que não conhece versão: cálculo anterior às versões", () => {
    const d = diagnoseExpected({
      isArchived: false,
      isMixed: true,
      scoresRow: { scoring_contract: "s9-fantasy-b", expected_score: 7.5 },
      categoryRows: todas(),
      editionRows: [row("normal", 6, "inferred_base"), row("r18", 9, "inferred_base")],
    })
    expect(d.targets.map((t) => t.blockers[0]?.kind)).toEqual(["calculo_anterior_as_versoes", "calculo_anterior_as_versoes"])
  })

  it("obra arquivada: o recálculo não a calcula", () => {
    const v = describeExpectedDiagnosis(diagnoseExpected({ isArchived: true, isMixed: false, scoresRow: null, categoryRows: todas(), editionRows: [] }))!
    expect(v.summary).toMatch(/obra arquivada/)
    expect(v.steps).toEqual(["Desarquive a obra: o recálculo não calcula obras arquivadas."])
  })

  it("a política vai preencher no próximo recálculo: o painel diz o valor", () => {
    const facts = fatherFacts({ source: "not_rated", score: null, decidedBy: "audit", rule: null })
    const d = diagnoseExpected({
      isArchived: false,
      isMixed: true,
      scoresRow: comContrato({ normal: null, r18: null }),
      categoryRows: todas(),
      editionRows: [row("normal", null, "not_rated"), row("r18", null, "not_rated")],
      structuralFacts: { ...facts, tags: [{ name: "Smut", tier: "explicit", adultIndicator: true, adultIndicatorStrong: true, subgroup: "explicit", source: null }] },
    })
    const v = describeExpectedDiagnosis(d)!
    expect(v.targets[0].lines).toContain("O preenchimento automático dá 6,0 a esta versão no próximo recálculo.")
    expect(v.targets[1].lines).toContain("O preenchimento automático dá 9,0 a esta versão no próximo recálculo.")
    expect(v.proofs).toBeNull()
    expect(v.steps).toEqual(["Depois: Recalcular notas."])
  })

  it("'não avaliado' da curadoria: a inferência não sobrescreve, e o painel diz isso", () => {
    const facts = fatherFacts({ source: "not_rated", score: null, decidedBy: "curator", rule: null })
    const d = diagnoseExpected({
      isArchived: false,
      isMixed: true,
      scoresRow: comContrato({ normal: 6.5, r18: null }),
      categoryRows: todas(),
      editionRows: [row("normal", 6, "inferred_base"), row("r18", null, "not_rated")],
      editionMarks: { r18: { decidedBy: "curator", updatedAt: null } },
      structuralFacts: { ...facts, current: { normal: { source: "inferred_base", score: 6, decidedBy: null, rule: "base_padrao_r15" }, r18: facts.current.r18 } },
    })
    const v = describeExpectedDiagnosis(d)!
    expect(v.targets[1].lines).toContain("Marcado “não avaliado” pela curadoria.")
    expect(v.targets[1].lines).toContain("O preenchimento automático não sobrescreve o “não avaliado” da curadoria.")
  })

  it("leitura dos fatos falhou: diz que não conferiu, em vez de calar", () => {
    const d = diagnoseExpected({
      isArchived: false,
      isMixed: true,
      scoresRow: comContrato({ normal: null, r18: 7 }),
      categoryRows: todas(),
      editionRows: [row("normal", null, "not_rated"), row("r18", 7, "curator_confirmed")],
      structuralFacts: null,
    })
    expect(describeExpectedDiagnosis(d)!.targets[0].lines).toContain("Não consegui conferir o preenchimento automático (erro ao ler o banco).")
  })

  it("todas as versões com nota: nada a mostrar", () => {
    const d = diagnoseExpected({
      isArchived: false,
      isMixed: true,
      scoresRow: comContrato({ normal: 7.1, r18: 7.9 }),
      categoryRows: todas(),
      editionRows: [row("normal", 6, "inferred_base"), row("r18", 9, "inferred_base")],
    })
    expect(hasBlockedTarget(d)).toBe(false)
    expect(describeExpectedDiagnosis(d)).toBeNull()
  })
})
