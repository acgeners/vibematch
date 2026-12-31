// Os 15 atributos dos Níveis, DERIVADOS da ferramenta congelada (nunca escritos à mão de novo): a lista de níveis de cada
// um é o `enum` da ferramenta, na ordem em que a ferramenta os declara. Uma segunda cópia dos níveis divergiria da
// ferramenta no primeiro ajuste de texto — a família "dois critérios pro mesmo fato".
//
// 🔴 Desde 30/12/2026 a derivação roda no SERVIDOR (`atributos-derivacao.ts`) e gera `catalogo.generated.ts`, só com os
// dados: este módulo é lido por componentes cliente e, derivando aqui, levava o sistema e a ferramenta inteiros para o
// navegador. O teste tests/unit/ai-evaluation/niveis/catalogo-gerado.test.ts reprova o catálogo que não bater com os
// assets (regenerar: scripts/niveis/gerar-catalogo.ts).

import { NIVEIS_CATALOGO } from "@/lib/ai-evaluation/niveis/catalogo.generated"
import type { NiveisAtributo } from "@/lib/ai-evaluation/niveis/atributos-nomes"

export { NIVEIS_CATEGORICOS, NIVEIS_DE_RECEPCAO, NIVEIS_NOMES } from "@/lib/ai-evaluation/niveis/atributos-nomes"
export type { NiveisAtributo, NiveisTipo } from "@/lib/ai-evaluation/niveis/atributos-nomes"

/** Os 15, na ordem do sistema (seção 1 a 15). */
export const NIVEIS_ATRIBUTOS: readonly NiveisAtributo[] = Object.freeze(
  NIVEIS_CATALOGO.map((a) => Object.freeze({ ...a, niveis: Object.freeze([...a.niveis]), extras: Object.freeze([...a.extras]) })),
)

export const NIVEIS_CAMPOS: readonly string[] = NIVEIS_ATRIBUTOS.map((a) => a.campo)

export function niveisAtributo(campo: string): NiveisAtributo {
  const a = NIVEIS_ATRIBUTOS.find((x) => x.campo === campo)
  if (!a) throw new Error(`atributo desconhecido: ${campo}`)
  return a
}

/** Os níveis de Conteúdo Adulto que a regra 18+ da versão única chama de explícitos ("O ato, pouco" ou acima). */
export function niveisExplicitosDeConteudoAdulto(): readonly string[] {
  const n = niveisAtributo("conteudo_adulto").niveis
  const i = n.indexOf("O ato, pouco")
  if (i < 0) throw new Error("Conteúdo Adulto sem o nível \"O ato, pouco\"")
  return n.slice(i)
}
