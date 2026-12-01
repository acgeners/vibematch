import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  APP_DE_PRODUCAO,
  limparCacheDeSondagem,
  naoCarrega,
  pedidoDeCapa,
  sondarCapa,
} from "@/lib/server/covers/cover-liveness"
import { PROXIED_COVER_HOSTS } from "@/lib/image-proxy"

/**
 * Dois casos que este teste existe pra impedir:
 *
 * 1. 17/08/2026: o `repick-dead-covers` acusou 98 capas do MangaDex como mortas. O que caiu
 *    foi o DNS local. Falha de transporte não pode virar veredito sobre a capa.
 * 2. 30/11/2026: perguntando DIRETO do Mac, com cabeçalho próprio, a sonda via a Comix viva
 *    (ela só bloqueia o IP do Fly) e ~116 capas do MangaDex mortas (ele só recusa aquele
 *    cabeçalho) — o inverso do que o leitor via. Host proxied tem que ser perguntado ao
 *    proxy do app, que é por onde a tela o busca.
 */

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])
const HTML = new TextEncoder().encode("<!doctype html><html>bloq")

function respostaCom(bytes: Uint8Array, status = 200, texto = ""): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => texto,
    body: {
      getReader: () => ({
        read: async () => ({ value: bytes, done: false }),
        cancel: async () => {},
      }),
      cancel: async () => {},
    },
  } as unknown as Response
}

const DIRETO = "https://cdn.exemplo/capa.jpg"
const UM_HOST_PROXIED = [...PROXIED_COVER_HOSTS][0]
const PROXIED = `https://${UM_HOST_PROXIED}/covers/x.jpg`

describe("sondarCapa: quatro estados", () => {
  beforeEach(() => limparCacheDeSondagem())
  afterEach(() => vi.unstubAllGlobals())

  it("bytes de imagem ⇒ viva", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(JPEG)))
    await expect(sondarCapa("https://cdn.exemplo/a.jpg")).resolves.toBe("viva")
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(PNG)))
    await expect(sondarCapa("https://cdn.exemplo/b.png")).resolves.toBe("viva")
  })

  it("404 e 410 ⇒ morta (o host disse que a capa não existe)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 404)))
    await expect(sondarCapa("https://cdn.exemplo/some.jpg")).resolves.toBe("morta")
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 410)))
    await expect(sondarCapa("https://cdn.exemplo/foi.jpg")).resolves.toBe("morta")
  })

  /**
   * 🔴 O que impede arquivar capa que volta: o Anime-Planet passou a dar 403 (Cloudflare) e a
   * Comix já deu 403 e voltou. "O site recusou" é bloqueio, não link quebrado.
   */
  it("403 e 429 ⇒ bloqueada, NUNCA morta", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 403)))
    const r403 = await sondarCapa("https://cdn.exemplo/cf.jpg")
    expect(r403).toBe("bloqueada")
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 429)))
    await expect(sondarCapa("https://cdn.exemplo/limite.jpg")).resolves.toBe("bloqueada")
  })

  it("200 com corpo que não é imagem ⇒ bloqueada (o desafio do Cloudflare vem assim)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML)))
    await expect(sondarCapa("https://cdn.exemplo/x.jpg")).resolves.toBe("bloqueada")
  })

  it("morta e bloqueada não carregam; viva e indeterminada não autorizam troca", () => {
    expect(naoCarrega("morta")).toBe(true)
    expect(naoCarrega("bloqueada")).toBe(true)
    expect(naoCarrega("viva")).toBe(false)
    expect(naoCarrega("indeterminada")).toBe(false)
  })

  /**
   * 🔴 O caso central de 08/2026. `ENOTFOUND` é o erro exato daquele dia.
   */
  it("falha de DNS ⇒ indeterminada, NUNCA morta", async () => {
    const erro = Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } })
    const f = vi.fn(async () => {
      throw erro
    })
    vi.stubGlobal("fetch", f)
    const r = await sondarCapa(DIRETO)
    expect(r).toBe("indeterminada")
    // Duas tentativas: a 1ª cobre o soluço isolado, e só a 2ª conclui.
    expect(f).toHaveBeenCalledTimes(2)
  })

  it("timeout/abort ⇒ indeterminada", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" })
      }),
    )
    await expect(sondarCapa("https://lento.exemplo/a.jpg")).resolves.toBe("indeterminada")
  })

  it("5xx ⇒ indeterminada, depois de tentar de novo", async () => {
    const f = vi.fn(async () => respostaCom(HTML, 503))
    vi.stubGlobal("fetch", f)
    await expect(sondarCapa("https://cdn.exemplo/fora.jpg")).resolves.toBe("indeterminada")
    expect(f).toHaveBeenCalledTimes(2)
  })

  it("soluço isolado na 1ª tentativa não condena a capa", async () => {
    let n = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n++
        if (n === 1) throw new Error("ECONNRESET")
        return respostaCom(JPEG)
      }),
    )
    await expect(sondarCapa("https://cdn.exemplo/retry.jpg")).resolves.toBe("viva")
  })

  it("rede caída, 403 e 404 são três estados diferentes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ENOTFOUND")
      }),
    )
    const rede = await sondarCapa("https://a.exemplo/1.jpg")
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 404)))
    const quatroCemQuatro = await sondarCapa("https://a.exemplo/2.jpg")
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 403)))
    const quatroCemTres = await sondarCapa("https://a.exemplo/3.jpg")
    expect(new Set([rede, quatroCemQuatro, quatroCemTres]).size).toBe(3)
  })
})

