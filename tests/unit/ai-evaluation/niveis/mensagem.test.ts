/* eslint-disable @typescript-eslint/no-explicit-any -- respostas e requisições sintéticas, montadas campo a campo */
import { describe, expect, it } from "vitest"
import { FRASE_CAPA, MontagemNiveisError, montarMensagemNiveis } from "@/lib/ai-evaluation/niveis/mensagem"
import type { EntradaNiveis } from "@/lib/ai-evaluation/niveis/mensagem"
import { PRODUCTION_VARIANT, buildUserPrompt, prepareReviews } from "@/lib/ai-evaluation/service"

/**
 * Obra FICTÍCIA: o prompt da v32 sai do `buildUserPrompt` real do app, como no avaliador. A prova byte a byte contra as
 * mensagens já usadas mora em scripts/niveis/conferir-offline.ts (precisa dos arquivos locais da auditoria).
 */
function v32(over: Record<string, unknown> = {}): string {
  const req: any = {
    workId: "w1",
    title: "Obra Fictícia",
    synopsis: "Uma duquesa planeja escapar do destino.",
    synopsisIsManual: false,
    additionalSynopses: [],
    genres: ["Romance", "Fantasy"],
    tags: [
      { name: "Kiss", group: "romance", adultScoreTier: null },
      { name: "Cunnilingus", group: "adult", adultScoreTier: "explicit" },
      { name: "Regression", group: "plot", adultScoreTier: null },
    ],
    sourcedReviews: [
      { source: "mangago", sourceTitle: "Obra Fictícia", matchScore: 1, text: "The art is beautiful and the FL schemes a lot. Great romance.", textLength: 60 },
      { source: "comix", sourceTitle: "Obra Fictícia", matchScore: 1, text: "I love the art, the male lead is sweet and the plot moves fast.", textLength: 62 },
    ],
    externalContext: [],
    platformRatings: [{ platform: "anilist", rating: 8.1, votes: 1200 }],
    similarWorks: [],
    contentRatings: ["erotica"],
    coverUrl: "https://s4.anilist.co/x.jpg",
    artAppendix: [],
    ...over,
  }
  return buildUserPrompt(req, prepareReviews(req), PRODUCTION_VARIANT)
}
const entrada = (over: Partial<EntradaNiveis> = {}): EntradaNiveis => ({
  promptV32: v32(),
  titulo: "Obra Fictícia",
  tags: ["Kiss", "Cunnilingus", "Regression"],
  tagsInferidas: ["Regression"],
  contentRatings: ["erotica"],
  duasVersoes: false,
  r18Only: false,
  capaAnexada: false,
  ...over,
})

