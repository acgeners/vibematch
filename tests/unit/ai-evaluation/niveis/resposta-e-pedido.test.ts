/* eslint-disable @typescript-eslint/no-explicit-any -- respostas e requisições sintéticas, montadas campo a campo */
import { describe, expect, it } from "vitest"
import { NIVEIS_ATRIBUTOS } from "@/lib/ai-evaluation/niveis/atributos"
import { NIVEIS_SISTEMA, NIVEIS_FERRAMENTA, niveisConfiguracaoUsada } from "@/lib/ai-evaluation/niveis/config"
import { custoDoUso, custoEsperado, custoMaximoGarantido, custoPiorCaso, parametrosDosNiveis, quantosCabemNoTeto, travaDoOrcamento } from "@/lib/ai-evaluation/niveis/pedido"
import { artePelasListas, conferirResultado, interpretarNiveis, nivelEmDegraus, opiniaoPelasListas } from "@/lib/ai-evaluation/niveis/resposta"
import type { ResultadoDoPedido } from "@/lib/ai-evaluation/niveis/resposta"

/** Uma resposta sintética válida (níveis do meio de cada tabela, listas vazias). */
function respostaValida(duas = false): Record<string, any> {
  const r: Record<string, any> = { resumo: "Romance de corte, leve." }
  for (const a of NIVEIS_ATRIBUTOS) {
    const x: Record<string, any> = { nivel: a.niveis[Math.floor(a.niveis.length / 2)], baixa_confianca: false, justificativa: "Vários leitores…" }
    for (const e of a.extras) x[e] = e === "protagonista" ? "Fulana (duquesa)" : []
    r[a.campo] = x
  }
  if (duas) r.conteudo_adulto.versao_normal = { nivel: "Beijo ou insinuação", baixa_confianca: true, justificativa: "A versão normal…" }
  return r
}
const ok = (input: unknown, extra: Partial<{ stop_reason: string; content: unknown[] }> = {}): ResultadoDoPedido => ({
  tipo: "succeeded",
  mensagem: { content: [{ type: "thinking" }, { type: "tool_use", name: "registrar_atributos", input }], stop_reason: "tool_use", ...extra } as never,
})

