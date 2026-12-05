import { describe, it, expect, vi, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { classificarResposta, MARCA_DO_PROXY } from "@/scripts/lib/smoke-respostas.mjs"

/**
 * O 502 intermitente do `/api/image-proxy` (11 e 22/11/2026) reprovava o deploy e não deixava
 * rastro: a rota não logava nada, e um 502 dela era igual a um 502 da borda do Fly. Medido em
 * 03/12/2026 contra produção, SEM nova tentativa: 1.000 pedidos (8 e 40 em paralelo), zero 5xx —
 * o erro não se reproduz. Então a rota passa a se EXPLICAR, e o smoke separa o que é do site de
 * origem do que é do app.
 */

vi.mock("@/lib/external/blocked-covers", () => ({ recordCoverHostResult: vi.fn() }))

import { GET } from "@/app/api/image-proxy/route"

const CAPA = "https://uploads.mangadex.org/covers/x/capa.jpg"
const pedir = () => GET(new NextRequest(`http://localhost/api/image-proxy?url=${encodeURIComponent(CAPA)}`))
const imagem = () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpeg" } })

afterEach(() => vi.restoreAllMocks())

describe("a rota do proxy", () => {
  it("erro de REDE na 1ª tentativa ⇒ tenta de novo e serve a capa", async () => {
    const f = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }))
      .mockResolvedValueOnce(imagem())
    const r = await pedir()
    expect(r.status).toBe(200)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it("rede falhou duas vezes ⇒ 502 MARCADO e o motivo no log", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: { code: "ETIMEDOUT" } }))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await pedir()
    expect(r.status).toBe(502)
    expect(r.headers.get(MARCA_DO_PROXY)).toBe("busca-falhou")
    expect(log.mock.calls.some(([m]) => String(m).includes("host=uploads.mangadex.org") && String(m).includes("ETIMEDOUT"))).toBe(true)
  })

  it("o site respondeu 503 ⇒ repassa o status, marcado, sem nova tentativa", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("x", { status: 503 }))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await pedir()
    expect(r.status).toBe(503)
    expect(r.headers.get(MARCA_DO_PROXY)).toBe("origem-503")
    expect(f).toHaveBeenCalledTimes(1)
  })

  it("🔴 403 do site responde NA HORA, mesmo com o corpo da origem que nunca termina", async () => {
    // O corpo da origem num `tee` (o cache de fetch do Next): cancelar só termina quando a outra
    // ponta termina. Em 04/12/2026, esperar esse cancelamento prendeu a resposta por 70 s+.
    const nuncaTermina = new ReadableStream({ start() {} })
    const [pontaDaRota] = nuncaTermina.tee()
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(pontaDaRota, { status: 403 }))
    const r = await Promise.race([
      pedir(),
      new Promise<"travou">((ok) => setTimeout(() => ok("travou"), 1000)),
    ])
    expect(r).not.toBe("travou")
    expect((r as Response).status).toBe(403)
  })

  it("403 do site (o caso comum) ⇒ marcado e SEM log", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("x", { status: 403 }))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await pedir()
    expect(r.status).toBe(403)
    expect(log).not.toHaveBeenCalled()
  })

  it("a marca do smoke é o MESMO cabeçalho que a rota põe", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("x", { status: 502 }))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await pedir()
    expect(r.headers.get(MARCA_DO_PROXY)).not.toBeNull()
  })
})

describe("o que o smoke de navegador faz com cada resposta", () => {
  it("5xx do app reprova", () => {
    expect(classificarResposta({ status: 500, pathname: "/_next/static/chunks/x.js", marca: null })).toBe("reprova")
    expect(classificarResposta({ status: 502, pathname: "/catalog", marca: null })).toBe("reprova")
  })

  it("5xx do proxy MARCADO é o site de origem: ruído, não reprova", () => {
    expect(classificarResposta({ status: 502, pathname: "/api/image-proxy", marca: "busca-falhou" })).toBe("ruido")
  })

  it("🔴 5xx do proxy SEM a marca reprova: é a rota estourando ou a borda do Fly", () => {
    expect(classificarResposta({ status: 502, pathname: "/api/image-proxy", marca: null })).toBe("reprova")
    expect(classificarResposta({ status: 500, pathname: "/api/image-proxy", marca: undefined })).toBe("reprova")
  })

  it("a marca só vale no proxy: noutra rota, 5xx reprova mesmo marcado", () => {
    expect(classificarResposta({ status: 502, pathname: "/api/health", marca: "busca-falhou" })).toBe("reprova")
  })

  it("4xx não é decidido aqui (é o piso de ruído, contado pelo console)", () => {
    expect(classificarResposta({ status: 403, pathname: "/api/image-proxy", marca: "origem-403" })).toBe("ok")
  })
})
