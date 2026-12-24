import { describe, it, expect, vi, beforeEach } from "vitest"
import type Anthropic from "@anthropic-ai/sdk"
import { NO_OWN_ASSESSMENT } from "@/lib/ai-recommendation/own-assessment"
import type { DeepDiveContext } from "@/lib/ai-recommendation/types"

vi.mock("server-only", () => ({}))

/**
 * O pedido que o Deep Dive manda para a API.
 *
 * 🔴 De 05/07/2026 (troca para o Sonnet 5) a 23/12/2026 NENHUM Deep Dive passou: ele pedia
 * `thinking: {type: "enabled", budget_tokens}` e os modelos novos recusam esse formato com 400.
 * Nada acusava porque o teste do Deep Dive só conferia o schema da RESPOSTA — o pedido nunca
 * era olhado. Este arquivo confere o pedido, que é onde o defeito morava.
 */

const capturados: Anthropic.Messages.MessageCreateParamsNonStreaming[] = []
let resposta: Anthropic.Messages.Message

vi.mock("@/lib/ai/anthropic-client", () => ({
  getAnthropicClient: () => ({}),
  createLoggedMessage: vi.fn(async (_client: unknown, params: Anthropic.Messages.MessageCreateParamsNonStreaming) => {
    capturados.push(params)
    return {
      message: resposta,
      apiCallId: "call-1",
      usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheCreationTokens: 0 },
    }
  }),
}))

const { runDeepDive, DEEP_DIVE_EFFORT_FIRST, DEEP_DIVE_EFFORT_RETRY } = await import("@/lib/ai-recommendation/deep-dive")

const PAYLOAD_VALIDO = {
  match_score: 70,
  confidence: 0.7,
  one_liner: "Encaixa no que você pediu.",
  alignment_breakdown: { tags_pros: [], tags_cons: [], criteria_pros: [], criteria_cons: [], narrative_match: [] },
  similar_in_library: [],
  review_synthesis: { consensus: "c", divergence: "d", flags: [] },
  mood_match: null,
  read_recommendation: { when: "agora", reasoning: "r" },
}

function contexto(): DeepDiveContext {
  return {
    profile: {
      loved_tags: [], avoided_tags: [], loved_themes: [], avoided_themes: [], criterion_preferences: {}, narrative_patterns: [], summary: "s",
    },
    profileId: "p",
    work: {
      id: "alvo", title: "Alvo", synopsis: null, tags: [], categoryScores: {}, ownAssessment: NO_OWN_ASSESSMENT,
      platformAvg: null, totalVotes: null, reviews: [], reviewSummary: null, reviewDigest: null,
      expectedScore: null, expectedIsStub: false, fit: null,
    },
    similars: { loved: [], avoided: [] },
    alternatives: [],
    recentActivity: [],
    workCoverUrl: null,
  }
}

function mensagem(content: unknown[], stop_reason: Anthropic.Messages.Message["stop_reason"] = "tool_use"): Anthropic.Messages.Message {
  return { content, stop_reason } as unknown as Anthropic.Messages.Message
}

const usoDaTool = { type: "tool_use", id: "t1", name: "submit_deep_analysis", input: PAYLOAD_VALIDO }

beforeEach(() => {
  capturados.length = 0
})

describe("Deep Dive: o pedido usa raciocínio adaptativo", () => {
  it("nunca manda orçamento fixo nem temperature, e a profundidade sai do effort", async () => {
    resposta = mensagem([usoDaTool])
    await runDeepDive({ context: contexto() })

    expect(capturados).toHaveLength(1)
    const pedido = capturados[0] as unknown as Record<string, unknown>
    expect(pedido.thinking).toEqual({ type: "adaptive" })
    expect(pedido.output_config).toEqual({ effort: DEEP_DIVE_EFFORT_FIRST })
    expect(JSON.stringify(pedido)).not.toContain("budget_tokens")
    expect(pedido).not.toHaveProperty("temperature")
  })

  it("a 2ª tentativa desce um nível de effort, e não volta ao formato antigo", async () => {
    // Sem tool_use a primeira tentativa falha e o laço tenta de novo.
    resposta = mensagem([{ type: "text", text: "sem tool" }], "end_turn")
    await expect(runDeepDive({ context: contexto() })).rejects.toThrow()

    expect(capturados.map((p) => (p as unknown as { output_config?: { effort?: string } }).output_config?.effort)).toEqual([
      DEEP_DIVE_EFFORT_FIRST,
      DEEP_DIVE_EFFORT_RETRY,
    ])
    for (const p of capturados) {
      expect((p as unknown as { thinking?: unknown }).thinking).toEqual({ type: "adaptive" })
    }
  })

  it("o teto de tokens cabe raciocínio + payload estruturado nas duas tentativas", async () => {
    resposta = mensagem([{ type: "text", text: "sem tool" }], "end_turn")
    await expect(runDeepDive({ context: contexto() })).rejects.toThrow()
    for (const p of capturados) expect(p.max_tokens).toBeGreaterThanOrEqual(16000)
  })
})

describe("Deep Dive: tokens de raciocínio", () => {
  it("bloco de raciocínio VAZIO (padrão do Sonnet 5) vira desconhecido, nunca 0", async () => {
    resposta = mensagem([{ type: "thinking", thinking: "", signature: "x" }, usoDaTool])
    const r = await runDeepDive({ context: contexto() })
    expect(r.thinkingTokens).toBeNull()
  })

  it("com texto de raciocínio, a estimativa segue sendo caracteres ÷ 4", async () => {
    resposta = mensagem([{ type: "thinking", thinking: "abcd".repeat(100), signature: "x" }, usoDaTool])
    const r = await runDeepDive({ context: contexto() })
    expect(r.thinkingTokens).toBe(100)
  })
})