describe("Níveis · pedido", () => {
  it("monta o pedido do executor dos testes: sistema com cache, ferramenta, auto, effort medium, sem temperature nem thinking", () => {
    const p = parametrosDosNiveis("mensagem", null) as Record<string, any>
    expect(p.model).toBe("claude-opus-5-5")
    expect(p.max_tokens).toBe(16000)
    expect(p.system).toEqual([{ type: "text", text: NIVEIS_SISTEMA, cache_control: { type: "ephemeral" } }])
    expect(p.tools).toEqual([NIVEIS_FERRAMENTA])
    expect(p.output_config).toEqual({ effort: "medium" })
    expect(p.tool_choice).toEqual({ type: "auto" })
    expect("temperature" in p).toBe(false)
    expect("thinking" in p).toBe(false)
    expect(p.messages[0].content).toEqual([{ type: "text", text: "mensagem" }])
  })

  it("a capa vai ANTES do texto, e metade solta de par surrogate sai do texto", () => {
    const p = parametrosDosNiveis("a\uD800b", { mediaType: "image/jpeg", data: "QUJD" }) as Record<string, any>
    expect(p.messages[0].content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } })
    expect(p.messages[0].content[1]).toEqual({ type: "text", text: "ab" })
  })

  it("custo: a régua do executor (lote = metade), e a trava de orçamento com folga 1,2", () => {
    const esperado = custoEsperado(17000, true, { lote: true })
    expect(esperado).toBeCloseTo((0.5 * ((0.3344 * 17000 + 1300 + 200) * 4 + 18652 * 0.2 + 4000 * 20)) / 1e6, 10)
    expect(custoPiorCaso(17000, false, { lote: false })).toBeGreaterThan(custoEsperado(17000, false, { lote: false }))
    expect(custoDoUso({ input_tokens: 1e6, output_tokens: 0 }, { lote: true })).toBeCloseTo(2, 10)
    expect(travaDoOrcamento({ gastoAnteriorUsd: 10, planoUsd: 40, tetoUsd: 62 })).toBeNull()
    expect(travaDoOrcamento({ gastoAnteriorUsd: 20, planoUsd: 40, tetoUsd: 62 })).toMatch(/^PARADO/)
  })

  it("teto rígido: o máximo garantido cobre entrada no preço de escrita de cache e saída no max_tokens", () => {
    const m = custoMaximoGarantido(17000, true, { lote: true })
    expect(m).toBeCloseTo((0.5 * ((21785 + 0.8 * 17000 + 5000 + 200) * 5 + 16000 * 20)) / 1e6, 10)
    // nenhuma das 202 respostas pagas do teste em medium passou de US$0,084 por pedido: o máximo fica bem acima
    expect(m).toBeGreaterThan(0.084 * 2.5)
    expect(m).toBeGreaterThan(custoPiorCaso(17000, true, { lote: true }))
  })

  it("teto rígido: só cabe no sublote o que, somado ao gasto real e no pior caso, não passa do teto", () => {
    expect(quantosCabemNoTeto([0.26, 0.26, 0.26, 0.26], 0, 1)).toBe(3)
    expect(quantosCabemNoTeto([0.26, 0.26], 0.6, 1)).toBe(1)
    expect(quantosCabemNoTeto([0.26], 0.8, 1)).toBe(0)
    expect(quantosCabemNoTeto([], 0, 1)).toBe(0)
  })

  it("o registro da configuração diz modelo, effort, prompt e os dois sha", () => {
    const c = niveisConfiguracaoUsada({ lote: true })
    expect(c).toMatchObject({ configId: "B-opus-5-5-medium", promptVersion: "niveis-b1", modelo: "claude-opus-5-5", effort: "medium", lote: true })
    expect(c.sistemaSha256.startsWith("85221d83")).toBe(true)
    expect(c.ferramentaSha256.startsWith("b2d4f231")).toBe(true)
  })
})

describe("Níveis · conferência da resposta (mesmas mensagens do executor dos testes)", () => {
  it("resposta completa é válida", () => {
    expect(conferirResultado(ok(respostaValida()), { duasVersoes: false })).toMatchObject({ situacao: "valida", problemas: [] })
  })

  it("atributo ausente, nível fora da lista e justificativa vazia tornam inválida — nada é completado", () => {
    const r = respostaValida()
    delete r.humor
    r.romance.nivel = "Muito"
    r.drama.justificativa = " "
    const c = conferirResultado(ok(r), { duasVersoes: false })
    expect(c.situacao).toBe("invalida")
    expect(c.problemas).toEqual(expect.arrayContaining(["humor: ausente", "romance: nível fora da lista (Muito)", "drama: sem justificativa"]))
    expect(() => interpretarNiveis(c, { duasVersoes: false })).toThrow(/inválida/)
  })

  it("duas versões: versao_normal é obrigatória; numa obra sem duas versões, ela é proibida", () => {
    expect(conferirResultado(ok(respostaValida(false)), { duasVersoes: true }).problemas).toContain("conteudo_adulto: obra com duas versões sem versao_normal")
    expect(conferirResultado(ok(respostaValida(true)), { duasVersoes: false }).problemas).toContain("conteudo_adulto: versao_normal numa obra sem duas versões")
    const semJust = respostaValida(true)
    delete semJust.conteudo_adulto.versao_normal.justificativa
    expect(conferirResultado(ok(semJust), { duasVersoes: true }).problemas).toContain("versao_normal: sem justificativa")
  })

  it("listas da Arte faltando valem pela convenção (nível da IA); outra falta não", () => {
    const r = respostaValida()
    delete r.arte.elogio
    const c = conferirResultado(ok(r), { duasVersoes: false })
    expect(c.situacao).toBe("valida_convencao_arte")
    expect(interpretarNiveis(c, { duasVersoes: false }).atributos.arte.origem).toBe("ia_sem_lista")
    const r2 = respostaValida()
    delete r2.opiniao_protagonista.elogio
    expect(conferirResultado(ok(r2), { duasVersoes: false }).situacao).toBe("invalida")
  })

  it("ids fora do padrão, ferramenta chamada duas vezes, corte em max_tokens, recusa e erro do lote são falhas", () => {
    const r = respostaValida()
    r.arte.elogio = ["R1", "X9"]
    expect(conferirResultado(ok(r), { duasVersoes: false }).problemas).toContain("arte.elogio: id fora do padrão (X9)")
    const duas = ok(respostaValida(), { content: [{ type: "tool_use", name: "registrar_atributos", input: respostaValida() }, { type: "tool_use", name: "registrar_atributos", input: {} }] })
    expect(conferirResultado(duas, { duasVersoes: false }).problemas).toContain("ferramenta chamada 2 vezes")
    expect(conferirResultado(ok(respostaValida(), { stop_reason: "max_tokens" }), { duasVersoes: false }).problemas).toContain("cortada em max_tokens")
    expect(conferirResultado(ok(respostaValida(), { stop_reason: "refusal" }), { duasVersoes: false }).situacao).toBe("invalida")
    expect(conferirResultado({ tipo: "succeeded", mensagem: { content: [{ type: "text" }] } } as never, { duasVersoes: false }).problemas).toEqual(["sem tool_use"])
    expect(conferirResultado({ tipo: "errored", erro: { message: "x" } }, { duasVersoes: false }).situacao).toBe("invalida")
  })
})

