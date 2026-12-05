import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { SCORE_SOURCES } from "@/types/domain"

/**
 * A origem da nota (`category_scores.source`) é lista FECHADA nos dois lados: o CHECK
 * `category_scores_source_valid` no banco e `SCORE_SOURCES` no código.
 *
 * 🔴 Divergir não dá erro onde se escreve o código: origem só no código vira escrita recusada
 * pelo banco em produção; origem só no banco vira linha que o código não sabe creditar (a página
 * mostra a nota sem dizer quem a decidiu). A migration 230 acrescentou `curator_corrected` aos
 * dois lados; este teste deriva o lado do banco da ÚLTIMA migration que redefine o CHECK, para a
 * próxima origem não entrar só num deles.
 */
const DIR = join(process.cwd(), "supabase/migrations")

function numero(arquivo: string): number {
  return Number.parseInt(arquivo, 10)
}

function listaDoCheck(sql: string): string[] | null {
  const trechos = [...sql.matchAll(/add\s+constraint\s+category_scores_source_valid([\s\S]*?);/gi)]
  const ultimo = trechos.at(-1)?.[1]
  if (!ultimo) return null
  return [...ultimo.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
}

function ultimaListaDoBanco(): { arquivo: string; origens: string[] } {
  const arquivos = readdirSync(DIR)
    .filter((f) => f.endsWith(".sql") && Number.isFinite(numero(f)))
    .sort((a, b) => numero(a) - numero(b) || a.localeCompare(b))
  let achado: { arquivo: string; origens: string[] } | null = null
  for (const arquivo of arquivos) {
    const origens = listaDoCheck(readFileSync(join(DIR, arquivo), "utf8"))
    if (origens) achado = { arquivo, origens }
  }
  if (!achado) throw new Error("nenhuma migration define category_scores_source_valid")
  return achado
}

describe("origem da nota: banco e código", () => {
  it("SCORE_SOURCES é exatamente a lista do CHECK da última migration que o redefine", () => {
    const { arquivo, origens } = ultimaListaDoBanco()
    expect([...SCORE_SOURCES].sort(), `lista do banco em ${arquivo}`).toEqual([...origens].sort())
  })

  it("a extração lê as duas formas usadas nas migrations (IN e ARRAY)", () => {
    expect(listaDoCheck("ALTER TABLE x ADD CONSTRAINT category_scores_source_valid CHECK (source IN ('a','b_c'));"))
      .toEqual(["a", "b_c"])
    expect(listaDoCheck(
      "alter table x add constraint category_scores_source_valid\n  check (source = any (array['a'::text, 'b'::text]));",
    )).toEqual(["a", "b"])
    expect(listaDoCheck("alter table x drop constraint if exists category_scores_source_valid;")).toBeNull()
  })
})
