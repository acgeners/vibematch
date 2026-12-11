import { vi, describe, it, expect, afterEach, beforeAll } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"
import { dropRetiredFilterParams, RETIRED_FILTER_PARAMS } from "@/lib/ranking/retired-params"

/**
 * O filtro de arte das listas (`?art=forte|sem_fraca`) foi aposentado em 06/12/2026, mas
 * sobrevive em links antigos e nos presets salvos, que guardam a query CRUA. O painel copiava a
 * URL inteira para o rascunho: o `art` contava como filtro aplicado ("Limpar" aparecia sobre uma
 * lista sem filtro nenhum) e voltava à URL em todo "Aplicar", mesmo para quem só mexeu em outra
 * coisa. Estes testes são de RENDER de propósito: a função pura pode estar certa e o painel não a
 * chamar.
 */

vi.mock("server-only", () => ({}))

let urlAtual = ""
const nav = { replace: vi.fn(), push: vi.fn() }
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  usePathname: () => "/ranking",
  useSearchParams: () => new URLSearchParams(urlAtual),
}))
vi.mock("@/components/layout/admin-context", () => ({
  useCanWriteOwnState: () => true,
  useIsAdmin: () => true,
}))

const { RankingFilters } = await import("@/components/ranking/ranking-filters")
const { TitleFilters } = await import("@/components/titles/title-filters")

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  // Os sliders dos "Filtros avançados" do /catalog medem o próprio tamanho.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

afterEach(() => {
  cleanup()
  nav.replace.mockClear()
  urlAtual = ""
  window.localStorage.clear()
})

describe("dropRetiredFilterParams", () => {
  it("tira o `art` e mantém o resto", () => {
    expect(RETIRED_FILTER_PARAMS).toContain("art")
    expect(dropRetiredFilterParams("art=forte&min_year=2010")).toBe("min_year=2010")
    expect(dropRetiredFilterParams("art=sem_fraca")).toBe("")
  })

  it("sem parâmetro aposentado, devolve a MESMA string — sem reserializar", () => {
    // Reserializar trocaria `,` por `%2C`, e o painel acusaria diferença onde não há.
    expect(dropRetiredFilterParams("tags_any=a,b&sort=title:asc")).toBe("tags_any=a,b&sort=title:asc")
  })
})

function painelRanking(url: string, savedPresets: Array<{ id: string; name: string; query: string }> = []) {
  urlAtual = url
  render(
    <RankingFilters
      availableGenres={[]}
      availableTags={[]}
      defaultTopN={40}
      defaultSort="expected_score:desc"
      showHideAvoided
      savedPresets={savedPresets}
    />,
  )
}

function ultimaNavegacao(): URLSearchParams {
  const url = nav.replace.mock.calls.at(-1)?.[0] as string | undefined
  expect(url, "o painel não navegou").toBeTruthy()
  return new URLSearchParams(url!.split("?")[1] ?? "")
}

describe("/ranking e /favorites — o painel descarta o `art` aposentado", () => {
  it("URL só com `art` não conta como filtro: sem 'Limpar', e nada pendente para aplicar", () => {
    painelRanking("art=forte")
    expect(screen.queryByRole("button", { name: "Limpar" })).toBeNull()
    expect(screen.getByRole("button", { name: "Aplicar filtros" }).hasAttribute("disabled")).toBe(true)
  })

  it("o 'Aplicar' não reenvia o `art`, e mantém o resto da URL", () => {
    painelRanking("art=forte&min_year=2010")
    fireEvent.click(screen.getByRole("button", { name: "Fortes" }))
    fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }))
    const q = ultimaNavegacao()
    expect(q.has("art")).toBe(false)
    expect(q.get("min_year")).toBe("2010")
    expect(q.get("hide_avoided")).toBe("strong")
  })

  it("aplicar um preset salvo com `art` navega sem ele", () => {
    painelRanking("", [{ id: "p1", name: "Antigo com arte", query: "art=forte&min_year=2010" }])
    fireEvent.click(screen.getByTitle("Filtros salvos"))
    fireEvent.click(screen.getByRole("button", { name: "Antigo com arte" }))
    const q = ultimaNavegacao()
    expect(q.has("art")).toBe(false)
    expect(q.get("min_year")).toBe("2010")
  })

  it("preset salvo com `art` casa com a URL sem ele — o `art` não faz parte do filtro", () => {
    painelRanking("min_year=2010", [{ id: "p1", name: "Antigo com arte", query: "art=forte&min_year=2010" }])
    expect(screen.getByTitle("Filtro salvo aplicado: Antigo com arte")).toBeTruthy()
  })
})

describe("/catalog — mesma régua", () => {
  it("URL só com `art` não conta como filtro", () => {
    urlAtual = "art=forte"
    render(<TitleFilters availableGenres={[]} availableTags={[]} />)
    expect(screen.queryByRole("button", { name: "Limpar" })).toBeNull()
    expect(screen.getByRole("button", { name: "Aplicar filtros" }).hasAttribute("disabled")).toBe(true)
  })

  it("o 'Aplicar' não reenvia o `art`", () => {
    urlAtual = "art=forte&min_year=2010"
    render(<TitleFilters availableGenres={[]} availableTags={[]} />)
    fireEvent.click(screen.getByRole("button", { name: /Filtros avançados/ }))
    fireEvent.click(screen.getByRole("button", { name: /Só avaliadas/ }))
    fireEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }))
    const q = ultimaNavegacao()
    expect(q.has("art")).toBe(false)
    expect(q.get("min_year")).toBe("2010")
    expect(q.get("rated")).toBe("1")
  })
})