describe("Níveis · interpretação", () => {
  it("Opinião e Arte saem das listas pelas regras do extrator dos testes", () => {
    expect([opiniaoPelasListas(2, 1), opiniaoPelasListas(1, 2), opiniaoPelasListas(2, 2), opiniaoPelasListas(0, 0)]).toEqual(["Elogiada", "Criticada", "Sem consenso", "Sem consenso"])
    expect([artePelasListas(4, 2), artePelasListas(4, 3), artePelasListas(2, 3), artePelasListas(1, 1), artePelasListas(0, 0)]).toEqual(["Muito boa", "Boa", "Fraca", "Ok", "Ok"])
    const r = respostaValida()
    r.arte = { ...r.arte, nivel: "Ok", elogio: ["R1", "R2", "A1", "R1"], critica: [] }
    const n = interpretarNiveis(conferirResultado(ok(r), { duasVersoes: false }), { duasVersoes: false })
    expect(n.atributos.arte).toMatchObject({ nivel: "Muito boa", nivelDaIa: "Ok", origem: "listas" })
  })

  it("ordem só nos ordenados; categoria fica sem ordem; a versão normal sai à parte", () => {
    const n = interpretarNiveis(conferirResultado(ok(respostaValida(true)), { duasVersoes: true }), { duasVersoes: true })
    expect(n.atributos.romance.ordem).toBe(2)
    expect(n.atributos.epoca.ordem).toBeNull()
    expect(n.conteudoAdultoVersaoNormal).toMatchObject({ nivel: "Beijo ou insinuação", ordem: 1, baixaConfianca: true })
  })

  it("baixa confiança fica por atributo; o nível vira número só pelo dono único", () => {
    const r = respostaValida()
    r.drama.baixa_confianca = true
    expect(interpretarNiveis(conferirResultado(ok(r), { duasVersoes: false }), { duasVersoes: false }).comBaixaConfianca).toEqual(["drama"])
    expect(nivelEmDegraus("romance", "Central")).toBe(10)
    expect(nivelEmDegraus("tragedia", "Secundária")).toBe(5)
    expect(nivelEmDegraus("epoca", "Passado")).toBeNull()
  })
})
