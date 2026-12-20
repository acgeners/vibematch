/**
 * O planejador da incorporação da revisão das notas (`scripts/lib/incorporar-revisao.ts`): o que é gravado em cada obra
 * e o que vira conflito. As regras são as do app (conta da nota, Final, leitura liberada), importadas; aqui se confere
 * a ORDEM das proteções e que nenhum lado é sobrescrito.
 */
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { conferirExportacao, fechamentoDaExecucao, lerArgumentos, planejarObra } from "@/scripts/lib/incorporar-revisao"
import type { EstadoAtual, Estrelas, ObraExportada } from "@/scripts/lib/incorporar-revisao"

const COMPLETED = 1, ONGOING = 2, HIATUS = 3
const FINISHED = 1, READING = 2, WANT_TO_READ = 8

const est = (over: Partial<Estrelas> = {}): Estrelas => ({
  like_female_lead_score: 8, like_male_lead_score: 8, like_couple_score: 8, like_setting_score: 8,
  like_tone_score: 8, like_art_score: 8, like_pacing_score: 8, like_ending_score: null, ...over,
})
const obra = (over: Partial<ObraExportada> = {}): ObraExportada => ({
  id: "w1", titulo: "Obra", nota_no_satoria: 8, decisao: null, nota_revisada: null, fonte_da_nota_revisada: null,
  categorias_revisadas: { estrelas: est(), final_nao_se_aplica: false },
  categorias_originais: { estrelas: est(), final_nao_se_aplica: false }, ...over,
})
const hoje = (over: Partial<EstadoAtual> = {}): EstadoAtual => ({
  estrelas: est(), finalNaoSeAplica: false, nota: 8, statusPessoalId: FINISHED, capitulosLidos: 50, capitulosTotal: 50,
  publicacaoId: COMPLETED, ...over,
})
const revisada = (over: Partial<Estrelas>, na = false) => ({ categorias_revisadas: { estrelas: est(over), final_nao_se_aplica: na } })

