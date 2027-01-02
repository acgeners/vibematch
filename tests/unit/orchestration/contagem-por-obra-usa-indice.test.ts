import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

/**
 * Função do banco com filtro opcional — `x IS NULL OR col = ANY (x)`, onde NULL quer dizer "todas" —
 * só usa o índice quando o planejador CONHECE o valor de `x`.
 *
 * 🔴 Em `language sql` ele não conhece: a função é embutida na consulta do PostgREST, onde o
 * argumento chega de um JSON, e o banco lê a tabela inteira até para um id. Foi o caso de
 * `work_card_counts` da migration 122 à 236 — medido na nuvem em 01/01/2027: 1 obra ~38 ms e
 * 500 obras ~290 ms, contra ~12 e ~34 ms em plpgsql. Em plpgsql SEM `force_custom_plan` o plano
 * genérico em cache volta ao valor desconhecido, e a varredura volta calada.
 *
 * O teste lê a definição VIGENTE (a migration mais recente que cria a função) de TODA função das
 * migrations, para a próxima que usar o filtro nascer cobrada.
 */

const MIGRATIONS = join(__dirname, "../../../supabase/migrations")

const CRIA = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?(\w+)\s*\(/gi

type Definicao = { fn: string; arquivo: string; cabecalho: string; corpo: string }

/** `sql` sem comentários de linha (eles citam o filtro ao explicá-lo). */
function lerSemComentarios(arquivo: string): string {
  return readFileSync(join(MIGRATIONS, arquivo), "utf8").replace(/--[^\n]*/g, "")
}

/** Cabeçalho (até o `as $tag$`) e corpo de uma definição que começa em `i`. */
function recortar(sql: string, i: number): { cabecalho: string; corpo: string } | null {
  const resto = sql.slice(i)
  const abre = resto.match(/\bas\s+(\$\w*\$)/i)
  if (!abre || abre.index === undefined) return null
  const inicioCorpo = abre.index + abre[0].length
  const fim = resto.indexOf(abre[1], inicioCorpo)
  if (fim < 0) return null
  return { cabecalho: resto.slice(0, abre.index), corpo: resto.slice(inicioCorpo, fim) }
}

/** A definição mais recente de cada função criada nas migrations. */
function definicoesVigentes(): { vigentes: Definicao[]; ilegiveis: string[] } {
  const arquivos = readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()
  const porFuncao = new Map<string, Definicao>()
  const ilegiveis = new Set<string>()
  for (const arquivo of arquivos) {
    const sql = lerSemComentarios(arquivo)
    for (const m of sql.matchAll(CRIA)) {
      const fn = m[1].toLowerCase()
      const partes = recortar(sql, m.index ?? 0)
      if (!partes) {
        ilegiveis.add(`${arquivo}: ${fn}`)
        continue
      }
      ilegiveis.forEach((x) => x.endsWith(`: ${fn}`) && ilegiveis.delete(x))
      porFuncao.set(fn, { fn, arquivo, ...partes })
    }
  }
  return { vigentes: [...porFuncao.values()], ilegiveis: [...ilegiveis] }
}

/** O filtro que só usa índice com o valor conhecido: `<arg> IS NULL OR <col> = ANY (<arg>)`. */
const FILTRO_OPCIONAL = /\b(\w+)\s+is\s+null\s+or\s+[\w.]+\s*=\s*any\s*\(\s*\1\s*\)/i

/** O que falta para o filtro opcional usar o índice; lista vazia = ok. */
function problemasDoFiltroOpcional(cabecalho: string, corpo: string): string[] {
  if (!FILTRO_OPCIONAL.test(corpo)) return []
  const problemas: string[] = []
  if (!/\blanguage\s+plpgsql\b/i.test(cabecalho)) {
    problemas.push("não é plpgsql: em SQL a função é embutida e o PostgREST passa o argumento sem valor conhecido")
  }
  if (!/\bset\s+plan_cache_mode\s*(?:=|to)\s*'?force_custom_plan'?/i.test(cabecalho)) {
    problemas.push("sem `set plan_cache_mode = force_custom_plan`: o plano genérico volta a varrer a tabela")
  }
  return problemas
}

describe("função com filtro opcional (`x IS NULL OR col = ANY (x)`) usa o índice", () => {
  const { vigentes, ilegiveis } = definicoesVigentes()
  const comFiltro = vigentes.filter((d) => FILTRO_OPCIONAL.test(d.corpo))

  it("toda definição vigente foi lida (uma pulada escaparia da régua)", () => {
    expect(vigentes.length).toBeGreaterThan(20)
    expect(ilegiveis).toEqual([])
  })

  it("work_card_counts está entre as que usam o filtro (senão o teste passa por vacuidade)", () => {
    expect(comFiltro.map((d) => d.fn)).toContain("work_card_counts")
  })

  it("cada uma é plpgsql com force_custom_plan", () => {
    const erros = comFiltro.flatMap((d) =>
      problemasDoFiltroOpcional(d.cabecalho, d.corpo).map((p) => `${d.fn} (${d.arquivo}): ${p}`),
    )
    expect(erros).toEqual([])
  })

  it("a régua reprova a definição da 122, a que varria", () => {
    const sql = lerSemComentarios("122_work_card_counts_rpc.sql")
    const partes = recortar(sql, sql.search(/create\s+or\s+replace\s+function\s+work_card_counts\s*\(/i))
    expect(partes).not.toBeNull()
    expect(problemasDoFiltroOpcional(partes!.cabecalho, partes!.corpo)).toHaveLength(2)
  })

  it("filtro sem argumento opcional não é cobrado", () => {
    expect(problemasDoFiltroOpcional("language sql stable", "where wt.work_id = any (work_ids)")).toEqual([])
  })
})
