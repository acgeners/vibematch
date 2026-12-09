// @vitest-environment node
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  COMIX_HOST,
  COMIX_OFFICIAL_HOSTS,
  COMIX_ORIGIN,
  comixWorkUrl,
  isComixDomainListPage,
  withCurrentComixOrigin,
} from "@/lib/external/comix-domain"
import { extractComixHid } from "@/lib/external/comix-hid"
import { continueReadingUrl } from "@/lib/reading/read-url"

// Em 12/2026 o comix.to virou só a página "Official Domains": a inicial e TODO caminho
// (/title/{hid}, /api/v1/*) passaram a devolver a lista dos domínios que funcionam, com 404 nos
// caminhos. O site, o hid e a API seguem iguais em comix.li, comix.st e comix.ws (medido em 09/12).

const raiz = process.cwd()

/** Os dois trechos da página real que a identificam (comix.to, 09/12/2026, linhas 325 e 333). */
const LISTA_DE_DOMINIOS = `<!DOCTYPE html><html lang="en"><head><title>Comix - Read Comics online for free</title></head><body>
    <span class="topnav__tag mono"><span class="beacon" aria-hidden="true"></span>Official Domains</span>
      <h1 class="hero__title" id="hero-title">Always find <em>Comix</em>, wherever it moves.</h1>
</body></html>`

/** O 404 de verdade do site (comix.li, obra inexistente, 09/12/2026). */
const OBRA_INEXISTENTE = `<!DOCTYPE html><html><head><title>404 — No query results for model [App\\Models\\Manga] zz9q1</title></head><body>404</body></html>`

const pagina = (body: string, status: number) =>
  new Response(body, { status, headers: { "content-type": "text/html" } })

describe("a página de lista de domínios é reconhecida — e só ela", () => {
  it("a lista de domínios é reconhecida", () => {
    expect(isComixDomainListPage(LISTA_DE_DOMINIOS)).toBe(true)
  })

  it("o 404 do site (obra inexistente) e a página de uma obra NÃO são a lista", () => {
    expect(isComixDomainListPage(OBRA_INEXISTENTE)).toBe(false)
    const obra = readFileSync(join(raiz, "tests/fixtures/cloudflare/comix-detail-ok.html"), "utf8")
    expect(isComixDomainListPage(obra)).toBe(false)
  })
})

describe("🔴 domínio aposentado NÃO marca o código como morto", () => {
  beforeEach(() => {
    // Sem bypass: o que se confere é a leitura do fetch direto.
    vi.stubEnv("COMIX_RENDER_URL", "")
    vi.stubEnv("FLARESOLVERR_URL", "")
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("a lista de domínios com 404 vira 'indisponível', nunca 'não existe'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => pagina(LISTA_DE_DOMINIOS, 404)))
    const { fetchComixByIdOutcome } = await import("@/lib/external/comix")
    const out = await fetchComixByIdOutcome("rdx28")
    // linkStatus "not_found" gravaria `not_found_external_id` (migration 222) em TODO vínculo
    // da Comix na primeira checagem de capítulos depois da mudança de domínio.
    expect(out.linkStatus).toBeNull()
    expect(out.unavailable).toBe("domain_moved")
  })

  it("contraprova: o 404 de verdade do site segue marcando o código como morto", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => pagina(OBRA_INEXISTENTE, 404)))
    const { fetchComixByIdOutcome } = await import("@/lib/external/comix")
    const out = await fetchComixByIdOutcome("zz9q1")
    expect(out.linkStatus).toBe("not_found")
  })

  it("a coleta de reviews LANÇA com o motivo, em vez de afirmar 'a obra não existe'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => pagina(LISTA_DE_DOMINIOS, 404)))
    const { collectComixReviews } = await import("@/lib/external/comix")
    await expect(collectComixReviews("rdx28")).rejects.toMatchObject({
      name: "ComixUnavailableError",
      reason: "domain_moved",
    })
  })

  it("a API de comentários com a lista de domínios também LANÇA (a página da obra respondeu)", async () => {
    const obra = readFileSync(join(raiz, "tests/fixtures/cloudflare/comix-detail-ok.html"), "utf8")
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/api/v1/") ? pagina(LISTA_DE_DOMINIOS, 404) : pagina(obra, 200),
      ),
    )
    const { collectComixReviews } = await import("@/lib/external/comix")
    await expect(collectComixReviews("003kd")).rejects.toMatchObject({ reason: "domain_moved" })
  })

  it("o fetch vai para o domínio de hoje", async () => {
    const fetchSpy = vi.fn(async () => pagina(OBRA_INEXISTENTE, 404))
    vi.stubGlobal("fetch", fetchSpy)
    const { fetchComixByIdOutcome } = await import("@/lib/external/comix")
    await fetchComixByIdOutcome("rdx28")
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toBe(comixWorkUrl("rdx28"))
    expect(comixWorkUrl("rdx28")).toBe(`${COMIX_ORIGIN}/title/rdx28`)
  })
})

