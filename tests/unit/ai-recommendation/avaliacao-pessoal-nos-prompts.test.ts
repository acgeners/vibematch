import { describe, it, expect, vi } from "vitest"
import { buildOwnAssessment, formatOwnAssessment, NO_OWN_ASSESSMENT, OWN_ASSESSMENT_PROMPT_RULE } from "@/lib/ai-recommendation/own-assessment"
import { buildTasteProfileUserPrompt, TASTE_PROFILE_SYSTEM_PROMPT } from "@/lib/ai-recommendation/prompts"
import { buildDeepDiveUserPrompt, DEEP_DIVE_SYSTEM_PROMPT } from "@/lib/ai-recommendation/deep-dive-prompts"
import type { DeepDiveContext, RatedWorkInput, TasteProfilePayload } from "@/lib/ai-recommendation/types"

vi.mock("server-only", () => ({}))

/**
 * O perfil de gosto e o Deep Dive leem a avaliação pessoal pelo MESMO dono (`own-assessment.ts`).
 * Teste de RENDER de propósito: o que regride aqui não é a regra (ela tem teste próprio), é um dos
 * dois textos deixar de consumi-la — uma cópia local do formatador produziria outra linha para a
 * mesma obra, e o modelo leria a mesma avaliação de dois jeitos.
 */

const SETE = ["Female Lead", "Male Lead", "Casal e Interações", "Ambientação & Premissa", "Tom & Emoção", "Arte", "Ritmo"]
const completa = buildOwnAssessment(
  [...SETE.map((label, i) => ({ key: `k${i}`, label, value: [8, 8, 10, 6.5, 8, 10, 4][i], required: true })), { key: "k7", label: "Final", value: 8, required: false }],
  [{ key: "post_story_score", label: "História", value: 2 }],
)
const soAntiga = buildOwnAssessment([], [{ key: "post_story_score", label: "História", value: 8 }, { key: "post_pacing_score", label: "Ritmo", value: 4 }])

const obra = (id: string, ownAssessment = NO_OWN_ASSESSMENT): RatedWorkInput => ({
  id, title: `Obra ${id}`, userScore: 8.4, ownAssessment, personalStatus: "Finished", synopsis: null, categoryScores: {}, tags: [],
})

const perfil: TasteProfilePayload = {
  loved_tags: [], avoided_tags: [], loved_themes: [], avoided_themes: [], criterion_preferences: {}, narrative_patterns: [], summary: "s",
}

function contexto(alvo = NO_OWN_ASSESSMENT): DeepDiveContext {
  const ref = (id: string, nota: number, ownAssessment = NO_OWN_ASSESSMENT) => ({
    id, title: `Ref ${id}`, coverUrl: null, userScore: nota, similarity: 0.5, synopsis: null, ownAssessment,
  })
  return {
    profile: perfil,
    profileId: "p",
    work: {
      id: "alvo", title: "Alvo", synopsis: null, tags: [], categoryScores: {}, ownAssessment: alvo,
      platformAvg: null, totalVotes: null, reviews: [], reviewSummary: null, reviewDigest: null,
      expectedScore: null, expectedIsStub: false, fit: null,
    },
    similars: { loved: [ref("amada", 9, completa)], avoided: [ref("evitada", 4, soAntiga), ref("sem-avaliacao", 3)] },
    alternatives: [],
    recentActivity: [],
    workCoverUrl: null,
  }
}

describe("perfil de gosto", () => {
  it("cada obra leva exatamente as linhas do dono, e nada da régua antiga quando as categorias estão completas", () => {
    const texto = buildTasteProfileUserPrompt([obra("a", completa), obra("b", soAntiga), obra("c")])
    for (const linha of formatOwnAssessment(completa)) expect(texto).toContain(linha)
    for (const linha of formatOwnAssessment(soAntiga)) expect(texto).toContain(linha)
    // A obra completa tinha "História 1/5" na régua antiga: não pode ter ido.
    expect(texto).not.toContain("História 1/5")
    // O formato antigo ("pós-leitura: story=8, …") saiu.
    expect(texto).not.toMatch(/pós-leitura:|story=/)
  })

  it("o system prompt ensina a ler as duas réguas e deixou de mandar combinar post_*_score", () => {
    expect(TASTE_PROFILE_SYSTEM_PROMPT).toContain(OWN_ASSESSMENT_PROMPT_RULE)
    expect(TASTE_PROFILE_SYSTEM_PROMPT).not.toContain("post_*_score")
  })
})

describe("Deep Dive", () => {
  it("a obra analisada e as referências levam as MESMAS linhas que o perfil daria", () => {
    const { tailBlock } = buildDeepDiveUserPrompt(contexto(completa), null)
    const linhasPerfil = formatOwnAssessment(completa)
    const ocorrencias = tailBlock.split(linhasPerfil[0]).length - 1
    expect(ocorrencias).toBe(2) // a obra analisada + a referência amada
    for (const linha of formatOwnAssessment(soAntiga)) expect(tailBlock).toContain(linha)
  })

  it("distingue DE QUEM é a avaliação: a obra analisada × as referências", () => {
    const { tailBlock } = buildDeepDiveUserPrompt(contexto(completa), null)
    const alvo = tailBlock.slice(tailBlock.indexOf("OBRA ALVO"), tailBlock.indexOf("OBRAS SIMILARES"))
    const refs = tailBlock.slice(tailBlock.indexOf("OBRAS SIMILARES"))
    expect(alvo).toContain("SUA AVALIAÇÃO DESTA OBRA (você já a leu):")
    expect(alvo).not.toContain("referência")
    expect(refs.split("sua avaliação desta referência:").length - 1).toBe(2) // a referência sem avaliação não ganha bloco
    expect(refs).not.toContain("SUA AVALIAÇÃO DESTA OBRA")
  })

  it("obra analisada sem avaliação (não lida, ou sem sessão): bloco ausente, não vazio", () => {
    const { tailBlock } = buildDeepDiveUserPrompt(contexto(NO_OWN_ASSESSMENT), null)
    expect(tailBlock).not.toContain("SUA AVALIAÇÃO DESTA OBRA")
    expect(tailBlock).not.toContain("post_scores:")
  })

  it("o system prompt tem a mesma regra de leitura e separa obra analisada de referência", () => {
    expect(DEEP_DIVE_SYSTEM_PROMPT).toContain(OWN_ASSESSMENT_PROMPT_RULE)
    expect(DEEP_DIVE_SYSTEM_PROMPT).toContain("REFERÊNCIA do que ele valoriza")
    expect(DEEP_DIVE_SYSTEM_PROMPT).toContain("as categorias de gosto NÃO são critérios aqui")
  })
})
