/**
 * Gera `lib/ai-evaluation/niveis/catalogo.generated.ts`: o catálogo dos 15 atributos (campo, nome, tipo, níveis, extras,
 * seção) derivado da ferramenta e do sistema congelados, SEM o texto deles. US$0, offline, sem rede nem banco.
 *
 *   node_modules/.bin/tsx --tsconfig tsconfig.smoke.json scripts/niveis/gerar-catalogo.ts
 *
 * Rodar depois de `gerar-assets.mjs`. O teste catalogo-gerado.test.ts reprova o catálogo que não bater com os assets.
 */
import fs from "node:fs"
import path from "node:path"
import { derivarAtributosDosAssets } from "@/lib/ai-evaluation/niveis/atributos-derivacao"
import { ORIGEM_DOS_ASSETS } from "@/lib/ai-evaluation/niveis/assets.generated"

const lista = derivarAtributosDosAssets().map((a) => ({ campo: a.campo, nome: a.nome, tipo: a.tipo, niveis: [...a.niveis], extras: [...a.extras], secao: a.secao }))
const saida = `// GERADO por scripts/niveis/gerar-catalogo.ts a partir da ferramenta e do sistema congelados (não edite à mão).
// Sistema ${ORIGEM_DOS_ASSETS.sistema.sha256} · ferramenta ${ORIGEM_DOS_ASSETS.ferramenta.sha256}.
// Só os dados do catálogo: sem o texto do prompt, para poder ir ao navegador.

import type { NiveisAtributo } from "@/lib/ai-evaluation/niveis/atributos-nomes"

export const NIVEIS_CATALOGO: readonly NiveisAtributo[] = ${JSON.stringify(lista, null, 2)}
`
const destino = path.resolve("lib/ai-evaluation/niveis/catalogo.generated.ts")
fs.writeFileSync(destino, saida)
console.log(`catálogo gerado: ${lista.length} atributos → ${path.relative(process.cwd(), destino)}`)
