import { readFileSync } from "node:fs"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * Modo dos níveis (mig 233): a avaliação v32 está APOSENTADA no app. Duas camadas — cada porta recusa
 * antes dos passos pagos, e `requestAiEvaluation` recusa por último, antes do cache e do provider.
 *
 * Os testes da maquinaria da v32 rodam com a liberação de pesquisa (`tests/setup/v32-maquinaria.ts`);
 * aqui ela é LIMPA, que é o estado do app.
 */

vi.mock("server-only", () => ({}))

const spies = vi.hoisted(() => ({
  guarda: vi.fn(async () => {}),
  createLoggedMessage: vi.fn(async () => {
    throw new Error("o provider NÃO podia ter sido chamado")
  }),
  readAiCache: vi.fn(async () => null),
}))

vi.mock("@/lib/ai-evaluation/criteria-guard", () => ({
  exigirCriteriosNoBanco: () => spies.guarda(),
  exigirVersaoCanonica: () => spies.guarda(),
}))
vi.mock("@/lib/ai/anthropic-client", () => ({
  createLoggedMessage: spies.createLoggedMessage,
  getAnthropicClient: vi.fn(() => ({})),
}))
vi.mock("@/server/queries/ai-cache", () => ({
  recordCacheEventAsync: vi.fn(),
  readAiCache: spies.readAiCache,
  writeAiCache: vi.fn(),
}))
vi.mock("@/lib/server/covers/fetch-cover-for-model", () => ({
  fetchCoverForModelWithStatus: vi.fn(async () => ({ image: null, status: "skipped" })),
  isImageRelatedModelError: () => false,
}))

import { requestAiEvaluation } from "@/lib/ai-evaluation/service"
import {
  V32EvaluationRetiredError,
  isV32EvaluationBlocked,
  v32ResearchOverride,
} from "@/lib/attributes/v32-retired"

const pedido = {
  workId: "00000000-0000-0000-0000-000000000000",
  title: "Obra de teste",
  genres: [],
  tags: [],
  sourcedReviews: [],
  platformRatings: [],
} as unknown as Parameters<typeof requestAiEvaluation>[0]

beforeEach(() => {
  vi.stubEnv("PERMITIR_AVALIACAO_V32", "")
  spies.guarda.mockClear()
  spies.createLoggedMessage.mockClear()
  spies.readAiCache.mockClear()
})
afterEach(() => vi.unstubAllEnvs())

describe("a régua", () => {
  it("bloqueada por padrão; liberação só com motivo de verdade e fora do servidor do app", () => {
    expect(isV32EvaluationBlocked({})).toBe(true)
    expect(isV32EvaluationBlocked({ PERMITIR_AVALIACAO_V32: "sim" })).toBe(true) // carimbo não é motivo
    expect(isV32EvaluationBlocked({ PERMITIR_AVALIACAO_V32: "rodar o gold set da v32" })).toBe(false)
    // Dentro do Next a liberação é ignorada: o app nunca avalia com a v32.
    expect(v32ResearchOverride({ PERMITIR_AVALIACAO_V32: "rodar o gold set da v32", NEXT_RUNTIME: "nodejs" })).toBeNull()
  })
})

describe("barreira final: requestAiEvaluation", () => {
  it("recusa ANTES das guardas, do cache e do provider", async () => {
    await expect(requestAiEvaluation(pedido)).rejects.toBeInstanceOf(V32EvaluationRetiredError)
    expect(spies.guarda).not.toHaveBeenCalled()
    expect(spies.readAiCache).not.toHaveBeenCalled()
    expect(spies.createLoggedMessage).not.toHaveBeenCalled()
  })
})

describe("as portas recusam antes dos passos pagos (lido do source)", () => {
  const src = (p: string) => readFileSync(p, "utf8")
  const antes = (texto: string, guarda: RegExp, depois: RegExp) => {
    const g = texto.search(guarda)
    const d = texto.search(depois)
    expect(g, "a guarda não está lá").toBeGreaterThan(-1)
    expect(d, "o passo que ela protege sumiu do arquivo").toBeGreaterThan(-1)
    expect(g).toBeLessThan(d)
  }

  it("botão da ficha / chat: triggerAiEvaluation recusa antes de ler a obra", () => {
    antes(src("server/actions/ai.ts"), /if \(isV32EvaluationBlocked\(\)\) return \{ error: V32_RETIRED_MESSAGE \}/, /\.from\("works"\)/)
  })

  it("fila de atributos: prepareAndEvaluate recusa antes de reviews, digest e tags", () => {
    antes(src("server/actions/prepare-and-evaluate.ts"), /isV32EvaluationBlocked\(\)\) return \{ kind: "error"/, /acquireAndPersistWorkReviews\(workId\)/)
  })

  it("cadastro: evaluateCandidateForCreate recusa antes de buscar contexto externo", () => {
    antes(src("server/actions/external.ts"), /exigirAvaliacaoV32Ativa\(\)/, /resolveComixHidForCreate\(input\.title/)
  })

  it("'Gerar tudo' PULA o passo da v32 (não falha a cascata) e não o cobra na estimativa", () => {
    expect(src("server/actions/generate-all.ts")).toMatch(/isV32EvaluationBlocked\(\)\s*\?\s*Promise\.resolve\(\{ fatal: false/)
    expect(src("lib/generate-all/cost.ts")).toMatch(/a === "run_ai_evaluation" && isV32EvaluationBlocked\(\)/)
  })

  it("a tela não oferece a v32: botão da ficha, fila, cadastro e campos de nota do formulário", () => {
    expect(src("app/catalog/[id]/page.tsx")).toMatch(/!isV32EvaluationBlocked\(\) && \(\s*<AiEvaluationButton/)
    expect(src("app/curation/works/page.tsx")).toMatch(/isV32EvaluationBlocked\(\) \?/)
    expect(src("components/titles/external-search.tsx")).toMatch(/evaluateAi && !isV32EvaluationBlocked\(\)/)
    expect(src("components/titles/work-form.tsx")).toMatch(/showCriteriaSection = !isV32EvaluationBlocked\(\)/)
  })
})
