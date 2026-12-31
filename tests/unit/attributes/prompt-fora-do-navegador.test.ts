import { describe, expect, it } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

/**
 * 🔴 O sistema e a ferramenta congelados do avaliador de níveis (`lib/ai-evaluation/niveis/assets.generated.ts`, ~60 KB)
 * são do SERVIDOR. Até 30/12/2026 eles iam para o código do navegador: o catálogo dos 15 atributos (nomes e níveis),
 * usado por componentes cliente, era derivado em tempo de execução do texto inteiro (`atributos.ts` → `config.ts` →
 * `assets.generated.ts`). Hoje o cliente lê um catálogo GERADO só com os dados (`catalogo.generated.ts`).
 *
 * Este teste percorre os imports estáticos a partir de TODO arquivo `"use client"` rastreado pelo git (o universo é
 * derivado, não uma lista) e reprova se algum alcança um módulo que carrega o prompt.
 */

const ROOT = process.cwd()
const PROIBIDOS = new Set([
  "lib/ai-evaluation/niveis/assets.generated.ts",
  "lib/ai-evaluation/niveis/config.ts",
  "lib/attributes/definitions.ts",
])

function arquivosRastreados(): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "*.ts", "*.tsx"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && !f.startsWith("tests/") && !f.includes("node_modules") && existsSync(resolve(ROOT, f)))
}

const semComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")

function resolverImport(de: string, alvo: string): string | null {
  let base: string
  if (alvo.startsWith("@/")) base = alvo.slice(2)
  else if (alvo.startsWith(".")) base = resolve(ROOT, de, "..", alvo).slice(ROOT.length + 1)
  else return null
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (existsSync(resolve(ROOT, c)) && /\.(ts|tsx)$/.test(c)) return c
  }
  return null
}

/** Imports que vão para o bundle: estáticos e `export … from`, fora `import type` / `export type`. */
function importsEmTempoDeExecucao(arquivo: string): string[] {
  const src = semComentarios(readFileSync(resolve(ROOT, arquivo), "utf8"))
  const out: string[] = []
  const re = /^\s*(import|export)\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/gm
  for (const m of src.matchAll(re)) {
    if (m[2]) continue
    const r = resolverImport(arquivo, m[4])
    if (r) out.push(r)
  }
  for (const m of src.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) {
    const r = resolverImport(arquivo, m[1])
    if (r) out.push(r)
  }
  return out
}

function alcancaveis(inicio: string): Map<string, string> {
  const pai = new Map<string, string>([[inicio, ""]])
  const fila = [inicio]
  while (fila.length) {
    const f = fila.shift()!
    // Não vão ao navegador, e não são percorridos: módulo `server-only` (o build recusa) e arquivo `"use server"`
    // (o bundler troca as actions por chamadas remotas; os imports dele ficam no servidor).
    const texto = readFileSync(resolve(ROOT, f), "utf8")
    if (f !== inicio && (/^\s*import\s+["']server-only["']/m.test(texto) || /^\s*["']use server["']/m.test(texto))) continue
    for (const d of importsEmTempoDeExecucao(f)) {
      if (!pai.has(d)) {
        pai.set(d, f)
        fila.push(d)
      }
    }
  }
  return pai
}

function caminho(pai: Map<string, string>, fim: string): string {
  const c = [fim]
  while (pai.get(c[0])) c.unshift(pai.get(c[0])!)
  return c.join(" → ")
}

describe("o prompt congelado dos níveis não vai para o navegador", () => {
  const clientes = arquivosRastreados().filter((f) => /^\s*["']use client["']/m.test(readFileSync(resolve(ROOT, f), "utf8")))

  it(`há componentes cliente para conferir (hoje ${clientes.length})`, () => {
    expect(clientes.length).toBeGreaterThan(50)
  })

  it("nenhum arquivo \"use client\" alcança os assets, o config com o prompt ou as definições", () => {
    const vazamentos: string[] = []
    for (const c of clientes) {
      const pai = alcancaveis(c)
      for (const p of PROIBIDOS) if (pai.has(p)) vazamentos.push(caminho(pai, p))
    }
    expect(vazamentos, vazamentos.slice(0, 5).join("\n")).toEqual([])
  }, 60_000) // percorre os imports de todos os arquivos "use client" (~1–5 s; sob carga, mais)

  it("os módulos que carregam o prompt são server-only", () => {
    for (const p of PROIBIDOS) {
      const src = readFileSync(resolve(ROOT, p), "utf8")
      expect(src, `${p} sem import "server-only"`).toMatch(/^\s*import\s+["']server-only["']/m)
    }
  })
})
