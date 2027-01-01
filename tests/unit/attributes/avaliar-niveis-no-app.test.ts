/* eslint-disable @typescript-eslint/no-explicit-any -- obra, evidência e resposta sintéticas, montadas campo a campo */
import { readFileSync } from "node:fs"
import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * A avaliação em níveis pelo fluxo do app (`server/attributes/evaluate-levels.ts`) — preparada e DESLIGADA.
 * Provider e banco são falsos: nenhuma chamada paga, nada gravado. Obra, evidência e resposta são SINTÉTICAS.
 */

vi.mock("server-only", () => ({}))
const spies = vi.hoisted(() => ({
  evidencia: vi.fn(),
  recalc: vi.fn(async () => {}),
}))
vi.mock("@/server/evaluation/work-evidence", () => ({
  WORK_EVIDENCE_SELECT: "id, title, edition_state",
  assembleWorkEvaluationEvidence: spies.evidencia,
}))
vi.mock("@/server/recalc/queue", () => ({ markRecalcPending: spies.recalc }))
vi.mock("@/lib/ai/anthropic-client", () => ({
  createLoggedMessage: vi.fn(async () => {
    throw new Error("o atalho real NÃO podia ser usado no teste")
  }),
  getAnthropicClient: vi.fn(() => ({})),
}))
vi.mock("@/lib/server/covers/fetch-cover-for-model", () => ({ fetchCoverForModelWithStatus: vi.fn() }))

import { evaluateWorkLevels, isLevelsAppEvaluationEnabled, isStatementTimeout, LEVELS_APP_FLAG, LEVELS_WRITE_RETRY_DELAYS_MS } from "@/server/attributes/evaluate-levels"
import { NIVEIS_ATRIBUTOS } from "@/lib/ai-evaluation/niveis/atributos"
import { parametrosDosNiveis } from "@/lib/ai-evaluation/niveis/pedido"

const LIGADO = { [LEVELS_APP_FLAG]: "ligado" }

function respostaValida(duas = false): Record<string, any> {
  const r: Record<string, any> = { resumo: "Romance de corte, leve." }
  for (const a of NIVEIS_ATRIBUTOS) {
    const x: Record<string, any> = { nivel: a.niveis[Math.floor(a.niveis.length / 2)], baixa_confianca: false, justificativa: "Vários leitores…" }
    for (const e of a.extras) x[e] = e === "protagonista" ? "Fulana (duquesa)" : []
    r[a.campo] = x
  }
  if (duas) r.conteudo_adulto.versao_normal = { nivel: "Beijo ou insinuação", baixa_confianca: true, justificativa: "A versão normal…" }
  return r
}
const mensagemComFerramenta = (input: unknown) => ({
  content: [{ type: "thinking" }, { type: "tool_use", name: "registrar_atributos", input }],
  stop_reason: "tool_use",
  usage: { input_tokens: 1000, output_tokens: 2000, cache_read_input_tokens: 18000, cache_creation_input_tokens: 0 },
})

function evidencia(over: Record<string, unknown> = {}) {
  const request = {
    workId: "w1", title: "Obra Fictícia", synopsis: "Uma duquesa planeja escapar do destino.", synopsisIsManual: false, additionalSynopses: [],
    genres: ["Romance"], tags: [{ name: "Kiss", group: "romance", adultScoreTier: null }],
    sourcedReviews: [{ source: "mangago", sourceTitle: "Obra Fictícia", matchScore: 1, text: "The art is beautiful and the FL schemes a lot. Great romance.", textLength: 60 }],
    externalContext: [], platformRatings: [{ platform: "anilist", rating: 8.1, votes: 1200 }], similarWorks: [], contentRatings: [], coverUrl: "https://x.test/capa.jpg",
  }
  return { request, tagNames: ["Kiss"], inferredTagNames: [], effectiveSourcedReviews: request.sourcedReviews, contentRatings: [], coverUrl: request.coverUrl, noReviewsReason: null, ...over }
}