describe("o hid sai da URL de qualquer domínio da Comix", () => {
  it.each([...COMIX_OFFICIAL_HOSTS, "comix.xyz"])("%s", (host) => {
    expect(extractComixHid(`https://${host}/title/rdx28-my-brothers-friend-cant-be-this-big`)).toBe("rdx28")
    expect(extractComixHid(`${host}/title/003kd-jinx`)).toBe("003kd")
  })

  it("URL de outra fonte com /title/ não vira hid", () => {
    expect(extractComixHid("https://mangadex.org/title/a96676e5-8ae2-425e-b549-7f15dd34a6d8/x")).toBeNull()
  })
})

describe("o link GRAVADO com o domínio antigo abre a obra, não a lista de domínios", () => {
  it("comix.to/title/… é trocado pelo domínio de hoje (caminho, busca e âncora intactos)", () => {
    expect(withCurrentComixOrigin("https://comix.to/title/9dyr?x=1#c")).toBe(`${COMIX_ORIGIN}/title/9dyr?x=1#c`)
  })

  it("o que não é o site da Comix passa intacto — inclusive o CDN antigo de capas", () => {
    for (const url of [
      "https://static.comix.to/ed64/i/4/82/6a2b4d7827554.jpg",
      "https://www.mangago.me/read-manga/obra/",
      `${COMIX_ORIGIN}/title/9dyr`,
      "não é url",
    ]) {
      expect(withCurrentComixOrigin(url)).toBe(url)
    }
    expect(withCurrentComixOrigin(null)).toBeNull()
  })

  it("o card da /reading usa o link gravado já com o domínio de hoje", () => {
    expect(
      continueReadingUrl({ checkedUrl: null, savedUrl: "https://comix.to/title/9dyr", comixHid: "9dyr", comixUrl: comixWorkUrl }),
    ).toBe(`${COMIX_ORIGIN}/title/9dyr`)
    expect(
      continueReadingUrl({ checkedUrl: null, savedUrl: null, comixHid: "9dyr", comixUrl: comixWorkUrl }),
    ).toBe(`${COMIX_ORIGIN}/title/9dyr`)
  })
})

// ---- O domínio tem UM dono -------------------------------------------------------------------

const semComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")

/** Domínio do SITE escrito à mão (o CDN `static.comix.to` fica de fora: tem caminhos próprios). */
const DOMINIO_DO_SITE = /(?<![\w.-])comix\.(?:to|li|st|ws)\b/

/**
 * Quem não pode importar o dono e por isso o repete — cada um conferido abaixo contra ele:
 * o sidecar é um pacote separado, e o `.mjs` roda no Node sem TypeScript.
 */
const REPETEM_CONFERIDOS = new Set([
  "lib/external/comix-domain.ts",
  "services/comix-render/src/config.ts",
  "scripts/resolve-comix-hids.mjs",
])

describe("o domínio da Comix tem um dono só", () => {
  const arquivos = execFileSync(
    "git",
    ["ls-files", "lib", "server", "app", "components", "scripts", "services/comix-render/src"],
    { cwd: raiz, encoding: "utf8" },
  )
    .split("\n")
    .filter((f) => /\.(tsx?|mjs|js)$/.test(f))

  it(`nenhum código escreve o domínio do site à mão fora do dono (${REPETEM_CONFERIDOS.size - 1} cópias conferidas)`, () => {
    expect(arquivos.length).toBeGreaterThan(100)
    const fora = arquivos.filter(
      (f) => !REPETEM_CONFERIDOS.has(f) && DOMINIO_DO_SITE.test(semComentarios(readFileSync(join(raiz, f), "utf8"))),
    )
    expect(fora).toEqual([])
  })

  it("o sidecar abre o mesmo domínio e aceita todos os oficiais", () => {
    const src = readFileSync(join(raiz, "services/comix-render/src/config.ts"), "utf8")
    expect(src).toMatch(new RegExp(`origin: process\\.env\\.COMIX_ORIGIN\\?\\.trim\\(\\) \\|\\| "${COMIX_ORIGIN.replace(/\./g, "\\.")}"`))
    for (const host of COMIX_OFFICIAL_HOSTS) expect(src).toContain(`"${host}",`)
  })

  it("o resolvedor em lote (.mjs) abre o mesmo domínio", () => {
    const src = semComentarios(readFileSync(join(raiz, "scripts/resolve-comix-hids.mjs"), "utf8"))
    const abre = [...src.matchAll(/goto\("(https:\/\/comix\.[a-z]+)\/"/g)].map((m) => m[1])
    expect(abre).toEqual([COMIX_ORIGIN])
  })

  it("o host do dono é um dos oficiais", () => {
    expect(COMIX_OFFICIAL_HOSTS).toContain(COMIX_HOST)
  })
})
