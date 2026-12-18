import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

/**
 * De QUEM é a avaliação pessoal que vai para o modelo — a família [[gotcha-anonimo-vira-dono]].
 *
 * - Perfil de gosto: o MESMO usuário de que `getRatedWorksForProfile` lê a nota. Outro id ali
 *   colaria as categorias de uma pessoa nas notas de outra.
 * - Deep Dive: o usuário da SESSÃO, nunca `getCurrentUserId()` (que sem sessão cai no dono e
 *   poria as categorias dele no prompt de outra pessoa).
 *
 * Casa o FATO (o identificador que chega ao leitor é o mesmo que filtra a nota / vem da sessão), não
 * o nome da variável: renomear não reprova, trocar a origem reprova.
 */

const semComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
const ler = (p: string) => semComentarios(readFileSync(p, "utf8"))

function corpoDe(src: string, assinatura: string): string {
  const i = src.indexOf(assinatura)
  if (i < 0) throw new Error(`não achei ${assinatura}`)
  const proxima = src.indexOf("\nexport ", i + assinatura.length)
  const proximaInterna = src.indexOf("\nasync function ", i + assinatura.length)
  const fim = [proxima, proximaInterna].filter((n) => n > 0).sort((a, b) => a - b)[0] ?? src.length
  return src.slice(i, fim)
}

/** O 1º argumento de cada chamada a `loadOwnAssessments(` no trecho. */
function primeirosArgumentos(trecho: string): string[] {
  return [...trecho.matchAll(/loadOwnAssessments\(\s*([^,]+?)\s*,/g)].map((m) => m[1].trim())
}

describe("perfil de gosto", () => {
  const corpo = corpoDe(ler("server/queries/recommendations.ts"), "export async function getRatedWorksForProfile(")

  it("lê a avaliação com o mesmo id que filtra a nota", () => {
    const filtro = corpo.match(/\.eq\("user_work_state\.user_id",\s*(\w+)\)/)?.[1]
    expect(filtro, "o filtro da nota sumiu").toBeTruthy()
    const args = primeirosArgumentos(corpo)
    expect(args.length, "getRatedWorksForProfile não lê mais a avaliação pessoal").toBeGreaterThan(0)
    for (const a of args) expect(a).toBe(filtro)
  })
})

describe("Deep Dive", () => {
  const src = ler("server/queries/deep-dive.ts")

  for (const fn of ["async function fetchWorkBundle(", "async function fetchSimilarsForWork("]) {
    it(`${fn.replace("async function ", "").replace("(", "")} usa o usuário da sessão`, () => {
      const corpo = corpoDe(src, fn)
      const args = primeirosArgumentos(corpo)
      expect(args.length, `${fn} não lê mais a avaliação pessoal`).toBeGreaterThan(0)
      for (const a of args) {
        if (/^await getSessionUserId\(\)$/.test(a)) continue
        // variável: tem de ter sido atribuída de getSessionUserId() no mesmo corpo
        const origem = new RegExp(`const\\s+${a}\\s*=\\s*await\\s+getSessionUserId\\(\\)`)
        expect(corpo, `${a} não vem de getSessionUserId()`).toMatch(origem)
      }
      expect(corpo).not.toMatch(/loadOwnAssessments\([^)]*getCurrentUserId/)
    })
  }
})
