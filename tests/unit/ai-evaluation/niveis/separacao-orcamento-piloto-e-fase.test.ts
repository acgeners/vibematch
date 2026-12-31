import { describe, expect, it } from "vitest"
import { NIVEIS_FOLGA_DO_ORCAMENTO, travaDoOrcamento } from "@/lib/ai-evaluation/niveis/pedido"
import { NIVEIS_PARTES_DO_CATALOGO, projecaoDaFaseETrava } from "@/lib/ai-evaluation/niveis/travas"

// decisão da curadora, 30/12/2026: a projeção da fase inteira impede o início do p2, não a conclusão do piloto
describe("projeção da fase: trava do catálogo restante, só registro no piloto", () => {
  it("no piloto e no reenvio único dele, não é trava", () => {
    expect(projecaoDaFaseETrava("piloto", [])).toBe(false)
    expect(projecaoDaFaseETrava("piloto", ["piloto", "reenvio-67f7b2e0", "GASTO.json"])).toBe(false)
    expect(projecaoDaFaseETrava("reenvio", ["piloto", "GASTO.json", "PROJECAO-FASE.json"])).toBe(false)
  })

  it("no início de cada parte do catálogo restante, e no reenvio delas, é trava", () => {
    expect(NIVEIS_PARTES_DO_CATALOGO).toEqual(["p2", "p3", "p4"])
    for (const p of NIVEIS_PARTES_DO_CATALOGO) expect(projecaoDaFaseETrava(p, ["piloto"])).toBe(true)
    expect(projecaoDaFaseETrava("reenvio", ["piloto", "reenvio-67f7b2e0", "p2"])).toBe(true)
  })

  it("a conta da trava e o teto da fase não mudaram (US$62, folga 1,2)", () => {
    expect(NIVEIS_FOLGA_DO_ORCAMENTO).toBe(1.2)
    // o caso medido em 30/12: plano US$62,72 com a razão do piloto ⇒ US$75,27 > US$62
    expect(travaDoOrcamento({ gastoAnteriorUsd: 0, planoUsd: 62.7242, tetoUsd: 62 })).toMatch(/^PARADO: .*US\$75\.2690 passa do teto de US\$62/)
    expect(travaDoOrcamento({ gastoAnteriorUsd: 0, planoUsd: 50.83, tetoUsd: 62 })).toBeNull()
  })
})
