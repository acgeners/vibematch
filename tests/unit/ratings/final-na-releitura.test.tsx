import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react"

/**
 * O Final na releitura (decisão da Ana, 18/12/2026): Final NOVO só em obra terminada; o já dado continua na
 * avaliação e na nota quando a obra sai de "Finished", e pode ser trocado ou removido explicitamente. Até 18/12 o
 * salvamento de qualquer estrela gravava o Final vazio — com o Final na média, a troca de status mudava a nota.
 *
 * RENDER de propósito, nas duas telas que salvam as categorias: o que regride aqui é uma delas voltar a mandar o
 * Final vazio no salvamento, e isso só aparece no payload que a tela manda.
 */

const acoes = vi.hoisted(() => ({
  savePilotTaste: vi.fn(async () => ({ ok: true })),
  saveQuickScore: vi.fn(async () => ({ ok: true })),
}))
vi.mock("@/server/actions/pilot-taste", () => ({ savePilotTaste: acoes.savePilotTaste }))
vi.mock("@/server/actions/quick-score", () => ({ saveQuickScore: acoes.saveQuickScore }))

const { endingAccess, endingAllowedOnSave, endingForSave } = await import("@/lib/ratings/ending-on-reread")
const { PostTasteAssessment } = await import("@/components/pilot/post-taste-assessment")
const { PilotTasteWizard } = await import("@/components/pilot/pilot-taste-wizard")

const KEYS = [
  "like_female_lead_score", "like_male_lead_score", "like_couple_score", "like_setting_score",
  "like_tone_score", "like_art_score", "like_pacing_score", "like_ending_score",
] as const
type Key = (typeof KEYS)[number]
const FINAL = "like_ending_score"
const criteria = KEYS.map((key, i) => ({
  slug: `taste_${i}`, key, name: key === FINAL ? "Final" : `Categoria ${i + 1}`, emoji: "•", description: "",
  hints: ["1", "2", "3", "4", "5"], allowsNa: key === FINAL, isOverall: false,
}))
const vazio = Object.fromEntries(KEYS.map((k) => [k, null])) as Record<Key, number | null>
const sete = { ...vazio, ...Object.fromEntries(KEYS.slice(0, 7).map((k) => [k, 8])) } as Record<Key, number | null>
const comFinal = { ...sete, [FINAL]: 2 }

const FINISHED = 1
const READ_AGAIN = 12
const COMPLETED = 1
const HIATUS = 3

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

/** O último salvamento das categorias: as estrelas e o `ending_na`. */
function ultimoSalvo() {
  const calls = acoes.savePilotTaste.mock.calls as unknown as Array<[string, Record<string, number | null>, boolean]>
  const c = calls.at(-1)
  return c ? { scores: c[1], endingNa: c[2] } : null
}
const esperarAutosave = () => act(() => vi.advanceTimersByTime(600))

describe("a regra", () => {
  it("Final novo só em obra que terminou de lançar E que você terminou de ler; o já dado fica", () => {
    expect(endingAccess({ released: true, fullyRead: true, value: null })).toBe("editable")
    expect(endingAccess({ released: true, fullyRead: false, value: null })).toBe("locked")
    expect(endingAccess({ released: false, fullyRead: true, value: null })).toBe("locked")
    // releitura de obra concluída: troca ou remove
    expect(endingAccess({ released: true, fullyRead: false, value: 8 })).toBe("change_or_remove")
    // obra que não terminou de lançar: fica na nota, só remove
    expect(endingAccess({ released: false, fullyRead: true, value: 8 })).toBe("remove_only")
    expect(endingAccess({ released: false, fullyRead: false, value: 8 })).toBe("remove_only")
  })

  it("o servidor aceita remover sempre; dar ou trocar, só onde a regra deixa", () => {
    expect(endingAllowedOnSave({ released: false, fullyRead: true, stored: null, incoming: 10 })).toBeNull()
    expect(endingAllowedOnSave({ released: false, fullyRead: true, stored: 8, incoming: 10 })).toBe(8)
    expect(endingAllowedOnSave({ released: false, fullyRead: true, stored: 8, incoming: null })).toBeNull()
    expect(endingAllowedOnSave({ released: true, fullyRead: false, stored: 8, incoming: 4 })).toBe(4)
    expect(endingAllowedOnSave({ released: true, fullyRead: true, stored: null, incoming: 10 })).toBe(10)
  })

  it("o salvamento leva o Final da tela; 'não se aplica' só sem Final em obra não terminada", () => {
    expect(endingForSave(false, 8)).toEqual({ value: 8, endingNa: false })
    expect(endingForSave(false, null)).toEqual({ value: null, endingNa: true })
    expect(endingForSave(true, null)).toEqual({ value: null, endingNa: false })
    expect(endingForSave(true, 4)).toEqual({ value: 4, endingNa: false })
  })
})

