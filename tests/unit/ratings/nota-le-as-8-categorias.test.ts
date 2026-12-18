import { describe, it, expect } from "vitest"
import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"

/**
 * A nota das categorias é a média das 7 obrigatórias e do Final, quando avaliado (`computeTasteUserScore`).
 * Quem LÊ as categorias do banco para chegar a ela tem de pedir as 8 (`TASTE_SCORE_KEYS`): pedindo só as 7
 * (`TASTE_LABEL_KEYS`), o Final não chega à conta e a nota volta à média antiga — sem erro nenhum. Foi a
 * armadilha do escritor do estado de leitura e do script de alinhamento.
 *
 * Deriva os arquivos do git: o próximo leitor entra na varredura sozinho.
 */
function arquivos(): string[] {
  return execSync("git ls-files '*.ts' '*.tsx' '*.mjs'", { encoding: "utf8" })
    .split("\n")
    .filter((f) => f && !f.startsWith("tests/") && f !== "server/queries/pilot-taste.ts")
}

/** Os argumentos de cada `.select(` do arquivo, com parênteses balanceados. */
function selects(fonte: string): string[] {
  const out: string[] = []
  for (let i = fonte.indexOf(".select("); i >= 0; i = fonte.indexOf(".select(", i + 1)) {
    let nivel = 0
    let j = i + ".select".length
    for (; j < fonte.length; j++) {
      if (fonte[j] === "(") nivel++
      else if (fonte[j] === ")" && --nivel === 0) break
    }
    out.push(fonte.slice(i + ".select(".length, j))
  }
  return out
}

function leiturasSoDas7(fonte: string): string[] {
  if (!fonte.includes("computeTasteUserScore(")) return []
  return selects(fonte).filter((s) => s.includes("TASTE_LABEL_KEYS"))
}

describe("quem calcula a nota das categorias lê as 8", () => {
  it("a varredura acha a forma do defeito (contraprova)", () => {
    const antigo = `const { data } = await sb.from("pilot_taste_scores").select(["work_id", ...TASTE_LABEL_KEYS].join(", "))
      const label = computeTasteUserScore(t)`
    expect(leiturasSoDas7(antigo)).toHaveLength(1)
    expect(leiturasSoDas7(antigo.replace("TASTE_LABEL_KEYS", "TASTE_SCORE_KEYS"))).toHaveLength(0)
  })

  it("nenhum arquivo do app ou dos scripts lê só as 7 para calcular a nota", () => {
    const achados = arquivos().flatMap((f) => leiturasSoDas7(readFileSync(f, "utf8")).map(() => f))
    expect(achados).toEqual([])
  })

  it("os dois leitores conhecidos estão na varredura (a rede não está vazia)", () => {
    const leem = arquivos().filter((f) => {
      const fonte = readFileSync(f, "utf8")
      return fonte.includes("computeTasteUserScore(") && selects(fonte).some((s) => s.includes("TASTE_SCORE_KEYS"))
    })
    expect(leem).toEqual(expect.arrayContaining(["server/queries/user-work-state.ts", "scripts/restaurar-nota-das-categorias.ts"]))
  })
})