/** Banco falso: registra cada escrita (cada TENTATIVA), na ordem. `erros` programa a resposta de cada chamada por
 *  "op:tabela", em fila (null = deu certo); sem entrada, dá certo. A troca de vigor devolve `anteriores` como quem saiu. */
type ErroDoBanco = { code?: string; message: string } | null
function banco(editionState: string | null = null, erros: Record<string, ErroDoBanco[]> = {}, anteriores: string[] = ["anterior"]) {
  const escritas: Array<{ tabela: string; op: string; valor?: unknown; filtro?: Record<string, unknown>; error?: ErroDoBanco }> = []
  const proximoErro = (k: string): ErroDoBanco => (erros[k]?.length ? erros[k].shift() ?? null : null)
  const from = (tabela: string) => {
    const q: any = {}
    const filtro: Record<string, unknown> = {}
    q.select = () => q
    q.eq = (c: string, v: unknown) => { filtro[c] = v; return q }
    q.single = async () => ({ data: { id: "w1", title: "Obra Fictícia", edition_state: editionState }, error: null })
    q.insert = (valor: unknown) => ({
      select: async () => {
        const error = proximoErro(`insert:${tabela}`)
        escritas.push({ tabela, op: "insert", valor, error })
        return { data: error ? null : Array.isArray(valor) ? valor : [valor], error }
      },
    })
    q.update = (valor: any) => {
      const f: Record<string, unknown> = {}
      const resolver = () => {
        const error = proximoErro(`update:${tabela}`)
        escritas.push({ tabela, op: "update", valor, filtro: { ...f }, error })
        const data = error ? null : valor?.is_current === false ? anteriores.map((id) => ({ id })) : [{ id: f.id ?? "x" }]
        return { data, error }
      }
      const u: any = {
        eq: (c: string, v: unknown) => { f[c] = v; return u },
        in: (c: string, v: unknown) => { f[c] = v; return u },
        select: async () => resolver(),
        then: (ok: any, ko: any) => Promise.resolve(resolver()).then(ok, ko),
      }
      return u
    }
    return q
  }
  return { supabase: { from } as any, escritas }
}
const TEMPO: ErroDoBanco = { code: "57014", message: "canceling statement due to statement timeout" }

beforeEach(() => {
  spies.evidencia.mockReset()
  spies.evidencia.mockImplementation(async () => evidencia())
  spies.recalc.mockClear()
})

describe("desligada por padrão", () => {
  it("só liga com a flag declarada", () => {
    expect(isLevelsAppEvaluationEnabled({})).toBe(false)
    expect(isLevelsAppEvaluationEnabled({ [LEVELS_APP_FLAG]: "1" })).toBe(false)
    expect(isLevelsAppEvaluationEnabled(LIGADO)).toBe(true)
  })

  it("desligada, recusa antes de ler a obra, raspar ou chamar o provider", async () => {
    const { supabase, escritas } = banco()
    const callProvider = vi.fn()
    const r = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { supabase, callProvider }, {})
    expect(r.kind).toBe("disabled")
    expect(spies.evidencia).not.toHaveBeenCalled()
    expect(callProvider).not.toHaveBeenCalled()
    expect(escritas).toEqual([])
  })
})