describe("página da obra e /rate (PostTasteAssessment)", () => {
  const card = (scores: Record<Key, number | null>, endingApplicable: boolean, released = true) =>
    render(<PostTasteAssessment workId="w1" criteria={criteria} initialScores={scores} endingApplicable={endingApplicable} released={released} />)

  it("na releitura, o Final já dado aparece, conta na nota e não some ao salvar outra estrela", () => {
    card(comFinal, false)
    expect(screen.getByText("da leitura terminada")).toBeTruthy()
    expect(screen.queryByText("Avalie ao terminar de ler")).toBeNull()
    expect(screen.getByText(/Nota pelas categorias/).textContent).toMatch(/Nota pelas categorias: 7,3 /) // (7 × 8 + 2) / 8
    fireEvent.click(screen.getByRole("button", { name: "Categoria 1: 5 de 5" }))
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: 2, like_female_lead_score: 10 }), endingNa: false })
  })

  it("na releitura, o Final pode ser trocado", () => {
    card(comFinal, false)
    fireEvent.click(screen.getByRole("button", { name: "Final: 4 de 5" }))
    esperarAutosave()
    expect(ultimoSalvo()?.scores[FINAL]).toBe(8)
  })

  it("e removido, explicitamente: some da nota e a linha volta a travar", () => {
    card(comFinal, false)
    fireEvent.click(screen.getByRole("button", { name: "Remover a nota do Final" }))
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: null }), endingNa: true })
    expect(screen.getByText("Avalie ao terminar de ler")).toBeTruthy()
    expect(screen.getByText(/Nota pelas categorias/).textContent).toMatch(/Nota pelas categorias: 8 /)
  })

  it("obra não terminada sem Final: a linha segue travada e o salvamento grava 'não se aplica'", () => {
    card(sete, false)
    expect(screen.getByText("Avalie ao terminar de ler")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Final:/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Categoria 1: 5 de 5" }))
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: null }), endingNa: true })
  })

  it("obra que não terminou de lançar, lida até o fim, sem Final: travado, com o motivo da publicação", () => {
    card(sete, true, false)
    expect(screen.getByText("Avalie quando a obra terminar de lançar")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^Final:/ })).toBeNull()
  })

  it("obra que não terminou de lançar com Final já dado: fica na nota, não troca, só remove", () => {
    card(comFinal, true, false)
    expect(screen.getByText("a obra ainda não terminou de lançar")).toBeTruthy()
    expect(screen.getByText(/Nota pelas categorias/).textContent).toMatch(/Nota pelas categorias: 7,3 /)
    const estrela = screen.getByRole("button", { name: "Final: 4 de 5" }) as HTMLButtonElement
    expect(estrela.disabled).toBe(true)
    fireEvent.click(estrela)
    fireEvent.click(screen.getByRole("button", { name: "Categoria 1: 5 de 5" }))
    esperarAutosave()
    expect(ultimoSalvo()?.scores[FINAL]).toBe(2)
    fireEvent.click(screen.getByRole("button", { name: "Remover a nota do Final" }))
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: null }), endingNa: true })
    expect(screen.getByText("Avalie quando a obra terminar de lançar")).toBeTruthy()
  })

  it("obra terminada: o Final também pode ser removido (antes, não havia como tirar só ele)", () => {
    card(comFinal, true)
    expect(screen.queryByText("da leitura terminada")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Remover a nota do Final" }))
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: null }), endingNa: false })
  })
})

describe("/pilot-taste (PilotTasteWizard)", () => {
  const obra = (id: string, status: number, scores: Record<Key, number | null>, publicacao = COMPLETED) => ({
    id, title: `Obra ${id}`, userScore: 8, coverUrls: [], synopsis: null, tags: [], scores,
    endingNa: false, lastReadAt: null, personalStatusId: status, publicationStatusId: publicacao,
  })
  const assistente = (w: ReturnType<typeof obra>) => render(<PilotTasteWizard criteria={criteria} works={[w]} />)
  const final = () => screen.getAllByText("Final")[0].closest("div[class*='rounded-xl']") as HTMLElement

  it("na releitura, o Final já dado não some ao salvar outra estrela", () => {
    assistente(obra("a", READ_AGAIN, comFinal))
    fireEvent.click(screen.getAllByRole("button", { name: "5 de 5" })[0])
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: 2, like_female_lead_score: 10 }), endingNa: false })
  })

  it("e pode ser removido, explicitamente", () => {
    assistente(obra("a", READ_AGAIN, comFinal))
    fireEvent.click(screen.getByRole("button", { name: "Remover esta nota" }))
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: null }), endingNa: true })
  })

  it("obra não terminada sem Final: nem o teclado dá um Final novo", () => {
    assistente(obra("b", READ_AGAIN, sete))
    fireEvent.click(final()) // a linha do Final fica ativa
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5" }))
    })
    esperarAutosave()
    expect(acoes.savePilotTaste).not.toHaveBeenCalled()
  })

  it("obra em hiato, lida até o fim: nem o teclado dá o Final", () => {
    assistente(obra("d", FINISHED, sete, HIATUS))
    expect(screen.getByText("Avalie quando a obra terminar de lançar")).toBeTruthy()
    fireEvent.click(final())
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5" }))
    })
    esperarAutosave()
    expect(acoes.savePilotTaste).not.toHaveBeenCalled()
  })

  it("obra em hiato com Final já dado: o teclado não troca, e remover funciona", () => {
    assistente(obra("e", FINISHED, comFinal, HIATUS))
    fireEvent.click(final())
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5" }))
    })
    esperarAutosave()
    expect(acoes.savePilotTaste).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Remover esta nota" }))
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: null }), endingNa: true })
  })

  it("obra terminada: o teclado dá o Final", () => {
    assistente(obra("c", FINISHED, sete))
    fireEvent.click(final())
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5" }))
    })
    esperarAutosave()
    expect(ultimoSalvo()).toEqual({ scores: expect.objectContaining({ [FINAL]: 10 }), endingNa: false })
  })
})
