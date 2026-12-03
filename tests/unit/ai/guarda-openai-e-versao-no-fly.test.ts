import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"

/**
 * Duas lacunas da mesma família — "de onde veio esta chamada paga, e ela podia acontecer?":
 *
 * 1. A chamada de embeddings da OpenAI fazia `fetch` direto, sem a guarda de código canônico que
 *    toda chamada à Anthropic já passava. Era a única chamada paga que escapava.
 * 2. No Fly a proveniência saía com `sha: null` sempre: a imagem não tem `.git`, e nada passava o
 *    commit para dentro dela. Uma chamada de produção não dizia de qual código veio.
 */

const estado = vi.hoisted(() => ({ probe: null as null | (() => unknown) }))

vi.mock("server-only", () => ({}))
vi.mock("@/lib/ai/code-provenance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/code-provenance")>()
  return {
    ...actual,
    probeGit: (cwd?: string) => (estado.probe ? estado.probe() : actual.probeGit(cwd)),
  }
})

import { decidePaidCloudCall, decideRecalcCloudRun, readFlyBuild } from "@/lib/ai/code-provenance"
import type { GitProbe } from "@/lib/ai/code-provenance"
import { PaidCallBlockedError } from "@/lib/ai/paid-call-guard"
import { PaidCallBlockedError as ReexportadoDoCliente } from "@/lib/ai/anthropic-client"
import { embedTexts } from "@/lib/ml/embeddings"
import { classifyEmbeddingError, isAccountWideFailure, describeEmbeddingFailure } from "@/lib/ml/embedding-failure"

const SHA = "c".repeat(40)
const naoCanonico: GitProbe = { ok: true, sha: SHA, branch: "exp", dirtyTracked: true, inOriginMain: false, atOriginMain: false }
const canonico: GitProbe = { ok: true, sha: SHA, branch: "main", dirtyTracked: false, inOriginMain: true, atOriginMain: true }

const envAntes = { ...process.env }
beforeEach(() => {
  estado.probe = null
  delete process.env.FLY_APP_NAME
  delete process.env.PAID_CLOUD_NONCANONICAL_REASON
  delete process.env.GIT_SHA
  delete process.env.FLY_IMAGE_REF
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abcdefgh.supabase.co"
  process.env.OPENAI_API_KEY = "sk-teste"
})
afterEach(() => {
  process.env = { ...envAntes }
  vi.restoreAllMocks()
})

describe("1 · embeddings passam pela guarda de chamada paga", () => {
  it("🔴 código não canônico + nuvem ⇒ recusa ANTES do fetch: nada cobrado", async () => {
    estado.probe = () => naoCanonico
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    await expect(embedTexts(["uma sinopse"])).rejects.toBeInstanceOf(PaidCallBlockedError)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("código canônico ⇒ chama a OpenAI", async () => {
    estado.probe = () => canonico
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ data: [{ embedding: new Array(1536).fill(0), index: 0 }], model: "m", usage: { prompt_tokens: 3, total_tokens: 3 } }),
        { status: 200 },
      ),
    )
    const r = await embedTexts(["uma sinopse"])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(r.tokensUsed).toBe(3)
  })

  it("lista vazia não consulta a guarda nem a rede", async () => {
    estado.probe = () => {
      throw new Error("não devia ler o git")
    }
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    await expect(embedTexts([])).resolves.toEqual({ vectors: [], tokensUsed: 0 })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("a recusa vira motivo da CONTA inteira, com o texto da guarda na tela", () => {
    const erro = new PaidCallBlockedError("Chamada paga RECUSADA antes do provider: …")
    const c = classifyEmbeddingError(erro)
    expect(c.kind).toBe("codigo_nao_canonico")
    // Para o lote: a próxima obra seria recusada igual.
    expect(isAccountWideFailure(c.kind)).toBe(true)
    expect(describeEmbeddingFailure(c)).toBe(erro.message)
  })

  it("o cliente da Anthropic segue exportando a MESMA classe (quem importava de lá não quebra)", () => {
    expect(ReexportadoDoCliente).toBe(PaidCallBlockedError)
  })

  it("arquitetura: a guarda vem antes do fetch e fora de try/catch, em todo arquivo que chama a OpenAI", () => {
    const semComentarios = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
    const src = semComentarios(readFileSync("lib/ml/embeddings.ts", "utf8"))
    const corpo = src.slice(src.indexOf("export async function embedTexts"))
    const guarda = corpo.indexOf("assertPaidCallAllowed()")
    expect(guarda).toBeGreaterThan(-1)
    expect(guarda).toBeLessThan(corpo.indexOf("callOpenAIBatch("))
    expect(src).not.toMatch(/try\s*\{\s*[^}]*assertPaidCallAllowed|assertPaidCallAllowed\(\)\s*\.catch/)
  })
})