describe("incorporar a revisão das notas: o plano por obra", () => {
  it("estrelas iguais às do SatorIA: nada a gravar", () => {
    expect(planejarObra(obra(), hoje()).tipo).toBe("nada")
  })

  it("categoria alterada: grava as estrelas e a nota pela conta do app (com o Final, quando avaliado)", () => {
    const d = planejarObra(obra(revisada({ like_couple_score: 6.5, like_ending_score: 10 })), hoje())
    expect(d.tipo).toBe("gravar")
    if (d.tipo !== "gravar") return
    // (8×6 + 6,5 + 10) / 8 = 8,06 → 8,1
    expect(d.notaDepois).toBe(8.1)
    expect(d.notaMuda).toBe(true)
    expect(d.origemDaNota).toBe("categorias")
    expect(d.mudancas.map((m) => m.chave)).toEqual(["like_couple_score", "like_ending_score"])
  })

  it("mudança dos dois lados: estrela mexida no SatorIA depois de 17/12 vira conflito, nada é gravado", () => {
    const d = planejarObra(obra(revisada({ like_tone_score: 6.5 })), hoje({ estrelas: est({ like_art_score: 10 }) }))
    expect(d.tipo).toBe("conflito")
    expect(d.tipo === "conflito" && d.motivo).toMatch(/like_art_score 8 → 10/)
  })

  it("o 'não se aplica' do Final mexido no SatorIA também é conflito", () => {
    expect(planejarObra(obra(), hoje({ finalNaoSeAplica: true })).tipo).toBe("conflito")
  })

  it("nota mexida no SatorIA depois da leitura de 18/12 é conflito", () => {
    expect(planejarObra(obra(revisada({ like_tone_score: 6.5 })), hoje({ nota: 7.5 })).tipo).toBe("conflito")
  })

  it("obra sem linha de categorias no SatorIA: a referência vazia bate com o vazio", () => {
    const vazia = { estrelas: est({ like_female_lead_score: null, like_male_lead_score: null, like_couple_score: null, like_setting_score: null,
      like_tone_score: null, like_art_score: null, like_pacing_score: null }), final_nao_se_aplica: false }
    const d = planejarObra(obra({ nota_no_satoria: null, categorias_originais: vazia }), hoje({ estrelas: null, nota: null }))
    expect(d.tipo).toBe("gravar")
    expect(d.tipo === "gravar" && [d.notaAntes, d.notaDepois]).toEqual([null, 8])
  })

  it("'não consigo avaliar com confiança': fica fora, nada gravado", () => {
    expect(planejarObra(obra({ ...revisada({ like_tone_score: 6.5 }), decisao: "sem_confianca" }), hoje()).tipo).toBe("fora")
  })

  it("nota direta com as 7 categorias completas: conflito (no SatorIA as categorias valem mais)", () => {
    const d = planejarObra(obra({ decisao: "nova_nota", fonte_da_nota_revisada: "direta", nota_revisada: 9 }), hoje())
    expect(d.tipo).toBe("conflito")
  })

  it("nota direta com as categorias incompletas: grava a nota direta", () => {
    const d = planejarObra(obra({ ...revisada({ like_art_score: null }), decisao: "nova_nota", fonte_da_nota_revisada: "direta", nota_revisada: 9 }),
      hoje({ estrelas: est({ like_art_score: null }) }))
    // a referência também não tinha Arte
    const ref = obra({ ...revisada({ like_art_score: null }), decisao: "nova_nota", fonte_da_nota_revisada: "direta", nota_revisada: 9,
      categorias_originais: { estrelas: est({ like_art_score: null }), final_nao_se_aplica: false } })
    const d2 = planejarObra(ref, hoje({ estrelas: est({ like_art_score: null }) }))
    expect(d.tipo).toBe("conflito") // a referência diz que tinha Arte e o SatorIA não tem
    expect(d2.tipo).toBe("gravar")
    expect(d2.tipo === "gravar" && [d2.origemDaNota, d2.notaDepois]).toEqual(["direta", 9])
  })

  it("categorias revisadas incompletas, sem nota direta: conflito (a nota não sairia delas)", () => {
    expect(planejarObra(obra(revisada({ like_art_score: null })), hoje()).tipo).toBe("conflito")
  })

  it("estrela fora da escala da tela: conflito", () => {
    expect(planejarObra(obra(revisada({ like_art_score: 7 })), hoje()).tipo).toBe("conflito")
  })

  describe("o Final, pela regra do app e com os status de hoje", () => {
    it("dar o Final em obra que não terminou de lançar: conflito, nada gravado", () => {
      const d = planejarObra(obra(revisada({ like_ending_score: 8 })), hoje({ publicacaoId: ONGOING, statusPessoalId: READING, capitulosLidos: 40 }))
      expect(d.tipo).toBe("conflito")
      expect(d.tipo === "conflito" && d.motivo).toMatch(/não terminou de lançar/)
    })

    it("dar o Final em obra concluída e lida até o fim: grava", () => {
      expect(planejarObra(obra(revisada({ like_ending_score: 8 })), hoje()).tipo).toBe("gravar")
    })

    it("o Final já dado numa obra em hiato: manter não muda nada; remover grava", () => {
      const comFinal = { categorias_originais: { estrelas: est({ like_ending_score: 8 }), final_nao_se_aplica: false } }
      const emHiato = hoje({ publicacaoId: HIATUS, estrelas: est({ like_ending_score: 8 }), nota: 8 })
      expect(planejarObra(obra({ ...comFinal, ...revisada({ like_ending_score: 8 }) }), emHiato).tipo).toBe("nada")
      expect(planejarObra(obra({ ...comFinal, ...revisada({ like_ending_score: 10 }) }), emHiato).tipo).toBe("conflito")
      expect(planejarObra(obra({ ...comFinal, ...revisada({ like_ending_score: null }) }), emHiato).tipo).toBe("gravar")
    })
  })

  it("leitura não liberada: as estrelas vão, a nota fica (como no escritor do app)", () => {
    const d = planejarObra(obra(revisada({ like_tone_score: 6.5 })), hoje({ statusPessoalId: WANT_TO_READ, capitulosLidos: 0, capitulosTotal: 100 }))
    expect(d.tipo).toBe("gravar")
    expect(d.tipo === "gravar" && d.notaMuda).toBe(false)
  })
})

describe("incorporar a revisão das notas: a exportação", () => {
  const boa = { formato: "satoria-revisao-notas/3", regras: { regra: "media_das_7_e_do_final_quando_avaliado" }, obras: [{ id: "a" }, { id: "b" }] }
  it("aceita a exportação do formato 3, pela regra nova", () => {
    expect(conferirExportacao(boa)).toEqual([])
  })
  it("recusa outro formato, outra regra e obra repetida", () => {
    expect(conferirExportacao({ ...boa, formato: "satoria-revisao-notas/2" })).toHaveLength(1)
    expect(conferirExportacao({ ...boa, regras: { regra: "media_das_7_sem_o_final" } })).toHaveLength(1)
    expect(conferirExportacao({ ...boa, obras: [{ id: "a" }, { id: "a" }] })).toHaveLength(1)
  })
})

