import { describe, it, expect, vi, beforeEach } from "vitest"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * Sem sessão, `getCurrentUserId()` cai na conta principal por desenho: o recálculo em segundo plano precisa disso.
 * As TELAS não podem usar esse caminho. Preferências e perfil de gosto chegam a elas pelas leituras de QUEM ESTÁ
 * VENDO, que sem sessão devolvem vazio; as funções antigas ficam para quem roda sem sessão de propósito.
 */

vi.mock("server-only", () => ({}))

const h = vi.hoisted(() => ({ sessao: null as string | null, bancoTocado: 0 }))

vi.mock("@/server/queries/current-user", () => ({
  getSessionUserId: async () => h.sessao,
  getCurrentUserId: async () => {
    throw new Error("o fallback para a conta principal foi usado")
  },
}))
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.bancoTocado++
    throw new Error("sem sessão, a leitura não pode chegar ao banco")
  },
}))
vi.mock("@/server/queries/tags", () => ({ getAllTags: async () => [], getAllTagsUncached: async () => [] }))

import { getViewerDeclaredTagPreferences, getViewerTagPreferenceRows } from "@/server/queries/tag-preferences"
import { loadViewerTasteProfile } from "@/lib/ai-recommendation/taste-profile"

beforeEach(() => {
  h.sessao = null
  h.bancoTocado = 0
})

describe("as leituras de quem está vendo: sem sessão, nada", () => {
  it("preferências declaradas, linhas de preferência e perfil voltam vazios sem tocar o banco", async () => {
    expect(await getViewerDeclaredTagPreferences()).toEqual([])
    expect(await getViewerTagPreferenceRows()).toEqual([])
    expect(await loadViewerTasteProfile()).toBeNull()
    expect(h.bancoTocado).toBe(0)
  })
})

// ── Arquitetura: nenhuma tela lê preferência ou perfil sem dizer de quem ──────────────────────────────────────────

const RAIZ = process.cwd()

/** As telas (tudo em app/) e os dois módulos de servidor que elas chamam para pintar obra e comparador. */
function alvos(): string[] {
  const app = execFileSync("git", ["ls-files", "app"], { cwd: RAIZ, encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.(ts|tsx)$/.test(f))
  return [...app, "server/actions/compare.ts", "server/queries/criterion-prefs.ts"]
}

function semComentarios(t: string): string {
  return t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
}

/** Chamadas que resolvem a conta pelo fallback: sem argumento de usuário. */
function violacoes(texto: string): string[] {
  const t = semComentarios(texto)
  const out: string[] = []
  for (const m of t.matchAll(/\bloadCurrentTasteProfile\(\s*\)/g)) out.push(m[0])
  for (const m of t.matchAll(/\bgetTagPreferenceRows\(\s*[^,)]*\)/g)) out.push(m[0])
  for (const m of t.matchAll(/\bgetDeclaredTagPreferences\(([^)]*)\)/g)) if (!/userId/.test(m[1])) out.push(m[0])
  return out
}

describe("nenhuma tela lê preferência ou perfil pelo fallback", () => {
  it("a varredura acha arquivos (senão passaria por vacuidade)", () => {
    expect(alvos().length).toBeGreaterThan(20)
  })

  it("app/, o comparador e as faixas ideais usam as leituras de quem está vendo (ou passam o userId)", () => {
    const achados: string[] = []
    for (const f of alvos()) {
      for (const v of violacoes(readFileSync(join(RAIZ, f), "utf8"))) achados.push(`${f}: ${v}`)
    }
    expect(achados, "use getViewerDeclaredTagPreferences / getViewerTagPreferenceRows / loadViewerTasteProfile").toEqual([])
  })

  it("o detector pega as três formas do fallback e aceita a chamada com userId", () => {
    expect(violacoes(`const a = loadCurrentTasteProfile()`)).toHaveLength(1)
    expect(violacoes(`getTagPreferenceRows()`)).toHaveLength(1)
    expect(violacoes(`getTagPreferenceRows(sb)`)).toHaveLength(1)
    expect(violacoes(`getDeclaredTagPreferences(configClient)`)).toHaveLength(1)
    expect(violacoes(`getDeclaredTagPreferences(undefined, { userId })`)).toEqual([])
    expect(violacoes(`loadCurrentTasteProfile(userId)`)).toEqual([])
    expect(violacoes(`getTagPreferenceRows(sb, userId)`)).toEqual([])
  })
})

// ── Telas usam a conta da sessão; "Suas notas de IA" exige login ─────────────────────────────────────────────────

describe("nenhuma tela resolve a conta pelo fallback", () => {
  it("nenhum arquivo de app/ chama getCurrentUserId() (as telas usam a sessão)", () => {
    const achados = alvos()
      .filter((f) => f.startsWith("app/"))
      .filter((f) => /\bgetCurrentUserId\s*\(/.test(semComentarios(readFileSync(join(RAIZ, f), "utf8"))))
    expect(achados, "use getSessionUserId(): sem sessão, a tela não tem conta (nunca a principal)").toEqual([])
  })

  it("/my-ai-scores está entre as rotas que exigem sessão no middleware", () => {
    const mw = readFileSync(join(RAIZ, "middleware.ts"), "utf8")
    const lista = mw.match(/const SIGNED_IN_PREFIXES = \[([^\]]*)\]/)
    expect(lista, "SIGNED_IN_PREFIXES não encontrado no middleware.ts").not.toBeNull()
    expect(lista![1]).toContain('"/my-ai-scores"')
  })
})
