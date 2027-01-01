import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * As contagens de "Suas notas de IA" rodam dentro de `unstable_cache`. Lá dentro o Next não deixa ler `cookies()`, e
 * `getSessionUserId()` devolve `null` quando a leitura falha. Por isso a conta é resolvida FORA do cache e passada
 * explicitamente a tudo que roda dentro.
 *
 * O `unstable_cache` simulado aqui reproduz as duas coisas que importam do real: (1) dentro do callback a sessão não
 * existe; (2) a mesma chave devolve o valor guardado, sem rodar o callback de novo. Os leitores simulados seguem o
 * contrato dos reais: usam a conta explícita quando recebem, senão a sessão.
 */

vi.mock("server-only", () => ({}))

const h = vi.hoisted(() => ({
  sessao: null as string | null,
  dentroDoCache: false,
  guardado: new Map<string, unknown>(),
  callbacks: 0,
}))

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...a: unknown[]) => Promise<unknown>, keyParts: string[]) =>
    async (...args: unknown[]) => {
      const chave = JSON.stringify([keyParts, args])
      if (h.guardado.has(chave)) return h.guardado.get(chave)
      h.callbacks++
      h.dentroDoCache = true
      try {
        const v = await fn(...args)
        h.guardado.set(chave, v)
        return v
      } finally {
        h.dentroDoCache = false
      }
    },
}))

vi.mock("@/server/queries/current-user", () => ({
  // Dentro do cache, como no Next: a leitura da sessão falha e vira `null`.
  getSessionUserId: async () => (h.dentroDoCache ? null : h.sessao),
}))

/** Dados de cada conta: membros das filas e o que ela marcou como lido. */
const DADOS: Record<string, { veredito: string[]; interesse: string[]; untracked: string[]; lidos: Record<string, string[]> }> = {
  "conta-a": { veredito: ["v1", "v2", "v3"], interesse: ["i1", "i2"], untracked: ["u1", "u2"], lidos: { veredito: ["v1"], interesse: [], untracked: ["u2"] } },
  "conta-b": { veredito: ["v9"], interesse: [], untracked: [], lidos: { veredito: [], interesse: [], untracked: [] } },
}
const conta = async (explicita?: string) => explicita ?? (h.dentroDoCache ? null : h.sessao)
const ids = (xs: string[]) => xs.map((id) => ({ id }))

vi.mock("@/server/queries/recommendations", () => ({
  getAlignmentQueueWorks: async (o: { userId?: string }) => { const c = await conta(o.userId); return c ? ids(DADOS[c].veredito) : [] },
  getSynopsisQueueWorks: async (o: { userId?: string }) => { const c = await conta(o.userId); return c ? ids(DADOS[c].interesse) : [] },
  getUntrackedWorks: async (o: { userId?: string }) => { const c = await conta(o.userId); return c ? ids(DADOS[c].untracked) : [] },
}))

vi.mock("@/server/queries/ai-eval-read", () => ({
  getReadAckSets: async (explicita?: string) => {
    const c = await conta(explicita)
    const m = new Map<string, Set<string>>()
    for (const q of ["veredito", "interesse", "untracked"]) m.set(q, new Set(c ? DADOS[c].lidos[q] : []))
    return m
  },
  getEvalReadSummary: async (queues: string[], explicita?: string) => {
    const c = await conta(explicita)
    if (!c) return { allRead: false, hasAnyRead: false, totalUnread: 0 }
    let total = 0
    let algumLido = false
    for (const q of queues) {
      const membros = (DADOS[c] as unknown as Record<string, string[]>)[q] ?? []
      const lidos = new Set(DADOS[c].lidos[q] ?? [])
      if (lidos.size > 0) algumLido = true
      total += membros.filter((id) => !lidos.has(id)).length
    }
    return { allRead: total === 0, hasAnyRead: algumLido, totalUnread: total }
  },
}))

vi.mock("@/server/queries/interest-filter", () => ({
  filterWorkIdsByInterest: async (xs: string[]) => new Set(xs),
}))

import { getEvalReadSummaryCached, getRecomendacaoTabCounts } from "@/server/queries/my-ai-scores-counts"

const ARGS = {
  pubStatusIds: [],
  personalStatusIds: [],
  synopsisQualities: [],
  iaRkStates: ["stale", "unranked"] as Array<"stale" | "unranked">,
  synopsisStates: ["unpredicted"] as Array<"stale" | "unpredicted" | "predicted">,
  predictionVersions: [],
  predictionQualities: [],
  predictionDeltas: [],
}

beforeEach(() => {
  h.sessao = null
  h.dentroDoCache = false
  h.guardado.clear()
  h.callbacks = 0
})

describe("contagens das abas: a conta chega explícita ao que roda dentro do cache", () => {
  it("cache frio (e revalidação, que roda o mesmo callback): conta os dados da conta autenticada", async () => {
    h.sessao = "conta-a"
    expect(await getRecomendacaoTabCounts(ARGS)).toEqual({ iaRk: 2, syn: 2, untracked: 1 })
    expect(h.callbacks).toBe(1)
  })

  it("cache quente: a mesma conta recebe o valor guardado, sem recalcular", async () => {
    h.sessao = "conta-a"
    await getRecomendacaoTabCounts(ARGS)
    expect(await getRecomendacaoTabCounts(ARGS)).toEqual({ iaRk: 2, syn: 2, untracked: 1 })
    expect(h.callbacks).toBe(1)
  })

  it("duas contas não dividem a entrada do cache", async () => {
    h.sessao = "conta-a"
    await getRecomendacaoTabCounts(ARGS)
    h.sessao = "conta-b"
    expect(await getRecomendacaoTabCounts(ARGS)).toEqual({ iaRk: 1, syn: 0, untracked: 0 })
  })

  it("sem sessão: nada, e o cache nem é consultado", async () => {
    expect(await getRecomendacaoTabCounts(ARGS)).toEqual({ iaRk: 0, syn: 0, untracked: 0 })
    expect(h.callbacks).toBe(0)
  })
})

describe("resumo de lidas e não lidas: a mesma regra", () => {
  it("conta as não lidas da conta autenticada, com cache frio e quente", async () => {
    h.sessao = "conta-a"
    const esperado = { allRead: false, hasAnyRead: true, totalUnread: 5 }
    expect(await getEvalReadSummaryCached()).toEqual(esperado)
    expect(await getEvalReadSummaryCached()).toEqual(esperado)
    expect(h.callbacks).toBe(1)
  })

  it("sem sessão: nada", async () => {
    expect(await getEvalReadSummaryCached()).toEqual({ allRead: false, hasAnyRead: false, totalUnread: 0 })
  })
})
