import { describe, it, expect, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { computeInputHash } from "@/lib/ai-recommendation/taste-profile"
import { classifyProfileStaleness, computeHeuristicFingerprint } from "@/lib/ai-recommendation/profile-drift"
import { buildOwnAssessment, type OwnAssessment } from "@/lib/ai-recommendation/own-assessment"
import { PROMPT_VERSION, TASTE_PROFILE_PROMPT_VERSION } from "@/lib/ai-recommendation/service"
import { tasteProfileDedupKey } from "@/lib/orchestration/integrations/taste-profile"
import type { RatedWorkInput } from "@/lib/ai-recommendation/types"

/**
 * A assinatura do perfil (`input_hash`) acompanha o que vai para o modelo — e a troca de formato, sozinha,
 * não deixa o perfil defasado. O gatilho "obras reavaliadas" tem teste próprio
 * (`avaliacao-pessoal-defasagem.test.ts`).
 */

const SETE = ["Female Lead", "Male Lead", "Casal e Interações", "Ambientação & Premissa", "Tom & Emoção", "Arte", "Ritmo"]
function avaliacao(sete: Array<number | null>, final: number | null, antiga: number | null): OwnAssessment {
  return buildOwnAssessment(
    [
      ...SETE.map((label, i) => ({ key: `like_${i}`, label, value: sete[i] ?? null, required: true })),
      { key: "like_ending_score", label: "Final", value: final, required: false },
    ],
    [{ key: "post_story_score", label: "História", value: antiga }],
  )
}

const obras = (a: OwnAssessment): RatedWorkInput[] =>
  Array.from({ length: 12 }, (_, i) => ({
    id: `w${i}`, title: `t${i}`, userScore: 8, ownAssessment: i === 0 ? a : avaliacao([8, 8, 8, 8, 8, 8, 8], null, null),
    personalStatus: null, synopsis: null, categoryScores: {}, tags: [{ name: i % 2 ? "Romance" : "Action", group: null }],
  }))

describe("assinatura do perfil", () => {
  const base = avaliacao([8, 8, 10, 6.5, 8, 10, 4], null, 4)

  it("muda quando uma categoria muda, mesmo com a nota igual", () => {
    expect(computeInputHash(obras(avaliacao([8, 8, 10, 6.5, 8, 10, 8], null, 4)))).not.toBe(computeInputHash(obras(base)))
  })

  it("muda quando o Final passa a ser avaliado", () => {
    expect(computeInputHash(obras(avaliacao([8, 8, 10, 6.5, 8, 10, 4], 10, 4)))).not.toBe(computeInputHash(obras(base)))
  })

  it("a avaliação antiga só pesa onde é usada: com as 7 completas, mudá-la não muda nada", () => {
    expect(computeInputHash(obras(avaliacao([8, 8, 10, 6.5, 8, 10, 4], null, 10)))).toBe(computeInputHash(obras(base)))
  })

  it("…e com as categorias incompletas (reserva), mudá-la muda a assinatura", () => {
    const parcial = (antiga: number) => obras(avaliacao([8, null, null, null, null, null, null], null, antiga))
    expect(computeInputHash(parcial(10))).not.toBe(computeInputHash(parcial(4)))
  })

  it("o deploy não deixa o perfil defasado: o perfil gravado antes não tem o retrato das avaliações", () => {
    // A assinatura muda para todo mundo (formato e versão novos), e o perfil de hoje foi gerado sem o
    // retrato — então o gatilho "obras reavaliadas" não tem com o que comparar e fica de fora, mesmo
    // com a avaliação mudando. Nada que o gate mede muda; nenhuma regeneração paga é disparada.
    const antes = obras(base)
    const depois = obras(avaliacao([8, 8, 10, 6.5, 8, 10, 8], 10, 4))
    const gravado = { ...computeHeuristicFingerprint(antes) }
    delete gravado.assessments
    const st = classifyProfileStaleness({
      savedFingerprint: gravado,
      currentFingerprint: computeHeuristicFingerprint(depois),
      savedInputHash: computeInputHash(antes),
      currentInputHash: computeInputHash(depois),
      savedNWorks: antes.length,
      currentNWorks: depois.length,
      savedCreatedAt: new Date().toISOString(),
      nowMs: Date.now(),
    })
    expect(computeInputHash(antes)).not.toBe(computeInputHash(depois))
    expect(st.stale).toBe(false)
    expect(st.reassessed).toBeNull()
  })
})

describe("versão do texto do perfil", () => {
  it("é própria (v9) e não arrasta a do ranking", () => {
    // v9 (perfil) e v8 (ranking): os atributos passaram a ir em NÍVEIS (mig 233).
    expect(TASTE_PROFILE_PROMPT_VERSION).toBe("v9")
    expect(PROMPT_VERSION).toBe("v8")
  })

  it("a chave de deduplicação da geração usa a versão do perfil", () => {
    expect(tasteProfileDedupKey("h")).toBe(`ensure_taste_profile:h:${TASTE_PROFILE_PROMPT_VERSION}`)
  })
})
