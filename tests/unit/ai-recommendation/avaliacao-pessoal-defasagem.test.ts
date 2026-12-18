import { describe, it, expect, vi, afterEach } from "vitest"

vi.mock("server-only", () => ({}))

import { computeInputHash, computeProfileStalenessKey } from "@/lib/ai-recommendation/taste-profile"
import {
  classifyProfileStaleness,
  classifyProfileStalenessLevel,
  computeHeuristicFingerprint,
  isProfileDriftSevere,
  profileStalenessTriggers,
  PROFILE_STALE_FRACTION_REASSESSED,
  type HeuristicFingerprint,
} from "@/lib/ai-recommendation/profile-drift"
import { buildOwnAssessment, type OwnAssessment } from "@/lib/ai-recommendation/own-assessment"
import { ensureTasteProfile, type TasteProfileGateway } from "@/lib/orchestration/integrations/taste-profile"
import { InMemoryJobStore } from "@/lib/orchestration/jobs"
import { __resetSingleFlight } from "@/lib/ai-cache/single-flight"
import type { RatedWorkInput, TasteProfilePayload, TasteProfileRow } from "@/lib/ai-recommendation/types"

/**
 * O gatilho "obras reavaliadas" da defasagem do perfil: a avaliação pessoal que o perfil leu mudou (as
 * categorias de gosto, o Final, ou a avaliação antiga onde ela é a reserva), mesmo com a nota e as
 * tags iguais. Ele SINALIZA; quem decide pagar continua sendo cada fluxo, pelas regras de sempre.
 */

afterEach(() => __resetSingleFlight())

const CHAVES = ["like_female_lead_score", "like_male_lead_score", "like_couple_score", "like_setting_score", "like_tone_score", "like_art_score", "like_pacing_score"]
const ROTULOS = ["Female Lead", "Male Lead", "Casal e Interações", "Ambientação & Premissa", "Tom & Emoção", "Arte", "Ritmo"]

function avaliacao(
  sete: Array<number | null>,
  opts: { final?: number | null; antiga?: number | null; rotulos?: string[] } = {},
): OwnAssessment {
  const rotulos = opts.rotulos ?? ROTULOS
  return buildOwnAssessment(
    [
      ...CHAVES.map((key, i) => ({ key, label: rotulos[i], value: sete[i] ?? null, required: true })),
      { key: "like_ending_score", label: "Final", value: opts.final ?? null, required: false },
    ],
    [{ key: "post_story_score", label: "História", value: opts.antiga ?? null }],
  )
}

const PADRAO = avaliacao([8, 8, 8, 8, 8, 8, 8])
const N = 20

