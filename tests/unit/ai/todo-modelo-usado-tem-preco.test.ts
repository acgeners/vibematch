import { describe, it, expect } from "vitest"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { computeCostUsd, priceForModel } from "@/lib/ai/pricing"
import { NIVEIS_MODELO, NIVEIS_PRECO_POR_MTOK } from "@/lib/ai-evaluation/niveis/publico"

/**
 * CUS-01 (31/12/2026): o modelo dos atributos em níveis (`claude-opus-5-5`) não estava em `pricing-data.json`.
 * `computeCostUsd` devolvia zero com `pricing_source: "unknown@claude-opus-5-5"` e as 30 chamadas do app
 * entraram no log com custo zero, sem erro. O saldo exibido (informado − soma do log) ficou otimista e o
 * alerta de saldo negativo, que é o freio de gasto do app, podia não disparar.
 *
 * Nada acusou porque o único acoplamento entre modelo e preço era `ACTIVE_MODELS`, e o modelo dos níveis
 * mora em outro arquivo. Este teste DERIVA do código todo modelo citado, em vez de listar os de hoje:
 * o próximo modelo novo reprova no dia em que entra, não no dia em que alguém olha o saldo.
 */

const RAIZ = process.cwd()

function fontesRastreadas(): string[] {
  const saida = execFileSync("git", ["ls-files", "lib", "server", "app", "components", "scripts"], {
    cwd: RAIZ,
    encoding: "utf8",
  })
  return saida
    .split("\n")
    .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f))
    .filter((f) => !f.includes("/__tests__/") && !/\.test\.(ts|tsx)$/.test(f))
}

/** Linhas de comentário não chamam a API: um modelo citado em prosa não precisa de preço. */
function semComentarios(texto: string): string {
  return texto
    .split("\n")
    .filter((l) => {
      const t = l.trim()
      return !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*")
    })
    .join("\n")
}

function modelosCitados(texto: string): string[] {
  return [...new Set([...semComentarios(texto).matchAll(/["'`](claude-[a-z0-9-]+)["'`]/g)].map((m) => m[1]))]
}

describe("todo modelo usado no código tem preço vigente", () => {
  it("a varredura acha modelos (senão passaria por vacuidade)", () => {
    const todos = new Set(fontesRastreadas().flatMap((f) => modelosCitados(readFileSync(join(RAIZ, f), "utf8"))))
    expect(todos.size).toBeGreaterThanOrEqual(3)
    expect(todos.has(NIVEIS_MODELO)).toBe(true)
  })

  it("cada modelo citado em lib/, server/, app/, components/ e scripts/ tem preço hoje", () => {
    const semPreco: string[] = []
    for (const f of fontesRastreadas()) {
      for (const m of modelosCitados(readFileSync(join(RAIZ, f), "utf8"))) {
        if (priceForModel(m) == null) semPreco.push(`${m} (${f})`)
      }
    }
    expect(semPreco, "acrescente o modelo a lib/ai/pricing-data.json com os quatro preços por extenso").toEqual([])
  })

  it("o detector ignora comentário e pega literal de código", () => {
    expect(modelosCitados(`// usa "claude-x-9" na prosa\nconst M = "claude-y-1"`)).toEqual(["claude-y-1"])
    expect(modelosCitados(` * exemplo "claude-x-9"\n`)).toEqual([])
  })
})

describe("o preço dos níveis é o mesmo nas duas tabelas", () => {
  it("NIVEIS_PRECO_POR_MTOK (estimativa do botão) = janela vigente de NIVEIS_MODELO (custo do log)", () => {
    const p = priceForModel(NIVEIS_MODELO)
    expect(p).not.toBeNull()
    expect({
      entrada: p!.inputPerMTok,
      saida: p!.outputPerMTok,
      escritaCache: p!.cacheCreationPerMTok,
      leituraCache: p!.cacheReadPerMTok,
    }).toEqual({ ...NIVEIS_PRECO_POR_MTOK })
  })

  it("o prefixo medido em 31/12 custa o que foi medido (US$0,109 escrito, US$0,004 lido)", () => {
    const escrito = computeCostUsd(NIVEIS_MODELO, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 21_785 })
    const lido = computeCostUsd(NIVEIS_MODELO, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 21_785, cacheCreationTokens: 0 })
    expect(escrito.costCacheCreationUsd).toBeCloseTo(0.109, 3)
    expect(lido.costCacheReadUsd).toBeCloseTo(0.004, 3)
    expect(escrito.pricingSource).not.toMatch(/^unknown@/)
  })
})
