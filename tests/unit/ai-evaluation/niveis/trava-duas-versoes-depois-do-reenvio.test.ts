import { describe, expect, it } from "vitest"
import {
  NIVEIS_PROBLEMA_SEM_NORMAL,
  NIVEIS_TRAVAS,
  duasVersoesDepoisDoReenvio,
  reenvioTrouxeVersaoNormal,
  taxasAntesEDepoisDoReenvio,
  travasDoPiloto,
  type ItemComObra,
} from "@/lib/ai-evaluation/niveis/travas"

// decisão da curadora, 30/12/2026: a trava das duas versões é conferida no fim do piloto, depois do reenvio único
let seq = 0
const item = (o: Partial<ItemComObra> = {}): ItemComObra => ({ workId: `w${++seq}`, resultado: "succeeded", problemas: [], custoUsd: 0.055, duasVersoes: false, ...o })
const duas = (o: Partial<ItemComObra> = {}) => item({ duasVersoes: true, ...o })
const semNormal = (o: Partial<ItemComObra> = {}) => duas({ problemas: [NIVEIS_PROBLEMA_SEM_NORMAL], ...o })
const re = (de: ItemComObra, o: Partial<ItemComObra> = {}): ItemComObra => ({ ...de, problemas: [], ...o })

describe("trava das duas versões: depois do reenvio único", () => {
  it("o limite segue 5% e a contagem da 1ª passada segue a mesma", () => {
    expect(NIVEIS_TRAVAS.duasVersoesSemNormalMax).toBe(0.05)
    expect(NIVEIS_PROBLEMA_SEM_NORMAL).toBe("conteudo_adulto: obra com duas versões sem versao_normal")
  })

  it("na conferência parcial e na final da 1ª passada ela fica de fora; as outras travas não mudam", () => {
    const xs = [...Array.from({ length: 2 }, () => duas()), semNormal()]
    expect(travasDoPiloto(xs, { parcial: true }).some((m) => m.startsWith("duas versões"))).toBe(true) // o comportamento antigo
    expect(travasDoPiloto(xs, { parcial: true, duasVersoesDepoisDoReenvio: true })).toEqual([]) // o caso do piloto: 1/3
    const fim = [...xs, ...Array.from({ length: 20 }, () => item())] // 1 inválida em 23: abaixo de 15%
    expect(travasDoPiloto(fim, { parcial: false })).toEqual(["duas versões sem versao_normal 1/3 > 5%"])
    expect(travasDoPiloto(fim, { parcial: false, duasVersoesDepoisDoReenvio: true })).toEqual([])
    const caras = Array.from({ length: 20 }, () => item({ custoUsd: 0.09 }))
    expect(travasDoPiloto([...xs, ...caras], { parcial: true, duasVersoesDepoisDoReenvio: true })[0]).toMatch(/^custo por obra/)
    const inval = Array.from({ length: 20 }, () => item({ problemas: ["sem tool_use"] }))
    expect(travasDoPiloto(inval, { parcial: true, duasVersoesDepoisDoReenvio: true })[0]).toMatch(/^inválidas/)
    expect(travasDoPiloto([item({ problemas: ["recusa (cyber)"] })], { parcial: true, duasVersoesDepoisDoReenvio: true })).toEqual(["tipo de problema novo (1)"])
  })

  it("recuperada no reenvio: não conta; o piloto passa", () => {
    const f = semNormal()
    const piloto = [...Array.from({ length: 10 }, () => duas()), f]
    const r = duasVersoesDepoisDoReenvio(piloto, [re(f)])
    expect(r).toMatchObject({ obras: 11, antes: 1, recuperadas: 1, depois: 0, naoReenviadas: 0, motivo: null })
  })

  it("com 11 obras, uma falha não recuperada já passa de 5% (9,1%) e a trava dispara", () => {
    const f = semNormal()
    const piloto = [...Array.from({ length: 10 }, () => duas()), f]
    expect(duasVersoesDepoisDoReenvio(piloto, [re(f, { problemas: [NIVEIS_PROBLEMA_SEM_NORMAL] })]).motivo).toBe("duas versões sem versao_normal depois do reenvio único 1/11 > 5%")
    expect(duasVersoesDepoisDoReenvio(piloto, []).motivo).toMatch(/1\/11 > 5%/) // não reenviada também conta
    expect(duasVersoesDepoisDoReenvio(piloto, []).naoReenviadas).toBe(1)
  })

  it("só recupera uma resposta que de fato pode trazer o campo", () => {
    const f = semNormal()
    for (const ruim of [{ problemas: ["sem tool_use"] }, { problemas: ["cortada em max_tokens"] }, { problemas: ["conteudo_adulto: ausente"] }, { problemas: ["versao_normal: nível fora da lista"] }, { resultado: "errored", problemas: ["lote:errored {}"] }]) {
      expect(reenvioTrouxeVersaoNormal(re(f, ruim))).toBe(false)
    }
    expect(reenvioTrouxeVersaoNormal(re(f, { problemas: ["humor: sem justificativa"] }))).toBe(true) // inválida por outro motivo, mas com a versão normal
    expect(duasVersoesDepoisDoReenvio([f], [re(f, { resultado: "expired", problemas: [] })]).naoReenviadas).toBe(1) // expirado não é resposta
  })

  it("no catálogo (99 com duas versões), 4 não recuperadas passam e 5 param", () => {
    const base = Array.from({ length: 99 }, () => duas())
    const comFalhas = (k: number) => base.map((x, i) => (i < k ? { ...x, problemas: [NIVEIS_PROBLEMA_SEM_NORMAL] } : x))
    expect(duasVersoesDepoisDoReenvio(comFalhas(4), []).motivo).toBeNull()
    expect(duasVersoesDepoisDoReenvio(comFalhas(5), []).motivo).toMatch(/5\/99/)
  })

  it("taxas antes e depois do reenvio, registradas separadamente", () => {
    const fv = semNormal()
    const fi = item({ problemas: ["humor: sem justificativa"] }) // lista extra faltando não serve: vale pela convenção das listas
    const fi2 = item({ problemas: ["sem tool_use"] })
    const piloto = [...Array.from({ length: 7 }, () => item()), duas(), fv, fi, fi2]
    const t = taxasAntesEDepoisDoReenvio(piloto, [re(fv), re(fi), re(fi2, { problemas: ["sem tool_use"] })])
    expect(t.obras).toBe(11)
    expect(t.invalidas).toMatchObject({ antes: 3, depois: 1, reenviadas: 3, antesPct: 27.3, depoisPct: 9.1 })
    expect(t.semVersaoNormal).toMatchObject({ obrasComDuasVersoes: 2, antes: 1, depois: 0, antesPct: 50, depoisPct: 0, recuperadas: 1 })
  })
})
