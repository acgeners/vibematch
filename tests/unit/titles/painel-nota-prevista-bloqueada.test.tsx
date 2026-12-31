import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fireEvent, render, screen } from "@testing-library/react"
import { ExpectedBlockersPanel } from "@/components/titles/expected-blockers-panel"
import type { ExpectedDiagnosisView } from "@/lib/calculations/expected-diagnosis"

/**
 * O painel "o que impede a Nota Prevista" (página da obra). RENDER de propósito: a régua pura pode
 * estar certa e a tela não mostrar o motivo — ou mostrá-lo a quem não é da curadoria.
 */

const view: ExpectedDiagnosisView = {
  headline: "Nota Prevista da versão normal bloqueada",
  summary: "falta o Conteúdo Adulto desta versão",
  targets: [
    { label: "Versão normal", ok: false, scoreText: "sem nota", lines: ["Falta: Conteúdo Adulto desta versão."] },
    { label: "Versão R18", ok: true, scoreText: "7,92", lines: ["Conteúdo Adulto 7,0 · Confirmada pela curadoria."] },
  ],
  proofs: {
    intro: "A versão normal (R15) ganha 6,0 sozinha só quando a versão R18 é comprovadamente sexual. Nada comprova:",
    items: [{ source: "Avaliação de IA (v32): 8,0", text: "comprova a partir de 9" }],
  },
  steps: ["Se você leu a obra: dê o Conteúdo Adulto da versão normal em ⋯ › Versões da obra…", "Depois: Recalcular notas."],
}

describe("ExpectedBlockersPanel", () => {
  it("nasce recolhido: a linha diz o motivo, o detalhe só depois do clique", () => {
    render(<ExpectedBlockersPanel view={view} />)
    expect(screen.getByText("Nota Prevista da versão normal bloqueada")).toBeTruthy()
    expect(screen.getByText("falta o Conteúdo Adulto desta versão")).toBeTruthy()
    expect(screen.getByText("só curadoria")).toBeTruthy()
    const botao = screen.getByRole("button", { name: "Ver o que falta" })
    expect(botao.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("Por que não foi preenchido sozinho")).toBeNull()

    fireEvent.click(botao)
    expect(screen.getByRole("button", { name: "Ocultar" }).getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByText("Por que não foi preenchido sozinho")).toBeTruthy()
    expect(screen.getByText("Avaliação de IA (v32): 8,0")).toBeTruthy()
    expect(screen.getByText("7,92")).toBeTruthy()
    expect(screen.getByText("Depois: Recalcular notas.")).toBeTruthy()
  })
})

describe("página da obra no modo dos níveis (lida do source)", () => {
  // Modo dos níveis (mig 233): o diagnóstico deste painel é o gate dos 9 atributos da v32 e da nota por
  // versão. No modo dos níveis o que impede a Prevista é a avaliação pendente (ou a estrutura de versões
  // mudada) — e quem diz é o cartão "Atributos". Os dois juntos afirmariam duas causas para o mesmo "–".
  const semComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\/[^\n]*/g, "")
  const page = semComentarios(readFileSync(join(process.cwd(), "app/catalog/[id]/page.tsx"), "utf8"))

  it("não carrega o diagnóstico da v32 nem monta o painel", () => {
    expect(page).not.toMatch(/getExpectedDiagnosisView\(/)
    expect(page).not.toMatch(/<ExpectedBlockersPanel/)
  })
  it("quem explica a Prevista ausente é o cartão dos níveis", () => {
    expect(page).toMatch(/<AttributeLevelsCard/)
  })
})
