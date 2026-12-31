import { describe, expect, it } from "vitest"
import { derivarAtributosDosAssets } from "@/lib/ai-evaluation/niveis/atributos-derivacao"
import { NIVEIS_CATALOGO } from "@/lib/ai-evaluation/niveis/catalogo.generated"
import { NIVEIS_ATRIBUTOS } from "@/lib/ai-evaluation/niveis/atributos"
import { ORIGEM_DOS_ASSETS } from "@/lib/ai-evaluation/niveis/assets.generated"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

/**
 * O catálogo que vai ao navegador (`catalogo.generated.ts`) é o MESMO que a ferramenta e o sistema congelados definem.
 * Se os assets mudarem e o catálogo não for regenerado (scripts/niveis/gerar-catalogo.ts), a tela e o avaliador
 * passariam a falar de níveis diferentes — reprova aqui.
 */
describe("catálogo gerado dos 15 atributos", () => {
  const plano = (xs: readonly { campo: string; nome: string; tipo: string; niveis: readonly string[]; extras: readonly string[]; secao: number }[]) =>
    xs.map((a) => ({ campo: a.campo, nome: a.nome, tipo: a.tipo, niveis: [...a.niveis], extras: [...a.extras], secao: a.secao }))

  it("é idêntico à derivação a partir dos assets congelados", () => {
    expect(plano(NIVEIS_CATALOGO)).toEqual(plano(derivarAtributosDosAssets()))
    expect(plano(NIVEIS_ATRIBUTOS)).toEqual(plano(NIVEIS_CATALOGO))
  })

  it("foi gerado dos assets EM VIGOR (os sha256 no cabeçalho)", () => {
    const src = readFileSync(resolve(process.cwd(), "lib/ai-evaluation/niveis/catalogo.generated.ts"), "utf8")
    expect(src).toContain(ORIGEM_DOS_ASSETS.sistema.sha256)
    expect(src).toContain(ORIGEM_DOS_ASSETS.ferramenta.sha256)
  })

  it("não carrega texto do prompt (só nomes, níveis e campos)", () => {
    const src = readFileSync(resolve(process.cwd(), "lib/ai-evaluation/niveis/catalogo.generated.ts"), "utf8")
    expect(src.length).toBeLessThan(8000)
    expect(src).not.toMatch(/Pergunta|### \d+\.|justificativa deve|description/)
  })
})
