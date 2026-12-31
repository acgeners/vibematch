import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { MIN_EM_VIGOR, conferirBanco } from "@/scripts/niveis-integracao/banco-pronto-para-o-app.mjs"

/**
 * Merge e deploy são passos separados, e o código dos níveis só pode subir com o banco preparado (233 e 234
 * aplicadas, avaliações importadas). O `deploy.sh` recusa antes do `flyctl deploy`.
 */
const URL_ = "https://abcdefghijklmnopqrst.supabase.co"
type Resp = { ok: boolean; status: number; body?: unknown; range?: string }
const fake = (r: Record<string, Resp>) => (async (u: string) => {
  const chave = Object.keys(r).find((k) => u.includes(k))!
  const x = r[chave]
  return { ok: x.ok, status: x.status, json: async () => x.body, headers: { get: () => x.range ?? null } }
}) as unknown as typeof fetch
const pronto: Record<string, Resp> = {
  canonical_contract: { ok: true, status: 200, body: [{ level_prompt_versions: ["niveis-b1"], scoring_contracts: ["s9", "n15-niveis-b1-v1"] }] },
  ui_labels: { ok: true, status: 200, body: [{ tooltip_full: "… Durante a troca para os atributos em níveis, o Veredito IA fica fora dela …" }] },
  attribute_level_evaluations: { ok: true, status: 206, range: "0-0/621" },
}

describe("deploy espera o banco dos níveis", () => {
  it("pronto: nenhuma falha e a contagem em vigor", async () => {
    expect(await conferirBanco({ url: URL_, key: "k", fetchImpl: fake(pronto) })).toEqual({ falhas: [], emVigor: 621 })
  })
  it("sem a 233 (tabela e coluna ausentes): recusa", async () => {
    const r = await conferirBanco({ url: URL_, key: "k", fetchImpl: fake({ ...pronto, canonical_contract: { ok: false, status: 400 }, attribute_level_evaluations: { ok: false, status: 404 } }) })
    expect(r.falhas.join(" ")).toMatch(/migration 233/)
  })
  it("sem a 234: recusa", async () => {
    const r = await conferirBanco({ url: URL_, key: "k", fetchImpl: fake({ ...pronto, ui_labels: { ok: true, status: 200, body: [{ tooltip_full: "ajustado pelo Veredito IA quando existe" }] } }) })
    expect(r.falhas).toEqual(["migration 234: o texto da Prioridade ainda diz que o Veredito a ajusta"])
  })
  it("sem as avaliações importadas: recusa", async () => {
    const r = await conferirBanco({ url: URL_, key: "k", fetchImpl: fake({ ...pronto, attribute_level_evaluations: { ok: true, status: 206, range: "*/0" } }) })
    expect(r.falhas.join(" ")).toMatch(new RegExp(`mínimo ${MIN_EM_VIGOR}`))
  })
  it("URL local ou sem credencial: recusa sem consultar nada", async () => {
    const nunca = (async () => { throw new Error("não devia consultar") }) as unknown as typeof fetch
    expect((await conferirBanco({ url: "http://127.0.0.1:55421", key: "k", fetchImpl: nunca })).falhas[0]).toMatch(/não é a de um projeto/)
    expect((await conferirBanco({ url: "", key: "", fetchImpl: nunca })).falhas[0]).toMatch(/faltam/)
  })
  it("o deploy.sh roda a checagem do código publicado ($WT) ANTES do flyctl deploy", () => {
    const sh = readFileSync(resolve(process.cwd(), "scripts/deploy.sh"), "utf8")
    const checagem = sh.indexOf('"$WT/scripts/niveis-integracao/banco-pronto-para-o-app.mjs"')
    expect(checagem).toBeGreaterThan(sh.indexOf("git worktree add"))
    expect(checagem).toBeLessThan(sh.indexOf("flyctl deploy --app"))
  })
})
