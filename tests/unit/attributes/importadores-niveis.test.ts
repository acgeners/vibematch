import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { CHAVES_PAGAS, LOCAL_NIVEIS_URL, decidirAlvo, exigirAutorizacao, hashDoPlano, semChavesPagas } from "@/scripts/niveis-integracao/lib/importacao"
import { associacoesAceitas, codigoNoFormatoDoApp } from "@/scripts/niveis-integracao/lib/coleta"
import type { Associacao } from "@/scripts/niveis-integracao/lib/coleta"

const NUVEM = "https://abcdefghijklmnopqrst.supabase.co"
const env = (url: string) => ({ NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: "k" })

describe("importadores dos Níveis · alvo declarado e conferido nos dois sentidos", () => {
  it("sem --alvo recusa (nenhum padrão escolhe o banco)", () => {
    expect(() => decidirAlvo([], env(LOCAL_NIVEIS_URL))).toThrow(/declare o alvo/)
  })
  it("local só com a URL do stack dos Níveis; nuvem só com URL de projeto Supabase não local", () => {
    expect(decidirAlvo(["--alvo=local"], env(LOCAL_NIVEIS_URL)).alvo).toBe("local")
    expect(decidirAlvo(["--alvo=nuvem"], env(NUVEM)).alvo).toBe("nuvem")
    expect(() => decidirAlvo(["--alvo=local"], env(NUVEM))).toThrow(/--alvo=local/)
    expect(() => decidirAlvo(["--alvo=local"], env("http://127.0.0.1:54321"))).toThrow(/--alvo=local/)
    expect(() => decidirAlvo(["--alvo=nuvem"], env(LOCAL_NIVEIS_URL))).toThrow(/URL é local/)
    expect(() => decidirAlvo(["--alvo=nuvem"], env("https://exemplo.com"))).toThrow(/não é de um projeto Supabase/)
    expect(() => decidirAlvo(["--alvo=nuvem"], {})).toThrow(/--env-file/)
  })
})

describe("gravar exige o plano revisto e a autorização escrita", () => {
  const plano = { tipo: "x", inserir: [{ b: 2, a: 1 }] }
  const sha = hashDoPlano(plano)
  it("o hash não depende da ordem das chaves", () => {
    expect(hashDoPlano({ inserir: [{ a: 1, b: 2 }], tipo: "x" })).toBe(sha)
    expect(hashDoPlano({ tipo: "x", inserir: [{ a: 1, b: 3 }] })).not.toBe(sha)
  })
  it("sem --gravar é ensaio; com --gravar, plano igual + 5 palavras de autorização", () => {
    expect(exigirAutorizacao([], sha).gravar).toBe(false)
    expect(() => exigirAutorizacao(["--gravar"], sha)).toThrow(/--plano/)
    expect(() => exigirAutorizacao(["--gravar", "--plano=outro", '--autorizacao=a b c d e'], sha)).toThrow(/o plano mudou/)
    expect(() => exigirAutorizacao(["--gravar", `--plano=${sha}`, "--autorizacao=sim"], sha)).toThrow(/autorizacao/)
    expect(exigirAutorizacao(["--gravar", `--plano=${sha}`, "--autorizacao=Ana autorizou em 31/12 a publicação"], sha)).toEqual({ gravar: true, autorizacao: "Ana autorizou em 31/12 a publicação" })
  })
  it("as chaves de serviços pagos saem do processo", () => {
    const e: Record<string, string | undefined> = { ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "y", OUTRA: "z" }
    semChavesPagas(e)
    for (const k of CHAVES_PAGAS) expect(e[k]).toBeUndefined()
    expect(e.OUTRA).toBe("z")
  })
})

