import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, fireEvent, act } from "@testing-library/react"
import { CoverImage } from "@/components/ui/cover-image"

/**
 * 🔴 A capa que falha ANTES da hidratação não dispara `onError`: o servidor manda o `<img>` pronto, o
 * navegador busca e falha, e só depois o React assume o elemento. Visto em produção em 30/11/2026 na
 * capa grande da página da obra (Anime-Planet, 403): ela ficou quebrada sem cair para a reserva.
 *
 * O conserto não avança direto (uma imagem `lazy` fora da tela pode parecer "concluída e vazia"):
 * reatribui o `src`, e a falha de verdade dispara o erro de novo — agora com o React escutando.
 */

const A = "https://s4.anilist.co/capa-a.jpg"
const B = "https://s4.anilist.co/capa-b.jpg"

/** Quantas vezes o `src` foi escrito. O React escreve UMA ao criar o elemento; o conserto, a 2ª. */
const escritasDoSrc = (spy: ReturnType<typeof simularImagem>) => spy.mock.calls.filter(([nome]) => nome === "src").length

function simularImagem({ complete, naturalWidth }: { complete: boolean; naturalWidth: number }) {
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(complete)
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(naturalWidth)
  return vi.spyOn(HTMLImageElement.prototype, "setAttribute")
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("CoverImage — falha antes da hidratação", () => {
  it("🔴 já quebrada ao montar ⇒ pede de novo; o erro seguinte cai para a próxima capa", () => {
    const setAttr = simularImagem({ complete: true, naturalWidth: 0 })
    const { container } = render(<CoverImage urls={[A, B]} />)
    const img = container.querySelector("img")!
    expect(escritasDoSrc(setAttr)).toBe(2)
    expect(setAttr.mock.calls.filter(([nome]) => nome === "src").every(([, valor]) => valor === A)).toBe(true)

    fireEvent.error(img)
    expect(container.querySelector("img")!.getAttribute("src")).toBe(B)
  })

  it("ainda carregando (lazy fora da tela) ⇒ não mexe em nada", () => {
    const setAttr = simularImagem({ complete: false, naturalWidth: 0 })
    const { container } = render(<CoverImage urls={[A, B]} />)
    expect(escritasDoSrc(setAttr)).toBe(1)
    expect(container.querySelector("img")!.getAttribute("src")).toBe(A)
  })

  it("carregada ⇒ não mexe em nada", () => {
    const setAttr = simularImagem({ complete: true, naturalWidth: 640 })
    render(<CoverImage urls={[A, B]} />)
    expect(escritasDoSrc(setAttr)).toBe(1)
  })

  it("dois erros da MESMA capa no mesmo lote não pulam a reserva boa", () => {
    // O pedido refeito ao montar e um erro atrasado podem chegar JUNTOS, antes de a tela se
    // redesenhar: `error` não é evento discreto, então as duas atualizações caem no mesmo lote.
    // Sem a guarda por identidade, o `i + 1` rodaria duas vezes e a reserva boa (B) seria pulada.
    simularImagem({ complete: false, naturalWidth: 0 })
    const C = "https://s4.anilist.co/capa-c.jpg"
    const { container } = render(<CoverImage urls={[A, B, C]} />)
    const img = container.querySelector("img")!
    act(() => {
      img.dispatchEvent(new Event("error"))
      img.dispatchEvent(new Event("error"))
    })
    expect(container.querySelector("img")!.getAttribute("src")).toBe(B)
  })

  it("todas falham ⇒ o traço, não o ícone de imagem quebrada", () => {
    simularImagem({ complete: false, naturalWidth: 0 })
    const { container } = render(<CoverImage urls={[A, B]} />)
    fireEvent.error(container.querySelector("img")!)
    fireEvent.error(container.querySelector("img")!)
    expect(container.querySelector("img")).toBeNull()
    expect(container.textContent).toBe("—")
  })
})
