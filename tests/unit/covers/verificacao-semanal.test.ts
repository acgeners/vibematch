import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import type { EstadoDaCapa } from "@/lib/server/covers/cover-liveness"
import {
  DIAS_ENTRE_RODADAS,
  FRACAO_MAXIMA_DE_MORTAS,
  arquivamentoSuspenso,
  capasAArquivar,
  capasARestaurar,
  melhorCandidata,
  mortasDaRodada,
  naOrdemDaTela,
  pontuacaoParaEscolha,
  rodadaQueConfirma,
  semCapaQueCarrega,
  situacaoDaObra,
} from "@/lib/server/covers/cover-sweep"
import type { CapaDaObra } from "@/lib/server/covers/cover-sweep"
import { pickCoverUrls } from "@/lib/work-derived"

/**
 * As regras da verificação semanal de capas (`scripts/capas-semanal.ts`). O que importa é o que
 * NÃO acontece: bloqueio nunca arquiva, "sem resposta" nunca decide, uma rodada sozinha nunca
 * arquiva, e a arquivada pela curadoria nunca volta sozinha.
 */

const capa = (id: string, url: string, extra: Partial<CapaDaObra> = {}): CapaDaObra => ({
  id,
  url,
  source: "mangadex",
  isPrimary: false,
  position: 0,
  ...extra,
})
const estados = (m: Record<string, EstadoDaCapa>) => (u: string): EstadoDaCapa => m[u] ?? "indeterminada"
const DIA = 24 * 60 * 60 * 1000
const agora = new Date("2026-12-07T08:30:00Z")
const diasAtras = (n: number) => new Date(agora.getTime() - n * DIA).toISOString()

describe("a ordem da tela tem um dono só", () => {
  it("naOrdemDaTela segue o pickCoverUrls (principal primeiro, depois position)", () => {
    const capas = [capa("a", "u-a", { position: 2 }), capa("b", "u-b", { position: 0 }), capa("c", "u-c", { isPrimary: true, position: 5 })]
    const daTela = pickCoverUrls(capas.map((c) => ({ url: c.url, is_primary: c.isPrimary, position: c.position })))
    expect(naOrdemDaTela(capas).map((c) => c.url)).toEqual(daTela)
    expect(daTela).toEqual(["u-c", "u-b", "u-a"])
  })
})

describe("situação da obra", () => {
  const capas = [capa("p", "principal", { isPrimary: true }), capa("x", "outra", { position: 1 }), capa("y", "terceira", { position: 2 })]

  it("exibida bloqueada + outra viva ⇒ há troca, a obra não está sem capa", () => {
    const e = estados({ principal: "bloqueada", outra: "viva", terceira: "morta" })
    const s = situacaoDaObra(capas, e)!
    expect(s.exibidaNaoCarrega).toBe(true)
    expect(s.alternativasVivas.map((c) => c.url)).toEqual(["outra"])
    expect(semCapaQueCarrega(s)).toBe(false)
  })

  it("nenhuma carrega e todas responderam ⇒ obra sem capa", () => {
    const s = situacaoDaObra(capas, estados({ principal: "morta", outra: "bloqueada", terceira: "morta" }))!
    expect(semCapaQueCarrega(s)).toBe(true)
  })

  it("🔴 nenhuma viva, mas alguma SEM RESPOSTA ⇒ não é anunciada como sem capa", () => {
    const s = situacaoDaObra(capas, estados({ principal: "morta", outra: "indeterminada", terceira: "bloqueada" }))!
    expect(semCapaQueCarrega(s)).toBe(false)
  })

  it("exibida viva ⇒ nada a fazer", () => {
    const s = situacaoDaObra(capas, estados({ principal: "viva", outra: "morta", terceira: "morta" }))!
    expect(s.exibidaNaoCarrega).toBe(false)
  })

  it("exibida sem resposta ⇒ não conta como 'não carrega'", () => {
    const s = situacaoDaObra(capas, estados({ principal: "indeterminada", outra: "viva" }))!
    expect(s.exibidaNaoCarrega).toBe(false)
  })

  it("obra sem capa cadastrada ⇒ null", () => {
    expect(situacaoDaObra([], estados({}))).toBeNull()
  })
})

describe("escolha da nova principal", () => {
  it("a medida vence; sem medida perde para qualquer medível; cache do Google por último", () => {
    expect(pontuacaoParaEscolha("https://cdn.x/a.jpg", 3.2)).toBe(3.2)
    expect(pontuacaoParaEscolha("https://cdn.x/a.jpg", null)).toBe(-1)
    expect(pontuacaoParaEscolha("https://encrypted-tbn0.gstatic.com/images?q=1", null)).toBe(-2)
  })

  it("empate fica com a primeira (a ordem da tela)", () => {
    expect(melhorCandidata([{ id: 1, pontuacao: 1 }, { id: 2, pontuacao: 1 }])!.id).toBe(1)
    expect(melhorCandidata([{ id: 1, pontuacao: 1 }, { id: 2, pontuacao: 2 }])!.id).toBe(2)
    expect(melhorCandidata([])).toBeNull()
  })
})

