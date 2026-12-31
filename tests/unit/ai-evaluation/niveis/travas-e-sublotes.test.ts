import { describe, expect, it } from "vitest"
import { custoMaximoGarantido } from "@/lib/ai-evaluation/niveis/pedido"
import { NIVEIS_TAMANHO_DO_SUBLOTE, NIVEIS_TRAVAS, naoProcessado, proximoSublote, travasDoPiloto } from "@/lib/ai-evaluation/niveis/travas"
import type { ItemDaTrava } from "@/lib/ai-evaluation/niveis/travas"

const ok = (o: Partial<ItemDaTrava> = {}): ItemDaTrava => ({ resultado: "succeeded", problemas: [], custoUsd: 0.055, duasVersoes: false, ...o })
const invalida = (o: Partial<ItemDaTrava> = {}) => ok({ problemas: ["sem tool_use"], ...o })
const n = (k: number, f: () => ItemDaTrava) => Array.from({ length: k }, f)

describe("travas do piloto (limites de 27/12, conferidas a cada sublote desde 30/12)", () => {
  it("os limites não mudaram", () => {
    expect(NIVEIS_TRAVAS).toEqual({ invalidasMax: 0.15, custoPorObraMax: 0.08, duasVersoesSemNormalMax: 0.05 })
    expect(NIVEIS_TAMANHO_DO_SUBLOTE).toBe(10)
  })

  it("inválidas > 15% para; na conferência parcial, só a partir de 20 obras", () => {
    expect(travasDoPiloto([...n(8, ok), ...n(2, invalida)], { parcial: true })).toEqual([])
    expect(travasDoPiloto([...n(8, ok), ...n(2, invalida)], { parcial: false })[0]).toMatch(/^inválidas 2\/10/)
    expect(travasDoPiloto([...n(16, ok), ...n(4, invalida)], { parcial: true })[0]).toMatch(/^inválidas 4\/20/)
    expect(travasDoPiloto([...n(17, ok), ...n(3, invalida)], { parcial: true })).toEqual([]) // 15% exatos não passam
  })

  it("custo por obra acima de 8¢ para", () => {
    expect(travasDoPiloto(n(30, () => ok({ custoUsd: 0.09 })), { parcial: true })[0]).toMatch(/^custo por obra/)
    expect(travasDoPiloto(n(30, () => ok({ custoUsd: 0.0799 })), { parcial: true })).toEqual([])
  })

  it("duas versões sem versao_normal acima de 5% para", () => {
    const sem = ok({ duasVersoes: true, problemas: ["conteudo_adulto: obra com duas versões sem versao_normal"] })
    expect(travasDoPiloto([...n(29, ok), sem], { parcial: true }).some((m) => m.startsWith("duas versões"))).toBe(true)
    expect(travasDoPiloto([...n(29, ok), ok({ duasVersoes: true })], { parcial: true })).toEqual([])
  })

  it("tipo de problema novo para na hora, mesmo com poucas obras", () => {
    expect(travasDoPiloto([ok({ problemas: ["recusa (cyber)"] })], { parcial: true })).toEqual(["tipo de problema novo (1)"])
    expect(travasDoPiloto([ok({ problemas: ["lote:errored {}"] })], { parcial: true })).toEqual([])
  })

  it("expirado e cancelado não são resposta: ficam fora das travas", () => {
    expect(naoProcessado("expired") && naoProcessado("canceled") && !naoProcessado("errored")).toBe(true)
    const exp = n(30, () => ok({ resultado: "expired", problemas: ["lote:expired "] }))
    expect(travasDoPiloto(exp, { parcial: true })).toEqual([])
    expect(travasDoPiloto([...exp, ...n(20, ok)], { parcial: true })).toEqual([])
    expect(travasDoPiloto(exp, { parcial: false })).toEqual(["parte anterior sem itens"])
  })
})

describe("próximo sublote: gasto real + máximos de TUDO em andamento + o novo ≤ teto", () => {
  const m = custoMaximoGarantido(17000, true, { lote: true })

  it("com o sublote de 30 do piloto em andamento (US$7,81 reservados), nada sai", () => {
    expect(proximoSublote({ maximosDosProximos: Array(70).fill(m), gastoRealUsd: 0, reservadoEmAndamentoUsd: 7.8136, tetoUsd: 8, tamanhoMax: 10 })).toBe(0)
  })

  it("depois dele, sai no máximo 10 por sublote, e o paralelo respeita a reserva", () => {
    const base = { maximosDosProximos: Array(70).fill(0.26), tetoUsd: 8, tamanhoMax: 10 }
    expect(proximoSublote({ ...base, gastoRealUsd: 1.7, reservadoEmAndamentoUsd: 0 })).toBe(10)
    expect(proximoSublote({ ...base, gastoRealUsd: 1.7, reservadoEmAndamentoUsd: 2.6 })).toBe(10)
    expect(proximoSublote({ ...base, gastoRealUsd: 1.7, reservadoEmAndamentoUsd: 5.2 })).toBe(4)
    expect(proximoSublote({ ...base, gastoRealUsd: 1.7, reservadoEmAndamentoUsd: 6.2 })).toBe(0)
  })

  it("nunca passa do teto, qualquer que seja o tamanho", () => {
    for (const reservado of [0, 1, 3.3, 5.55, 7.9]) for (const tam of [1, 5, 10, 30]) {
      const k = proximoSublote({ maximosDosProximos: Array(70).fill(0.26), gastoRealUsd: 0.4, reservadoEmAndamentoUsd: reservado, tetoUsd: 8, tamanhoMax: tam })
      expect(k).toBeLessThanOrEqual(tam)
      if (0.4 + reservado > 8) expect(k).toBe(0)
      else expect(0.4 + reservado + 0.26 * k).toBeLessThanOrEqual(8 + 1e-9)
    }
  })
})
