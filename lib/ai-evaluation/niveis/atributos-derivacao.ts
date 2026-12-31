// A derivação dos 15 atributos a partir da ferramenta e do sistema CONGELADOS: a lista de níveis de cada um é o `enum`
// da ferramenta, na ordem em que a ferramenta os declara; a seção sai do título no sistema. Só do servidor (lê o prompt).
// É ela que gera `catalogo.generated.ts` (scripts/niveis/gerar-catalogo.ts) e que o teste usa para conferir o catálogo.
import "server-only"
import { NIVEIS_FERRAMENTA, NIVEIS_SISTEMA } from "@/lib/ai-evaluation/niveis/config"
import { NIVEIS_CATEGORICOS, NIVEIS_NOMES } from "@/lib/ai-evaluation/niveis/atributos-nomes"
import type { NiveisAtributo } from "@/lib/ai-evaluation/niveis/atributos-nomes"

export function derivarAtributosDosAssets(): readonly NiveisAtributo[] {
  const props = NIVEIS_FERRAMENTA.input_schema.properties
  const secoes = new Map<string, number>()
  for (const m of NIVEIS_SISTEMA.matchAll(/^### (\d+)\. .+ — campo `([a-z_]+)`$/gm)) secoes.set(m[2], Number(m[1]))
  const lista: NiveisAtributo[] = []
  for (const [campo, def] of Object.entries(props)) {
    if (campo === "resumo") continue
    const niveis = def.properties?.nivel?.enum
    if (!niveis?.length) throw new Error(`ferramenta: ${campo} sem enum de nível`)
    const secao = secoes.get(campo)
    if (!secao) throw new Error(`sistema: nenhuma seção para o campo ${campo}`)
    const nome = NIVEIS_NOMES[campo]
    if (!nome) throw new Error(`atributo sem nome: ${campo}`)
    const base = new Set(["nivel", "baixa_confianca", "justificativa"])
    lista.push({
      campo,
      nome,
      tipo: (NIVEIS_CATEGORICOS as readonly string[]).includes(campo) ? "categoria" : "ordenado",
      niveis: Object.freeze([...niveis]),
      extras: Object.freeze((def.required ?? []).filter((c) => !base.has(c))),
      secao,
    })
  }
  return Object.freeze(lista.sort((a, b) => a.secao - b.secao))
}