describe("ligada (provider falso)", () => {
  it("sem teto confirmado, devolve a pergunta de custo e não chama o provider", async () => {
    const callProvider = vi.fn()
    const r = await evaluateWorkLevels("w1", {}, { ...banco(), callProvider, loadCover: async () => null }, LIGADO)
    expect(r.kind).toBe("needs_cost_confirmation")
    if (r.kind === "needs_cost_confirmation") {
      expect(r.maxUsd).toBeGreaterThan(r.expectedUsd)
      expect(r.reviewsRead).toBe(1)
    }
    expect(callProvider).not.toHaveBeenCalled()
  })

  it("🔴 a evidência grava as reviews frescas SEM disparar o resumo e o digest (pagos) — já na pergunta de custo", async () => {
    const callProvider = vi.fn()
    await evaluateWorkLevels("w1", {}, { ...banco(), callProvider, loadCover: async () => null }, LIGADO)
    expect(spies.evidencia).toHaveBeenCalledTimes(1)
    expect(spies.evidencia.mock.calls[0][2]).toEqual({ skipPaidEnrichment: true })
  })

  it("obra sem capa: vai SEM imagem e sem a frase, com a MESMA mensagem das validadas sem imagem (sem URL, recusa do host, falha de download)", async () => {
    const enviados: any[] = []
    const callProvider = vi.fn(async (p: any) => { enviados.push(p); return mensagemComFerramenta(respostaValida()) as any })
    // 1. com URL e a imagem não anexada (host fora da lista / grande demais): o caso das 241 validadas
    await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco(), callProvider, loadCover: async () => null }, LIGADO)
    // 2. sem URL nenhuma no catálogo
    spies.evidencia.mockImplementation(async () => {
      const e = evidencia()
      return { ...e, request: { ...e.request, coverUrl: null }, coverUrl: null }
    })
    const loadSemUrl = vi.fn()
    const r2 = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco(), callProvider, loadCover: loadSemUrl }, LIGADO)
    expect(r2.kind).toBe("done")
    expect(loadSemUrl).not.toHaveBeenCalled()
    // 3. falha de download (o congelamento a tratou como sem capa)
    spies.evidencia.mockImplementation(async () => evidencia())
    const r3 = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco(), callProvider, loadCover: async () => { throw new Error("ECONNRESET") } }, LIGADO)
    expect(r3.kind).toBe("done")
    expect(enviados).toHaveLength(3)
    for (const p of enviados) {
      expect(p.messages[0].content).toHaveLength(1)
      expect(p.messages[0].content[0].type).toBe("text")
      expect(p.messages[0].content[0].text).not.toContain("A imagem da capa desta obra foi anexada")
    }
    expect(enviados[1].messages[0].content[0].text).toBe(enviados[0].messages[0].content[0].text)
    expect(enviados[2].messages[0].content[0].text).toBe(enviados[0].messages[0].content[0].text)
  })

  it("a capa baixada vai anexada (e com a frase da capa na mensagem)", async () => {
    let enviado: any = null
    const callProvider = vi.fn(async (p: any) => { enviado = p; return mensagemComFerramenta(respostaValida()) as any })
    await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco(), callProvider, loadCover: async () => ({ mediaType: "image/jpeg", data: "QUJD" }) }, LIGADO)
    expect(enviado.messages[0].content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } })
    expect(enviado.messages[0].content[1].text).toContain("A imagem da capa desta obra foi anexada")
  })

  it("sem review nenhuma, pergunta antes (como a v32)", async () => {
    spies.evidencia.mockImplementation(async () => evidencia({ effectiveSourcedReviews: [], noReviewsReason: "no_external_ids" }))
    const callProvider = vi.fn()
    const r = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco(), callProvider }, LIGADO)
    expect(r).toEqual({ kind: "needs_review_confirmation", noReviewsReason: "no_external_ids" })
    expect(callProvider).not.toHaveBeenCalled()
  })

  it("os parâmetros vão EXATOS — os do avaliador validado, sem `thinking` (raciocínio adaptativo)", async () => {
    let enviado: any = null
    const callProvider = vi.fn(async (p: any) => { enviado = p; return mensagemComFerramenta(respostaValida()) as any })
    await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco(), callProvider, loadCover: async () => null, now: () => new Date("2026-12-30T12:00:00Z") }, LIGADO)
    expect(enviado).not.toBeNull()
    expect("thinking" in enviado).toBe(false)
    expect(enviado).toEqual(parametrosDosNiveis(enviado.messages[0].content.at(-1).text, null))
    expect(enviado.model).toBe("claude-opus-5-5")
    expect(enviado.output_config).toEqual({ effort: "medium" })
  })

  it("válida: grava fora de vigor, os níveis, e só então troca a em vigor; marca o recálculo", async () => {
    const { supabase, escritas } = banco()
    const callProvider = vi.fn(async () => mensagemComFerramenta(respostaValida()) as any)
    const r = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { supabase, callProvider, loadCover: async () => null, now: () => new Date("2026-12-30T12:00:00Z") }, LIGADO)
    expect(r.kind).toBe("done")
    if (r.kind !== "done") return
    expect(r.becameCurrent).toBe(true)
    const ordem = escritas.map((e) => `${e.op}:${e.tabela}`)
    expect(ordem).toEqual([
      "insert:attribute_level_evaluations",
      "insert:work_attribute_levels",
      "update:attribute_level_evaluations",
      "update:attribute_level_evaluations",
      "update:works",
    ])
    const aval = escritas[0].valor as any
    expect(aval.is_current).toBe(false)
    expect(aval.status).toBe("valid")
    expect(aval.origin_run).toBe("app")
    expect(aval.evaluated_at_source).toBe("chamada")
    expect(aval.evidence_as_of).toBe("2026-12-30T12:00:00.000Z")
    expect((escritas[1].valor as any[]).length).toBe(15)
    expect(escritas[3].valor).toEqual({ is_current: true })
    expect(spies.recalc).toHaveBeenCalledTimes(1)
  })

  it("inválida: registra, NÃO grava níveis e NÃO derruba a em vigor", async () => {
    const { supabase, escritas } = banco()
    const callProvider = vi.fn(async () => ({ content: [{ type: "text" }], stop_reason: "end_turn", usage: {} }) as any)
    const r = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { supabase, callProvider, loadCover: async () => null }, LIGADO)
    expect(r.kind === "done" && r.situation).toBe("invalida")
    expect(escritas.map((e) => `${e.op}:${e.tabela}`)).toEqual(["insert:attribute_level_evaluations"])
    expect((escritas[0].valor as any).status).toBe("invalid")
    expect(spies.recalc).not.toHaveBeenCalled()
  })

  it("obra com duas versões exige o Conteúdo Adulto da versão normal (a conferência do avaliador recusa sem ele)", async () => {
    const callProvider = vi.fn(async () => mensagemComFerramenta(respostaValida(false)) as any)
    const r = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco("mixed"), callProvider, loadCover: async () => null }, LIGADO)
    expect(r.kind === "done" && r.situation).toBe("invalida")
    const ok = await evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { ...banco("mixed"), callProvider: vi.fn(async () => mensagemComFerramenta(respostaValida(true)) as any), loadCover: async () => null }, LIGADO)
    expect(ok.kind === "done" && ok.situation).not.toBe("invalida")
  })
})