describe("incorporar a revisão das notas: a linha de comando", () => {
  it("sem opção de modo é ensaio; --copiar e --execute exatos escolhem o modo", () => {
    expect(lerArgumentos(["--arquivo=a.json"])).toEqual({ ok: true, args: { arquivo: "a.json", plano: null, modo: "ensaio" } })
    expect(lerArgumentos(["--arquivo=a.json", "--copiar"])).toMatchObject({ ok: true, args: { modo: "copiar" } })
    expect(lerArgumentos(["--execute", "--arquivo=a.json", "--plano=p.json"])).toEqual({ ok: true, args: { arquivo: "a.json", plano: "p.json", modo: "executar" } })
  })

  it.each([
    [["--arquivo=a", "--execute=false"], "não aceita valor"],
    [["--arquivo=a", "--execute="], "não aceita valor"],
    [["--arquivo=a", "--execute=true"], "não aceita valor"],
    [["--arquivo=a", "--copiar=0"], "não aceita valor"],
    [["--arquivo=a", "--executar"], "desconhecida"],
    [["--arquivo=a", "-execute"], "não reconhecido"],
    [["--arquivo=a", "—execute"], "não reconhecido"],
    [["--arquivo=a", "execute"], "não reconhecido"],
    [["--arquivo=a", "--Execute"], "não reconhecido"],
    [["--arquivo=a", "--execute", "--execute"], "repetido"],
    [["--arquivo=a", "--arquivo=b"], "repetido"],
    [["--arquivo=a", "--execute", "--copiar"], "juntos"],
    [["--arquivo"], "precisa de valor"],
    [["--arquivo="], "precisa de valor"],
    [["--arquivo=a", "--plano"], "precisa de valor"],
    [["--execute"], "faltou --arquivo"],
  ])("recusa %j", (argv, motivo) => {
    const r = lerArgumentos(argv)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.erro).toContain(motivo)
  })

  // O script real, sem credencial nenhuma no ambiente: recusar tem de acontecer antes de existir cliente.
  const rodar = (...argv: string[]) =>
    spawnSync(path.join(process.cwd(), "node_modules/.bin/tsx"), ["--tsconfig", "tsconfig.smoke.json", "scripts/incorporar-revisao-de-notas.ts", ...argv], {
      cwd: process.cwd(), env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "test" }, encoding: "utf8", timeout: 60_000,
    })

  it("o script recusa --execute=false com a saída 2, antes de criar o cliente", () => {
    const r = rodar("--arquivo=x.json", "--execute=false")
    expect(r.status).toBe(2)
    expect(r.stderr).toContain("argumentos recusados: --execute não aceita valor")
    expect(r.stderr).not.toContain("supabaseUrl")
  }, 60_000)

  it("argumentos válidos passam da leitura (o ensaio segue sendo o padrão)", () => {
    const r = rodar("--arquivo=x.json")
    expect(r.status).not.toBe(2)
    expect(r.stderr).not.toContain("argumentos recusados")
  }, 60_000)
})

describe("incorporar a revisão das notas: o fim do --execute", () => {
  it("recálculo marcado: saída 0", () => {
    expect(fechamentoDaExecucao(3, 2, null)).toEqual({ codigo: 0, texto: "✓ 3 obras incorporadas e conferidas (2 notas mudaram); recálculo marcado." })
  })

  it("falha ao marcar o recálculo: saída 3, sem afirmar sucesso e sem mandar repetir a incorporação", () => {
    const fim = fechamentoDaExecucao(3, 2, "permission denied")
    expect(fim.codigo).toBe(3)
    expect(fim.texto).toContain("3 obras incorporadas e conferidas")
    expect(fim.texto).toContain("o recálculo NÃO foi marcado")
    expect(fim.texto).toContain("permission denied")
    expect(fim.texto).toContain("não repita a incorporação")
    expect(fim.texto).toContain("npm run recalc:scores:cloud")
    expect(fim.texto).not.toContain("recálculo marcado")
    expect(fim.texto.startsWith("✓")).toBe(false)
  })

  it("o script só anuncia o fim por essa função, e a saída sai dela", () => {
    const fonte = readFileSync(path.join(process.cwd(), "scripts/incorporar-revisao-de-notas.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
    expect(fonte).not.toContain("recálculo marcado")
    expect(fonte).toMatch(/fechamentoDaExecucao\(gravar\.length, comNota\.length, erroDoRecalculo\)/)
    expect(fonte).toMatch(/process\.exitCode = fim\.codigo/)
  })
})
