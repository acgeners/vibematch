import { vi, describe, it, expect, beforeEach } from "vitest"
import { render, screen, fireEvent, within } from "@testing-library/react"

vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
vi.mock("@/components/titles/curation-request-panel", () => ({ RequestByNameBanner: () => null }))
vi.mock("@/lib/external/client-fetches", () => ({ fetchComicKClient: vi.fn(async () => null), fetchAnimePlanetClient: vi.fn(async () => null) }))
vi.mock("@/server/actions/comix-resolver", () => ({ validateComixHid: vi.fn() }))
vi.mock("@/server/actions/external", () => ({
  searchExternalTitles: vi.fn(async () => ({
    candidates: [
      {
        title: "Contract Marriage: Rewritten",
        alternativeTitles: ["Just a Contract Marriage"],
        sources: ["mangaupdates"],
        muId: 1,
        matchScore: 1,
      },
    ],
    failedSources: [],
  })),
  fetchExternalData: vi.fn(),
  upsertExternalTags: vi.fn(async () => {}),
  checkExistingWorkInDb: vi.fn(async () => [
    {
      id: "w-1",
      title: "It Was Just a Contractual Marriage",
      originalTitle: "계약 결혼일 뿐이었다",
      alternativeTitles: ["Just a Contract Marriage"],
      matchType: "exact_alt",
      similarity: 1,
      sharedNames: [{ name: "Just a Contract Marriage", incomingRole: "alternative", existingRole: "alternative" }],
    },
  ]),
  evaluateCandidateForCreate: vi.fn(),
}))

import { ExternalSearch } from "@/components/titles/external-search"
import { NameCollisionNotice, separateWorkLabel } from "@/components/titles/name-collision-notice"
import type { NameCollision } from "@/lib/titles/name-collisions"

/**
 * Teste de RENDER de propósito: a régua (`nome-em-comum.test.ts`) pode estar certa e a tela
 * continuar sem dizer qual nome é igual — que era o estado de antes.
 */
beforeEach(() => vi.clearAllMocks())

const colisaoAlternativa: NameCollision = {
  workId: "w-1",
  workTitle: "It Was Just a Contractual Marriage",
  key: "just a contract marriage",
  incomingName: "Just a Contract Marriage",
  incomingRole: "alternative",
  existingName: "Just a Contract Marriage",
  existingRole: "alternative",
  aliasOnly: true,
}

describe("tela de duplicata da hora de salvar", () => {
  it("diz qual alternativo é igual, de qual obra, e o que o botão vai tirar", () => {
    render(
      <NameCollisionNotice
        collisions={[colisaoAlternativa]}
        separate={{
          alternativeTitles: ["Rewritten Vows"],
          removed: [{ name: "Just a Contract Marriage", workTitle: "It Was Just a Contractual Marriage" }],
        }}
        mode="create"
      />,
    )
    const bloco = screen.getByTestId("name-collision-notice")
    expect(within(bloco).getByText("Nome em comum")).toBeTruthy()
    expect(bloco.textContent).toContain("“Just a Contract Marriage”")
    expect(bloco.textContent).toContain(
      "título alternativo desta obra e de “It Was Just a Contractual Marriage”",
    )
    expect(bloco.textContent).toContain(`"${separateWorkLabel("create")}" salva esta obra sem “Just a Contract Marriage”`)
    expect(bloco.textContent).toContain("A obra existente não muda.")
  })

  it("no lote, o texto fala do botão do lote", () => {
    render(
      <NameCollisionNotice
        collisions={[colisaoAlternativa]}
        separate={{ alternativeTitles: [], removed: [{ name: "Just a Contract Marriage", workTitle: "X" }] }}
        mode="addMore"
      />,
    )
    expect(screen.getByTestId("name-collision-notice").textContent).toContain('"Adicionar como obra separada"')
  })

  it("nome em comum que é título: diz que não dá para separar", () => {
    render(
      <NameCollisionNotice
        collisions={[{ ...colisaoAlternativa, incomingRole: "title", aliasOnly: false }]}
        separate={null}
        mode="create"
      />,
    )
    const bloco = screen.getByTestId("name-collision-notice")
    expect(bloco.textContent).toContain("título desta obra, título alternativo de “It Was Just a Contractual Marriage”")
    expect(bloco.textContent).toContain("Não dá para criar separada")
    expect(bloco.textContent).not.toContain("salva esta obra sem")
  })

  it("sem colisão, não desenha nada", () => {
    const { container } = render(<NameCollisionNotice collisions={[]} separate={null} mode="create" />)
    expect(container.innerHTML).toBe("")
  })
})

describe("aviso do Buscar dados", () => {
  it("🔴 mostra o nome em comum ao lado da obra parecida", async () => {
    render(<ExternalSearch titleQuery="Contract Marriage: Rewritten" onSelect={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /Buscar dados/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Usar" }))
    fireEvent.click(await screen.findByRole("button", { name: "Buscar dados dessas fontes" }))
    await screen.findByText("Já existe uma obra parecida no banco")

    const linha = screen.getByText(/Nome em comum/).closest("p") as HTMLElement
    expect(linha.textContent).toContain("“Just a Contract Marriage”")
    expect(linha.textContent).toContain("título alternativo desta busca e da obra existente")
    expect(screen.getByRole("button", { name: "Continuar mesmo assim" })).toBeTruthy()
  })
})