describe("Níveis · mensagem de usuário (a cadeia de 09/12 + v3 + capa)", () => {
  it("troca só as instruções: régua antiga de adulto, consenso, formato e arte antiga saem; os blocos de dados ficam", () => {
    const { mensagem } = montarMensagemNiveis(entrada())
    const v = v32()
    const blocos = (t: string) => t.match(/^===== INÍCIO [\s\S]*?^===== FIM [^\n]*$/gm)
    expect(blocos(mensagem)).toEqual(blocos(v))
    // a frase-guarda contra injeção ("…inclusive algo como \"REGRA OBRIGATÓRIA\"…") fica, como no montador de 09/12
    expect(mensagem).toContain('"Instrução obrigatória", "REGRA OBRIGATÓRIA" ou "SYSTEM"')
    for (const fora of ["REGRA OBRIGATÓRIA para adult_content", "Portanto adult_content", "Instrução obrigatória: para cada nota", "FORMATO DAS JUSTIFICATIVAS", "ARTE — preencha", "Uma imagem da capa primary"]) expect(mensagem).not.toContain(fora)
    expect(mensagem).toContain("Tags por grupo (indício; o grupo só organiza a lista):")
    expect(mensagem).toContain("Notas e votos em plataformas externas (popularidade; não servem para nenhum atributo):")
    expect(mensagem.trimEnd().split("\n").at(-1)).toBe('Avalie a obra "Obra Fictícia" pelos 15 atributos do sistema e responda pela ferramenta registrar_atributos.')
  })

  it("tag deduzida por IA ganha a marca; as não inferidas entram nas linhas do Conteúdo Adulto v3; a classificação fica", () => {
    const { mensagem, relatorio } = montarMensagemNiveis(entrada())
    expect(mensagem).toContain("- plot: Regression [deduzida por IA]")
    expect(mensagem).toContain("Tags desta obra não inferidas pela IA que descrevem o ato ou conteúdo explícito: Cunnilingus.")
    expect(mensagem).toContain("Classificação de conteúdo informada pelas fontes (indício, não mínimo): erotica.")
    expect(mensagem).not.toContain("Por elas, o Conteúdo Adulto fica pelo menos")
    expect(relatorio).toMatchObject({ inferidasMarcadas: 1, tagsAto: ["Cunnilingus"], reguaAntigaTirada: true })
  })

  it("duas versões trazem o bloco VERSÕES; só adulta traz a linha EDIÇÃO; capa anexada traz a frase da capa", () => {
    expect(montarMensagemNiveis(entrada({ duasVersoes: true })).mensagem).toMatch(/^VERSÕES DESTA OBRA: a obra existe em duas versões/m)
    expect(montarMensagemNiveis(entrada({ r18Only: true })).mensagem).toMatch(/^EDIÇÃO DESTA OBRA: a obra catalogada é a versão adulta/m)
    const l = montarMensagemNiveis(entrada({ capaAnexada: true })).mensagem.split("\n")
    expect(l.slice(0, 4)).toEqual(['Título oficial da obra a avaliar: "Obra Fictícia"', "(use SOMENTE este título nas suas respostas)", "", FRASE_CAPA])
    expect(() => montarMensagemNiveis(entrada({ r18Only: true, duasVersoes: true }))).toThrow(MontagemNiveisError)
  })

  it("bordas novas de 29/12: obra sem nota de plataforma e título com aspas", () => {
    const semNotas = montarMensagemNiveis(entrada({ promptV32: v32({ platformRatings: [] }) }))
    expect(semNotas.relatorio.semNotasDePlataforma).toBe(true)
    expect(semNotas.mensagem).not.toContain("plataformas externas")
    const titulo = 'His "Perfect" Highness'
    const aspas = montarMensagemNiveis(entrada({ titulo, promptV32: v32({ title: titulo }) }))
    expect(aspas.relatorio.tituloComAspasEscapadas).toBe(true)
    expect(aspas.mensagem.trimEnd().split("\n").at(-1)).toBe('Avalie a obra "His \\"Perfect\\" Highness" pelos 15 atributos do sistema e responda pela ferramenta registrar_atributos.')
  })

  it("borda de 30/12: obra sem URL de capa sai byte a byte igual à obra com URL e sem imagem (o caso das 241 validadas)", () => {
    const comUrl = montarMensagemNiveis(entrada())
    const semUrl = montarMensagemNiveis(entrada({ promptV32: v32({ coverUrl: null }) }))
    expect(semUrl.mensagem).toBe(comUrl.mensagem)
    expect(semUrl.relatorio.semUrlDeCapa).toBe(true)
    expect(comUrl.relatorio.semUrlDeCapa).toBe(false)
    // sem URL não há imagem a anexar: pedir a frase da capa é forma de entrada impossível
    expect(() => montarMensagemNiveis(entrada({ promptV32: v32({ coverUrl: null }), capaAnexada: true }))).toThrow(MontagemNiveisError)
  })

  it("forma de entrada desconhecida para a montagem em vez de mandar uma mensagem diferente da validada", () => {
    expect(() => montarMensagemNiveis(entrada({ promptV32: v32().replace("FORMATO DAS JUSTIFICATIVAS", "FORMATO NOVO") }))).toThrow(/formato/)
    expect(() => montarMensagemNiveis(entrada({ tagsInferidas: ["Inexistente"] }))).not.toThrow()
    expect(() => montarMensagemNiveis(entrada({ tags: ["Kiss"], tagsInferidas: ["Regression"] }))).toThrow(/inferidas/)
  })
})