describe("associações novas: formato do app e escolha", () => {
  it("o Kitsu só é buscado pelo número; endereço em texto não serve", () => {
    expect(codigoNoFormatoDoApp("kitsu", "58260")).toBe(true)
    expect(codigoNoFormatoDoApp("kitsu", "eonni-ibeon-saeng")).toBe(false)
    expect(codigoNoFormatoDoApp("mangadex", "73886188-f459-4b80-8781-66a60520b420")).toBe(true)
    expect(codigoNoFormatoDoApp("animeplanet", "it-was-all-a-mistake")).toBe(true)
  })
  const a = (classe: Associacao["classe"], fonte: string): Associacao => ({ workId: "w", titulo: "t", fonte, codigo: "1", por: [], forca: "", classe, motivo: "" })
  const todas = [a("duas_plataformas", "myanimelist"), a("uma_plataforma_destino_conferido", "anilist"), a("precisa_confirmacao", "kitsu")]
  it("sem a opção recusa (sem padrão); 'conferidas' nunca inclui a que precisa de confirmação", () => {
    expect(() => associacoesAceitas([], todas)).toThrow(/declare as associações/)
    expect(associacoesAceitas(["--associacoes=nenhuma"], todas).aceitas).toEqual([])
    expect(associacoesAceitas(["--associacoes=duas-plataformas"], todas).aceitas.map((x) => x.fonte)).toEqual(["myanimelist"])
    expect(associacoesAceitas(["--associacoes=conferidas"], todas).aceitas.map((x) => x.fonte)).toEqual(["myanimelist", "anilist"])
    expect(() => associacoesAceitas(["--associacoes=todas"], todas)).toThrow(/nenhuma, duas-plataformas ou conferidas/)
  })
})

describe("os importadores não chamam nada pago nem enriquecem", () => {
  const SCRIPTS = ["importar-avaliacoes.ts", "importar-reviews.ts", "importar-vinculos.ts", "lib/importacao.ts", "lib/coleta.ts"]
  const PROIBIDOS = [
    /@\/lib\/ai\//, /@\/lib\/ai-evaluation\/service/, /@\/server\//, /saveWorkReviews/, /markRecalcPending/, /fetchExternal/,
    /@\/lib\/external\/(?!persist-reviews|types)/, /createLoggedMessage/, /anthropic/i,
  ]
  for (const s of SCRIPTS) {
    it(`${s}: nenhum import de IA, de server action, de conector ou de recálculo`, () => {
      const src = readFileSync(resolve(process.cwd(), "scripts/niveis-integracao", s), "utf8")
      const imports = src.split("\n").filter((l) => /^\s*import\b/.test(l)).join("\n")
      for (const p of PROIBIDOS) expect(imports, `${s} importa ${p}`).not.toMatch(p)
    })
  }
  it("os três entram por semChavesPagas() e decidirAlvo() antes de criar o cliente", () => {
    for (const s of SCRIPTS.slice(0, 3)) {
      const src = readFileSync(resolve(process.cwd(), "scripts/niveis-integracao", s), "utf8")
      const main = src.slice(src.indexOf("async function main()"))
      expect(main.indexOf("semChavesPagas()"), s).toBeGreaterThan(-1)
      expect(main.indexOf("semChavesPagas()"), s).toBeLessThan(main.indexOf("cliente("))
      expect(main.indexOf("decidirAlvo("), s).toBeLessThan(main.indexOf("cliente("))
      expect(main.indexOf("preConferirEsquema("), s).toBeGreaterThan(main.indexOf("cliente("))
    }
  })
  it("nenhum dos três apaga linha fora do --desfazer", () => {
    for (const s of SCRIPTS.slice(0, 3)) {
      const src = readFileSync(resolve(process.cwd(), "scripts/niveis-integracao", s), "utf8")
      const semDesfazer = src.replace(/\/\*\* O inverso[\s\S]*?\n}\n/g, "").replace(/if \(d\) \{[\s\S]*?\n  }\n/g, "").replace(/if \(paraDesfazer\) \{[\s\S]*?\n  }\n/g, "").replace(/async function desfazer[\s\S]*?\n}\n/g, "")
      expect(semDesfazer, `${s} apaga fora do desfazer`).not.toMatch(/\.delete\(\)/)
    }
  })
})

describe("importação da etapa prioritária: pasta viva ou cópia estável", () => {
  const src = readFileSync(resolve(process.cwd(), "scripts/niveis-integracao/importar-avaliacoes.ts"), "utf8")
  it("na pasta viva, RODANDO no ESTADO continua recusando", () => {
    expect(src).toMatch(/if \(\/RODANDO\/\.test\(estado\)\) throw new Error/)
  })
  it("a cópia só vale com o manifesto íntegro, e resposta sem sublote concluído aborta", () => {
    expect(src).toMatch(/COPIA-ESTAVEL\.json/)
    expect(src).toMatch(/m\.integra !== true\) throw/)
    expect(src).toMatch(/if \(!evaluatedAt\) throw new Error\(`\$\{p\}: sem data do lote`\)/)
  })
})