/** 20 obras; `trocas` substitui a avaliação (e/ou a nota) de algumas. Ids com o prefixo de 8 caracteres distinto, como os uuid. */
function biblioteca(trocas: Record<number, { a?: OwnAssessment; nota?: number }> = {}, n = N): RatedWorkInput[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`,
    title: `t${i}`,
    userScore: trocas[i]?.nota ?? 8,
    ownAssessment: trocas[i]?.a ?? PADRAO,
    personalStatus: null,
    synopsis: null,
    categoryScores: {},
    tags: [{ name: i % 2 ? "Romance" : "Action", group: null }],
  }))
}

const AGORA = Date.parse("2026-12-17T12:00:00Z")

/** O fingerprint como os perfis anteriores a 12/2026 o gravaram: sem o retrato das avaliações. */
function semRetrato(fp: HeuristicFingerprint): HeuristicFingerprint {
  const copia = { ...fp }
  delete copia.assessments
  return copia
}

function defasagem(antes: RatedWorkInput[], depois: RatedWorkInput[], gravado?: HeuristicFingerprint) {
  return classifyProfileStaleness({
    savedFingerprint: gravado ?? computeHeuristicFingerprint(antes),
    currentFingerprint: computeHeuristicFingerprint(depois),
    savedInputHash: computeInputHash(antes),
    currentInputHash: computeInputHash(depois),
    savedNWorks: antes.length,
    currentNWorks: depois.length,
    savedCreatedAt: "2026-12-12T16:00:00Z",
    nowMs: AGORA,
  })
}

const reavaliadas = (k: number) =>
  Object.fromEntries(Array.from({ length: k }, (_, i) => [i, { a: avaliacao([10, 8, 8, 8, 8, 8, 8]) }]))

describe("o gatilho conta obras reavaliadas", () => {
  it("abaixo do limiar: não deixa o perfil desatualizado, mas a tela já avisa que ele começou a mudar", () => {
    const st = defasagem(biblioteca(), biblioteca(reavaliadas(2))) // 10%
    expect(st.reassessed).toBe(2)
    expect(st.stale).toBe(false)
    expect(classifyProfileStalenessLevel(st)).toBe("moving")
  })

  it(`a partir de ${PROFILE_STALE_FRACTION_REASSESSED * 100}% das obras: desatualizado, com o motivo nomeado`, () => {
    const st = defasagem(biblioteca(), biblioteca(reavaliadas(3))) // 15%
    expect(st).toMatchObject({ stale: true, reason: "reassessed", reassessed: 3, driftPct: 0 })
    expect(profileStalenessTriggers(st)).toEqual({ drift: false, fractionNew: false, reassessed: true, age: false })
  })

  it("…e não vira 'muito defasado': o lote de Interesse não paga a regeneração por isso", () => {
    const st = defasagem(biblioteca(), biblioteca(reavaliadas(20)))
    expect(st.stale).toBe(true)
    expect(isProfileDriftSevere(st.driftPct)).toBe(false)
    expect(classifyProfileStalenessLevel(st)).toBe("stale")
  })

  it("conta o Final avaliado depois da geração", () => {
    const final = Object.fromEntries([0, 1, 2].map((i) => [i, { a: avaliacao([8, 8, 8, 8, 8, 8, 8], { final: 10 }) }]))
    expect(defasagem(biblioteca(), biblioteca(final)).reassessed).toBe(3)
  })

  it("conta a avaliação antiga só onde ela é a reserva", () => {
    const parcial = (antiga: number) => avaliacao([8, null, null, null, null, null, null], { antiga })
    const comReserva = (antiga: number) => Object.fromEntries([0, 1, 2].map((i) => [i, { a: parcial(antiga) }]))
    expect(defasagem(biblioteca(comReserva(4)), biblioteca(comReserva(10))).reassessed).toBe(3)

    // Com as 7 completas a antiga não está na avaliação: mudá-la não é reavaliar (nem muda a assinatura).
    const completa = (antiga: number) =>
      Object.fromEntries([0, 1, 2].map((i) => [i, { a: avaliacao([8, 8, 8, 8, 8, 8, 8], { antiga }) }]))
    const st = defasagem(biblioteca(completa(4)), biblioteca(completa(10)))
    expect(st).toMatchObject({ stale: false, reason: "identical", reassessed: 0 })
  })

  it("não conta renomear uma categoria na tabela (o texto muda, a avaliação não)", () => {
    const renomeada = avaliacao([8, 8, 8, 8, 8, 8, 8], { rotulos: ROTULOS.map((r, i) => (i === 2 ? "Casal" : r)) })
    const todas = Object.fromEntries(Array.from({ length: N }, (_, i) => [i, { a: renomeada }]))
    const st = defasagem(biblioteca(), biblioteca(todas))
    expect(computeInputHash(biblioteca())).not.toBe(computeInputHash(biblioteca(todas)))
    expect(st).toMatchObject({ stale: false, reassessed: 0 })
  })

  it("não conta mudança só de nota (essa já é medida pelo gatilho das tags)", () => {
    const notas = Object.fromEntries([0, 1, 2, 3].map((i) => [i, { nota: 9.5 }]))
    expect(defasagem(biblioteca(), biblioteca(notas)).reassessed).toBe(0)
  })

  it("não conta obra nova: ela é o gatilho de obras novas, não de reavaliação", () => {
    const st = defasagem(biblioteca({}, 20), biblioteca({}, 22))
    expect(st.reassessed).toBe(0)
    expect(st.fractionNew).toBeCloseTo(0.1)
  })

  it("perfil gravado SEM o retrato (todos os de antes de 12/2026): não mede e nunca dispara sozinho", () => {
    const st = defasagem(biblioteca(), biblioteca(reavaliadas(20)), semRetrato(computeHeuristicFingerprint(biblioteca())))
    expect(st).toMatchObject({ stale: false, reassessed: null })
    expect(profileStalenessTriggers(st).reassessed).toBe(false)
  })

  it("não invalida as previsões de Interesse: a chave delas segue só as tags e os critérios", () => {
    // Retrato explícito, com tags: com o heurístico vazio a chave cairia no caminho de reserva
    // (assinatura do texto do perfil) e o caso passaria sem nunca olhar o retrato.
    const payload = {} as TasteProfilePayload
    const fp = (loved: string[], sig: string): HeuristicFingerprint => ({ loved, avoided: [], criteria: [], assessments: { "00000000": sig } })
    const chave = (f: HeuristicFingerprint) => computeProfileStalenessKey({ heuristic_fingerprint: f, profile: payload })
    expect(chave(fp(["romance"], "bbbbbbbb"))).toBe(chave(fp(["romance"], "aaaaaaaa")))
    // contraprova: a chave é a do fingerprint (as tags a movem)
    expect(chave(fp(["isekai"], "aaaaaaaa"))).not.toBe(chave(fp(["romance"], "aaaaaaaa")))
  })

  it("o retrato é pequeno: prefixo do id e assinatura curta", () => {
    const fp = computeHeuristicFingerprint(biblioteca({}, 200))
    expect(Object.keys(fp.assessments ?? {})).toHaveLength(200)
    expect(JSON.stringify(fp.assessments).length).toBeLessThan(4_500)
  })
})

// ---- Quem regenera: o gatilho só sinaliza; pagar segue as regras de cada fluxo ---------------------

const PAYLOAD: TasteProfilePayload = {
  loved_tags: [], avoided_tags: [], loved_themes: [], avoided_themes: [], criterion_preferences: {}, narrative_patterns: [], summary: "",
}

function perfilGerado(obras: RatedWorkInput[], fingerprint: HeuristicFingerprint | null): TasteProfileRow {
  return {
    id: "p1", version: 1, is_current: true, is_stub: false, n_works_used: obras.length,
    input_hash: computeInputHash(obras), model_name: "m", prompt_version: "v8", profile: PAYLOAD,
    raw_response: null, created_at: new Date(Date.now() - 86_400_000).toISOString(), heuristic_fingerprint: fingerprint,
  }
}

class Gateway implements TasteProfileGateway {
  geracoes = 0
  constructor(public current: TasteProfileRow, public works: RatedWorkInput[]) {}
  async loadCurrent() { return this.current }
  async loadRatedWorks() { return this.works }
  async generateAndPersist(_w: RatedWorkInput[], hash: string) {
    this.geracoes++
    this.current = { ...this.current, id: "p2", input_hash: hash }
    return { profile: this.current, costUsd: 0.37 }
  }
}

describe("o perfil desatualizado por reavaliação não é regenerado sem autorização", () => {
  const antes = biblioteca()
  const depois = biblioteca(reavaliadas(4)) // 20%

  it("sem autorização de custo (o que a obra pede antes de prever o Interesse): pede confirmação e não gera", async () => {
    const gw = new Gateway(perfilGerado(antes, computeHeuristicFingerprint(antes)), depois)
    const out = await ensureTasteProfile({ gateway: gw, jobStore: new InMemoryJobStore() })
    expect(out.status).toBe("blocked_cost_confirmation")
    expect(gw.geracoes).toBe(0)
  })

  it("quem aceita o perfil como está (segundo plano, lote de Interesse): recebe 'desatualizado' e nada é gerado", async () => {
    const gw = new Gateway(perfilGerado(antes, computeHeuristicFingerprint(antes)), depois)
    const out = await ensureTasteProfile({ gateway: gw, allowPaid: false, refreshIfStale: false, jobStore: new InMemoryJobStore() })
    expect(out.status).toBe("stale")
    expect(gw.geracoes).toBe(0)
  })

  it("com autorização prévia (o chat de recomendação): regenera, como já fazia com os outros gatilhos", async () => {
    const gw = new Gateway(perfilGerado(antes, computeHeuristicFingerprint(antes)), depois)
    const out = await ensureTasteProfile({ gateway: gw, allowPaid: true, jobStore: new InMemoryJobStore() })
    expect(out.status).toBe("succeeded")
    expect(gw.geracoes).toBe(1)
  })

  it("o perfil de hoje (sem o retrato) segue em dia mesmo COM autorização: o deploy não cobra nada", async () => {
    const gw = new Gateway(perfilGerado(antes, semRetrato(computeHeuristicFingerprint(antes))), biblioteca(reavaliadas(20)))
    const out = await ensureTasteProfile({ gateway: gw, allowPaid: true, jobStore: new InMemoryJobStore() })
    expect(out.status).toBe("fresh")
    expect(gw.geracoes).toBe(0)
  })
})
