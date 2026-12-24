import { describe, it, expect, vi } from "vitest"
import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { render, screen } from "@testing-library/react"

vi.mock("@/components/ranking/use-rerank-single-work", () => ({
  useRerankSingleWork: () => ({ isPending: false, run: vi.fn() }),
}))

import { WorkAlignmentScoreCell } from "@/components/titles/work-alignment-cell"

/**
 * O Veredito desatualizado tem de aparecer nas tabelas de obras (`/catalog`, `/favorites`, mapa de
 * calor), não só no `/ranking`. Até 12/2026 a `work-table` montava a pílula sem o `alignment_stale`:
 * *My Warmonger Husband* tinha a marca no banco, a página da obra dizia "Veredito desatualizado" e o
 * `/favorites` mostrava o 50 como em dia — sem esmaecer e sem o ⟳.
 *
 * RENDER de propósito: o que regride é a tela deixar de consumir a marca, e um teste que lesse o
 * objeto passaria verde com a pílula em dia.
 */

const obra = (stale: boolean, score: number | null = 50) => ({
  id: "d59eaec5-b3d3-4f6b-882e-1fbba59cf0a9",
  calculated_scores: { alignment_score: score, alignment_justification: null, alignment_payload: { confidence: 0.6 }, alignment_stale: stale },
})

/** A pílula é o gatilho do tooltip: o span que carrega o número. */
const pilula = (container: HTMLElement) => [...container.querySelectorAll("span")].find((el) => el.textContent === "50" && /rounded-md/.test(el.className))

describe("WorkAlignmentScoreCell", () => {
  it("desatualizado, com ação (conta que pode pagar): pílula esmaecida e o ⟳ clicável", () => {
    const { container } = render(<WorkAlignmentScoreCell work={obra(true)} action={{ isPaid: true }} />)
    expect(pilula(container)?.className).toMatch(/\bopacity-60\b/)
    expect(screen.getByRole("button", { name: "Atualizar Veredito IA (desatualizado)" })).toBeTruthy()
  })

  it("desatualizado, sem ação (mapa de calor, ou conta que não pode pagar): o ⟳ fica como indicador", () => {
    for (const el of [
      <WorkAlignmentScoreCell key="a" work={obra(true)} />,
      <WorkAlignmentScoreCell key="b" work={obra(true)} action={{ isPaid: false }} />,
    ]) {
      const { container, unmount } = render(el)
      expect(pilula(container)?.className).toMatch(/\bopacity-60\b/)
      expect(screen.getByLabelText("Desatualizado")).toBeTruthy()
      expect(screen.queryByRole("button", { name: /Atualizar Veredito IA/ })).toBeNull()
      unmount()
    }
  })

  it("em dia: nem esmaecido nem ⟳", () => {
    const { container } = render(<WorkAlignmentScoreCell work={obra(false)} action={{ isPaid: true }} />)
    expect(pilula(container)?.className).not.toMatch(/\bopacity-60\b/)
    expect(screen.queryByLabelText("Desatualizado")).toBeNull()
    expect(screen.queryByRole("button", { name: /Atualizar Veredito IA/ })).toBeNull()
  })
})

describe("as tabelas de obras desenham o Veredito pela célula que lê a marca", () => {
  /**
   * Quem monta `AlignmentScoreCell` direto escolhe sozinho o `stale` — foi assim que a marca se perdeu.
   * Fora da célula das tabelas de obras, só o `/ranking` a monta, a partir de `entry.alignmentStale`
   * (que o `getRanking` deriva de `alignment_stale`). Arquivo novo que a monte reprova aqui.
   */
  const PERMITIDOS: Record<string, RegExp> = {
    "components/titles/work-alignment-cell.tsx": /stale=\{Boolean\(cs\?\.alignment_stale\)\}/,
    "components/ranking/ranking-table.tsx": /stale=\{entry\.alignmentStale\}/,
  }
  const arquivos = execSync("git ls-files 'app/**/*.tsx' 'components/**/*.tsx'", { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .filter((f) => /<AlignmentScoreCell\b/.test(readFileSync(f, "utf8")))

  it("só a célula das tabelas de obras e o /ranking montam a pílula, e os dois passam a marca do banco", () => {
    expect(arquivos.sort()).toEqual(Object.keys(PERMITIDOS).sort())
    for (const [f, marca] of Object.entries(PERMITIDOS)) expect(readFileSync(f, "utf8")).toMatch(marca)
  })

  it("a work-table e o mapa de calor usam a célula (a lista com a ação de re-rank)", () => {
    expect(readFileSync("components/titles/work-table.tsx", "utf8")).toMatch(/<WorkAlignmentScoreCell work=\{work\} action=\{\{ isPaid \}\} \/>/)
    expect(readFileSync("components/titles/work-heatmap-view.tsx", "utf8")).toMatch(/<WorkAlignmentScoreCell work=\{work\} \/>/)
  })
})