describe("2 · a versão do app no Fly", () => {
  it("readFlyBuild lê o commit e a imagem; texto fora do formato vira null", () => {
    expect(readFlyBuild({ GIT_SHA: SHA, FLY_IMAGE_REF: "registry.fly.io/satoria:deployment-01ABC" })).toEqual({
      sha: SHA,
      image: "registry.fly.io/satoria:deployment-01ABC",
    })
    expect(readFlyBuild({ GIT_SHA: "  " + SHA.toUpperCase() + "\n" }).sha).toBe(SHA)
    expect(readFlyBuild({ GIT_SHA: "" })).toEqual({ sha: null, image: null })
    expect(readFlyBuild({ GIT_SHA: "não é um sha" }).sha).toBeNull()
    expect(readFlyBuild({}).sha).toBeNull()
  })

  it("no Fly, a chamada paga registra commit e imagem — e segue sem afirmar `canonical`", () => {
    const d = decidePaidCloudCall({
      onFly: true,
      localDb: false,
      git: null,
      override: null,
      flyBuild: { sha: SHA, image: "registry.fly.io/satoria:deployment-01ABC" },
    })
    expect(d).toMatchObject({ allow: true, basis: "fly" })
    expect(d.provenance).toMatchObject({ runtime: "fly", sha: SHA, image: "registry.fly.io/satoria:deployment-01ABC", canonical: null })
  })

  it("sem o build (flyctl deploy direto) ⇒ sha null: é a verdade, ninguém sabe o que subiu", () => {
    const d = decidePaidCloudCall({ onFly: true, localDb: false, git: null, override: null, flyBuild: { sha: null, image: null } })
    expect(d.provenance.sha).toBeNull()
    expect(d.provenance).not.toHaveProperty("image")
  })

  it("o recálculo registra o mesmo build", () => {
    const d = decideRecalcCloudRun({ onFly: true, localDb: false, git: null, override: null, flyBuild: { sha: SHA, image: null } })
    expect(d.provenance).toMatchObject({ runtime: "fly", sha: SHA })
  })

  it("fora do Fly o build NÃO é lido: o commit vem do git, como antes", () => {
    const d = decidePaidCloudCall({ onFly: false, localDb: false, git: canonico, override: null, flyBuild: { sha: "d".repeat(40), image: "x" } })
    expect(d.provenance).toMatchObject({ runtime: "local", sha: SHA })
    expect(d.provenance).not.toHaveProperty("image")
  })

  it("o deploy passa o commit ao build, a imagem o grava, e o smoke confere o que está no ar", () => {
    const deploy = readFileSync("scripts/deploy.sh", "utf8")
    expect(deploy).toMatch(/flyctl deploy --app "\$APP" --build-arg GIT_SHA="\$TARGET_SHA"/)
    expect(deploy).toMatch(/TARGET_SHA="\$\(git -C "\$WT" rev-parse HEAD\)"/)
    expect(deploy).toMatch(/smoke-producao\.mjs" --base="https:\/\/\$APP\.fly\.dev" --sha="\$TARGET_SHA"/)

    // No estágio FINAL da imagem: um ARG declarado num estágio anterior não chega ao runtime.
    const docker = readFileSync("Dockerfile", "utf8")
    const ultimoEstagio = docker.slice(docker.lastIndexOf("\nFROM "))
    expect(ultimoEstagio).toMatch(/^ARG GIT_SHA/m)
    expect(ultimoEstagio).toMatch(/^ENV GIT_SHA=\$GIT_SHA/m)

    const smoke = readFileSync("scripts/smoke-producao.mjs", "utf8")
    expect(smoke).toMatch(/j\?\.sha === SHA/)
    const health = readFileSync("app/api/health/route.ts", "utf8")
    expect(health).toMatch(/sha: readFlyBuild\(\)\.sha/)
  })
})