describe("escritas depois da chamada paga: o banco lento não apaga o que foi pago", () => {
  const rodar = (b: ReturnType<typeof banco>, sleep = vi.fn(async () => {})) =>
    evaluateWorkLevels("w1", { confirmedMaxUsd: 99 }, { supabase: b.supabase, callProvider: vi.fn(async () => mensagemComFerramenta(respostaValida()) as any), loadCover: async () => null, sleep }, LIGADO)
  const tentativas = (b: ReturnType<typeof banco>, op: string) => b.escritas.filter((e) => `${e.op}:${e.tabela}` === op)

  it("só o cancelamento por TEMPO conta como repetível", () => {
    expect(isStatementTimeout(TEMPO)).toBe(true)
    expect(isStatementTimeout({ message: "canceling statement due to statement timeout" })).toBe(true)
    expect(isStatementTimeout({ code: "23505", message: "duplicate key" })).toBe(false)
    expect(isStatementTimeout(null)).toBe(false)
    expect(LEVELS_WRITE_RETRY_DELAYS_MS).toEqual([1000, 3000])
  })

  it("🔴 a marca 18+ cancelada por tempo é repetida; passando na 2ª, sai sem aviso", async () => {
    const b = banco(null, { "update:works": [TEMPO] })
    const sleep = vi.fn(async () => {})
    const r = await rodar(b, sleep)
    expect(r.kind === "done" && r.becameCurrent).toBe(true)
    expect(r.kind === "done" && r.warning).toBeFalsy()
    expect(tentativas(b, "update:works")).toHaveLength(2)
    expect(sleep).toHaveBeenCalledWith(1000)
  })

  it("🔴 a marca 18+ falha nas 3 tentativas: a avaliação fica em vigor, o aviso diz isso e o recálculo é marcado (o caso de 31/12)", async () => {
    const b = banco(null, { "update:works": [TEMPO, TEMPO, TEMPO] })
    const r = await rodar(b)
    expect(r.kind).toBe("done")
    if (r.kind !== "done") return
    expect(r.becameCurrent).toBe(true)
    expect(r.warning).toMatch(/salva e em vigor/)
    expect(tentativas(b, "update:works")).toHaveLength(3)
    expect(spies.recalc).toHaveBeenCalledTimes(1)
  })

  it("🔴 pôr a nova em vigor falha: a anterior VOLTA (a obra não fica sem avaliação) e o erro diz que foi paga", async () => {
    // a 1ª troca (tirar a anterior) passa; pôr a nova cancela nas 3 tentativas; devolver a anterior passa
    const b = banco(null, { "update:attribute_level_evaluations": [null, TEMPO, TEMPO, TEMPO] })
    const r = await rodar(b)
    expect(r.kind).toBe("error")
    if (r.kind !== "error") return
    expect(r.error).toMatch(/foi paga/)
    expect(r.error).toMatch(/anterior voltou a valer/)
    const volta = tentativas(b, "update:attribute_level_evaluations").at(-1)!
    expect(volta.valor).toEqual({ is_current: true })
    expect(volta.filtro).toEqual({ id: ["anterior"] })
    expect(spies.recalc).not.toHaveBeenCalled()
    expect(tentativas(b, "update:works")).toHaveLength(0)
  })

  it("falha que NÃO é de tempo não é repetida, e o erro diz que foi paga e que a anterior continua", async () => {
    const b = banco(null, { "insert:work_attribute_levels": [{ code: "23505", message: "duplicate key" }] })
    const r = await rodar(b)
    expect(r.kind === "error" && r.error).toMatch(/foi paga[\s\S]*níveis não foram gravados[\s\S]*anterior, se houver, continua/)
    expect(tentativas(b, "insert:work_attribute_levels")).toHaveLength(1)
    expect(tentativas(b, "update:attribute_level_evaluations")).toHaveLength(0)
  })
})

