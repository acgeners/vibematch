import { vi, describe, it, expect, afterEach, beforeAll } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"

vi.mock("server-only", () => ({}))

const nav = { replace: vi.fn() }
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  useSearchParams: () => new URLSearchParams(""),
}))
vi.mock("@/components/layout/admin-context", () => ({
  useCanWriteOwnState: () => true,
  useIsAdmin: () => true,
}))

import { RankingFilters } from "@/components/ranking/ranking-filters"
import type { IdealRange } from "@/lib/ranking/my-range"

// O slider dos níveis (Radix) mede o próprio tamanho; jsdom não tem ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})

const RANGES: Record<string, IdealRange> = {
  romance: { ideal_min: 7, ideal_max: 9.5, weight: 0.9 },
  couple_dynamics: { ideal_min: 6.5, ideal_max: 9, weight: 0.8 },
  drama: { ideal_min: 5.5, ideal_max: 8.5, weight: 0.6 },
}

/**
 * O controle "Meu range", em RENDER.
 *
 * Modo dos níveis (mig 233): o "Meu range" punha as faixas ideais do perfil de gosto (notas 0–10 da v32)
 * como limiares dos 9 critérios. Os atributos agora são NÍVEIS, e uma faixa em pontos não tem tradução
 * para nível — aplicá-la seria a v32 decidindo um filtro sobre a régua nova. O controle sai do painel
 * até existir uma preferência por nível; no lugar fica a seção "Atributos (níveis)".
 */
function renderFilters(props: Partial<Parameters<typeof RankingFilters>[0]> = {}) {
  return render(
    <RankingFilters
      availableGenres={[]}
      availableTags={[]}
      defaultTopN={40}
      defaultSort="expected_score:desc"
      {...props}
    />
  )
}

/** Vai pra aba Notas, onde o controle vive.
 *  ⚠️ `mouseDown`, não `click`: o Tabs do Radix ativa no mousedown/focus, e um
 *  `click` deixa o painel sem montar — o teste falharia por infraestrutura. */
function openNotas() {
  const tab = screen.getByRole("tab", { name: "Notas" })
  fireEvent.mouseDown(tab)
  fireEvent.focus(tab)
}

afterEach(() => {
  cleanup()
  nav.replace.mockClear()
})

describe("modo dos níveis", () => {
  it("o 'Meu range' não aparece nem com as faixas do perfil", () => {
    renderFilters({ criterionRanges: RANGES })
    openNotas()
    expect(screen.queryByText("Meu range")).toBeNull()
    expect(screen.queryByRole("button", { name: "Exata" })).toBeNull()
  })

  it("no lugar fica a seção dos níveis", () => {
    renderFilters({ criterionRanges: RANGES })
    openNotas()
    expect(screen.getByText("Atributos (níveis)")).toBeTruthy()
  })
})
