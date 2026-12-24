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

describe("página da obra: só a curadoria vê e só ela paga a leitura (lida do source)", () => {
  const semComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\/[^\n]*/g, "")
  const page = semComentarios(readFileSync(join(process.cwd(), "app/catalog/[id]/page.tsx"), "utf8"))

  it("o diagnóstico só é carregado com isAdmin", () => {
    expect(page).toMatch(/const expectedDiagnosisView = isAdmin\s*\?\s*await getExpectedDiagnosisView\(/)
    expect(page.match(/getExpectedDiagnosisView\(/g)).toHaveLength(1)
  })
  it("o painel só é montado a partir desse diagnóstico", () => {
    expect(page).toMatch(/\{expectedDiagnosisView && \(\s*<div[^>]*>\s*<ExpectedBlockersPanel view=\{expectedDiagnosisView\} \/>/)
    expect(page.match(/<ExpectedBlockersPanel/g)).toHaveLength(1)
  })
  it("o diagnóstico recebe a linha de notas COMO LIDA (as duas versões), não a da versão da tela", () => {
    const linha = page.indexOf("const scoresRowAsRead = work.calculated_scores")
    const troca = page.indexOf("work.calculated_scores = editionPrediction.row")
    expect(linha).toBeGreaterThan(-1)
    expect(linha).toBeLessThan(troca)
    expect(page).toMatch(/scoresRow: scoresRowAsRead/)
  })
})