describe("o atalho de chamada paga preserva os parâmetros quando pedido", () => {
  it("`exactParams` pula o ajuste que fixaria `thinking: disabled`", () => {
    const src = readFileSync("lib/ai/anthropic-client.ts", "utf8")
    expect(src).toMatch(/meta\.exactParams \? params : sanitizeParamsForModel\(params\)/)
    expect(readFileSync("server/attributes/evaluate-levels.ts", "utf8")).toMatch(/exactParams: true/)
  })
})

describe("um caminho só até a chamada paga dos níveis", () => {
  it("só a action da curadoria importa o avaliador; só o botão importa a action (sem cascata, lote nem disparo automático)", async () => {
    const { execFileSync } = await import("node:child_process")
    const { readFileSync } = await import("node:fs")
    const arquivos = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "lib", "server", "components", "app", "scripts"], { encoding: "utf8" })
      .split("\n").filter((f) => /\.(ts|tsx|mjs)$/.test(f))
    const importam = (alvo: RegExp) => arquivos.filter((f) => alvo.test(readFileSync(f, "utf8")))
    // A página importa do mesmo módulo só o `isLevelsAppEvaluationEnabled` (mostrar ou não o botão); quem CHAMA é a action.
    expect(importam(/import\s*\{[^}]*\bevaluateWorkLevels\b[^}]*\}\s*from ["']@\/server\/attributes\/evaluate-levels["']/).sort()).toEqual(["server/actions/attribute-levels.ts"])
    expect(importam(/from ["']@\/server\/actions\/attribute-levels["']/).sort()).toEqual(["components/titles/evaluate-levels-button.tsx"])
    const action = readFileSync("server/actions/attribute-levels.ts", "utf8")
    expect(action.indexOf("ensureAdmin()")).toBeGreaterThan(-1)
    expect(action.indexOf("ensureAdmin()")).toBeLessThan(action.indexOf("evaluateWorkLevels(workId"))
  })
})