describe("confirmação em duas rodadas", () => {
  it("só confirma a rodada com 5+ dias; usa a mais recente delas", () => {
    const rodadas = [
      { geradoEm: diasAtras(1), mortas: [] },
      { geradoEm: diasAtras(7), mortas: [] },
      { geradoEm: diasAtras(14), mortas: [] },
    ]
    expect(rodadaQueConfirma(rodadas, agora)!.geradoEm).toBe(diasAtras(7))
    expect(rodadaQueConfirma([{ geradoEm: diasAtras(DIAS_ENTRE_RODADAS - 1), mortas: [] }], agora)).toBeNull()
    expect(rodadaQueConfirma([], agora)).toBeNull()
  })

  const porObra = new Map([
    ["w1", [capa("c1", "morta-de-novo"), capa("c2", "morta-so-agora", { position: 1 }), capa("c3", "bloqueada-de-novo", { position: 2 })]],
  ])
  const e = estados({ "morta-de-novo": "morta", "morta-so-agora": "morta", "bloqueada-de-novo": "bloqueada" })
  const anterior = {
    geradoEm: diasAtras(7),
    mortas: [
      { workId: "w1", url: "morta-de-novo" },
      // estava morta antes e hoje está bloqueada: bloqueio não confirma nada
      { workId: "w1", url: "bloqueada-de-novo" },
    ],
  }

  it("arquiva só o que deu 404 NAS DUAS rodadas", () => {
    expect(capasAArquivar({ porObra, estado: e, confirmacao: anterior }).map((c) => c.url)).toEqual(["morta-de-novo"])
  })

  it("🔴 sem rodada que confirma, a primeira rodada só REGISTRA", () => {
    expect(capasAArquivar({ porObra, estado: e, confirmacao: null })).toEqual([])
    expect(mortasDaRodada(porObra, e).map((m) => m.url).sort()).toEqual(["morta-de-novo", "morta-so-agora"])
  })

  it("🔴 sem resposta nesta rodada quebra a sequência", () => {
    const semResposta = estados({ "morta-de-novo": "indeterminada" })
    expect(capasAArquivar({ porObra, estado: semResposta, confirmacao: anterior })).toEqual([])
    expect(mortasDaRodada(porObra, semResposta)).toEqual([])
  })

  it("a mesma URL em OUTRA obra não confirma nada", () => {
    const outraObra = { geradoEm: diasAtras(7), mortas: [{ workId: "w2", url: "morta-de-novo" }] }
    expect(capasAArquivar({ porObra, estado: e, confirmacao: outraObra })).toEqual([])
  })

  it("morte em massa suspende o arquivamento; o acúmulo medido (74 de 5.144) passa", () => {
    expect(arquivamentoSuspenso(74, 5144)).toBe(false)
    // a rota do proxy sumindo: toda capa proxied responde 404
    expect(arquivamentoSuspenso(3000, 5144)).toBe(true)
    expect(arquivamentoSuspenso(0, 0)).toBe(true)
    expect(FRACAO_MAXIMA_DE_MORTAS).toBeLessThanOrEqual(0.1)
  })
})

describe("restauração", () => {
  it("só volta a arquivada automaticamente que está VIVA; bloqueada não prova nada", () => {
    const arquivadas = [
      { workId: "w1", url: "voltou", source: "mangadex" },
      { workId: "w1", url: "bloqueada", source: "comix" },
      { workId: "w1", url: "segue-morta", source: "mangadex" },
    ]
    const e = estados({ voltou: "viva", bloqueada: "bloqueada", "segue-morta": "morta" })
    expect(capasARestaurar(arquivadas, e).map((a) => a.url)).toEqual(["voltou"])
  })

  it("o script só lê do arquivo as AUTOMÁTICAS: a da curadoria nunca volta sozinha", () => {
    const src = readFileSync("scripts/capas-semanal.ts", "utf8")
    expect(src).toMatch(/\{ coluna: "archived_by", valor: "automatico" \}/)
    // e a remoção do arquivo na restauração também filtra pela marca
    expect(src).toMatch(/\.eq\("archived_by", "automatico"\)/)
  })
})

describe("a migration e o formulário preservam quem arquivou", () => {
  it("a migration 229 cria archived_by com default curadoria e o CHECK dos dois valores", () => {
    const sql = readFileSync("supabase/migrations/229_work_cover_archive_quem_arquivou.sql", "utf8")
    expect(sql).toMatch(/archived_by TEXT NOT NULL DEFAULT 'curadoria'/)
    expect(sql).toMatch(/CHECK \(archived_by IN \('curadoria', 'automatico'\)\)/)
  })

  it("🔴 o formulário grava por DIFERENÇA: não apaga todas as arquivadas da obra", () => {
    const src = readFileSync("server/actions/works.ts", "utf8")
    const corpo = src.slice(src.indexOf("async function syncArchivedCovers"), src.indexOf("async function syncExternalCovers"))
    // apagar sem filtrar por URL desarquivaria tudo e perderia a marca `automatico`
    expect(corpo).not.toMatch(/\.delete\(\)\s*\.eq\("work_id", workId\)\s*\n\s*if/)
    expect(corpo).toMatch(/\.delete\(\)\s*\.eq\("work_id", workId\)\s*\.in\("url", restauradas\)/)
  })
})
