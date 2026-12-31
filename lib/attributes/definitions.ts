// ============================================================
// As DEFINIÇÕES oficiais dos atributos em níveis — derivadas do sistema congelado
// ============================================================
// Cada seção do sistema da configuração B ("### N. NOME — campo `x`") traz a **Pergunta** do atributo e a
// tabela "nível | quando". O guia mostra exatamente isso: uma cópia à mão divergiria do que a IA leu.
// Falha ALTO se a tabela não casar com os níveis da ferramenta (`NIVEIS_ATRIBUTOS`).
// Só do servidor: lê o sistema inteiro. Quem as mostra é o guia (/guide/attributes), um server component.

import "server-only"
import { LEVEL_ATTRIBUTES } from "@/lib/attributes/levels"
import { NIVEIS_SISTEMA } from "@/lib/ai-evaluation/niveis/config"

export interface LevelDefinition {
  campo: string
  nome: string
  tipo: "ordenado" | "categoria"
  secao: number
  /** O que o atributo responde (a linha "Pergunta" da seção). */
  pergunta: string
  /** A tabela da seção, na ordem da ferramenta. */
  niveis: Array<{ nivel: string; quando: string }>
}

function secaoDe(campo: string): string {
  const ini = NIVEIS_SISTEMA.search(new RegExp(`^### \\d+\\. .+ — campo \`${campo}\`$`, "m"))
  if (ini < 0) throw new Error(`definições: sem seção para ${campo}`)
  const resto = NIVEIS_SISTEMA.slice(ini + 4)
  const fim = resto.search(/^#{2,3} /m)
  return NIVEIS_SISTEMA.slice(ini, fim < 0 ? undefined : ini + 4 + fim)
}

export function buildLevelDefinitions(): LevelDefinition[] {
  return LEVEL_ATTRIBUTES.map((a) => {
    const s = secaoDe(a.campo)
    const pergunta = /\*\*Pergunta:\*\*\s*([\s\S]*?)(?:\n\s*\n|\n\|)/.exec(s)?.[1]?.replace(/\s+/g, " ").trim()
    if (!pergunta) throw new Error(`definições: ${a.campo} sem "Pergunta"`)
    const linhas = [...s.matchAll(/^\| ([^|]+?) \| ([^|]+?) \|$/gm)]
      .map((m) => ({ nivel: m[1].trim(), quando: m[2].trim() }))
      .filter((l) => l.nivel !== "nível" && !/^-+$/.test(l.nivel))
    const porNivel = new Map(linhas.map((l) => [l.nivel, l.quando]))
    const niveis = a.niveis.map((n) => {
      const quando = porNivel.get(n)
      if (!quando) throw new Error(`definições: ${a.campo} — o nível "${n}" da ferramenta não está na tabela do sistema`)
      return { nivel: n, quando }
    })
    return { campo: a.campo, nome: a.nome, tipo: a.tipo, secao: a.secao, pergunta, niveis }
  })
}