describe("sondarCapa: pergunta pelo mesmo caminho que a tela usa", () => {
  beforeEach(() => limparCacheDeSondagem())
  afterEach(() => vi.unstubAllGlobals())

  it("TODO host proxied é perguntado ao proxy do app, nunca direto", () => {
    for (const host of PROXIED_COVER_HOSTS) {
      const capa = `https://${host}/c.jpg`
      const p = pedidoDeCapa(capa)
      expect(p.viaProxy).toBe(true)
      expect(p.url).toBe(`${APP_DE_PRODUCAO}/api/image-proxy?url=${encodeURIComponent(capa)}`)
      // O cabeçalho do host quem decide é o proxy (`cover-host-policy.ts`): uma 2ª cópia
      // aqui foi o que fez o MangaDex parecer morto.
      expect(p.headers["user-agent"]).toBeUndefined()
    }
  })

  it("host proxied que o proxy entrega ⇒ viva (o falso 'morto' do MangaDex)", async () => {
    const pedidos: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        pedidos.push(String(url))
        return respostaCom(JPEG)
      }),
    )
    await expect(sondarCapa(PROXIED)).resolves.toBe("viva")
    expect(pedidos[0]).toContain("/api/image-proxy?url=")
  })

  it("host direto vai como navegador: UA de Chrome e Referer do app", () => {
    const p = pedidoDeCapa(DIRETO)
    expect(p.viaProxy).toBe(false)
    expect(p.url).toBe(DIRETO)
    expect(p.headers["user-agent"]).toMatch(/Chrome\//)
    expect(p.headers.referer).toBe(`${APP_DE_PRODUCAO}/`)
  })

  it("--app troca o servidor perguntado", () => {
    expect(pedidoDeCapa(PROXIED, "http://localhost:3001").url).toMatch(
      /^http:\/\/localhost:3001\/api\/image-proxy\?url=/,
    )
  })

  /**
   * Um 400 do PRÓPRIO proxy (host fora da lista dele) quer dizer que o script e o app no ar
   * discordam sobre a lista — não fala nada da capa. Tratá-lo como bloqueio trocaria a
   * principal de todas as obras daquele host.
   */
  it("400 do próprio proxy ⇒ indeterminada; 400 do host, repassado ⇒ bloqueada", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 400, "Unsupported image host")))
    await expect(sondarCapa(PROXIED)).resolves.toBe("indeterminada")
    limparCacheDeSondagem()
    vi.stubGlobal("fetch", vi.fn(async () => respostaCom(HTML, 400, "Image unavailable")))
    await expect(sondarCapa(PROXIED)).resolves.toBe("bloqueada")
  })
})
