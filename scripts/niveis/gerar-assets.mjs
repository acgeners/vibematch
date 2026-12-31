#!/usr/bin/env node
/**
 * Gera `lib/ai-evaluation/niveis/assets.generated.ts` a partir dos arquivos CONGELADOS da configuração B (US$0, offline).
 *
 * A configuração aprovada (27/12/2026) é a B no Opus 5.5 com effort medium. O texto do sistema e a ferramenta são os de
 * `piloto-configuracoes-2026-12-22/etapa0/configuracoes/B/`, byte a byte, e as tabelas de tags de Conteúdo Adulto são as que
 * o montador da entrada usou. Este script só copia: confere o sha256 de cada fonte contra o valor congelado e PARA se algum
 * não bater. Nada é reformulado.
 *
 * Uso (da raiz do repo): node scripts/niveis/gerar-assets.mjs --auditoria=<pasta Auditoria>   (ou NIVEIS_AUDITORIA=<pasta>)
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const arg = (k) => (process.argv.find((x) => x.startsWith(`--${k}=`)) || "").slice(k.length + 3)
const AUD = arg("auditoria") || process.env.NIVEIS_AUDITORIA
if (!AUD) throw new Error("informe a pasta Auditoria: --auditoria=<pasta> ou NIVEIS_AUDITORIA=<pasta>")
const PIL = path.join(AUD, "consolidacao-2026-12-20/base-N-2026-12-20/ampliacao-extremos-2026-12-21/piloto-configuracoes-2026-12-22")
const ATR = path.join(AUD, "atributos-revisao-2026-12")
const FONTES = {
  sistema: { arquivo: path.join(PIL, "etapa0/configuracoes/B/SISTEMA.txt"), sha256: "85221d83d4b1218c6fc3ad193d5cd8e9bfe65a18ec0e72f70c5cc625a6fa9caf" },
  ferramenta: { arquivo: path.join(PIL, "etapa0/configuracoes/B/FERRAMENTA.json"), sha256: "b2d4f2315f60316dbc4c3bae6b7e7d4e843d2375a36cda0f100e341a8613ec9e" },
  tagsAdulto: { arquivo: path.join(ATR, "base/TAGS-CONTEUDO-ADULTO.md"), sha256: null },
  v3Trechos: { arquivo: path.join(ATR, "configuracao-candidata-2026-12-10/CONTEUDO-ADULTO-V3-TRECHOS.json"), sha256: null },
  v3Tags: { arquivo: path.join(ATR, "configuracao-candidata-2026-12-10/TAGS-CONTEUDO-ADULTO-CANDIDATA.json"), sha256: null },
}
for (const f of Object.values(FONTES)) {
  if (/LACRADO|NAO-ABRIR|PROTEGIDO|SELAD|RESERVAD/i.test(f.arquivo)) throw new Error(`fonte proibida: ${f.arquivo}`)
}
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex")
const ler = (p) => fs.readFileSync(p, "utf8")
const txt = Object.fromEntries(Object.entries(FONTES).map(([k, f]) => [k, ler(f.arquivo)]))
for (const [k, f] of Object.entries(FONTES)) {
  if (f.sha256 && sha(txt[k]) !== f.sha256) throw new Error(`${k}: sha256 não confere com o congelado (${sha(txt[k]).slice(0, 8)})`)
}

// Grupos A (ato) e A6 (preliminares), lidos como `grupos_adulto()` de prompt-novo/montar-entradas.py
const partes = txt.tagsAdulto.split(/^## ([A-Z0-9]+) — .*$/m)
const grupos = {}
for (let i = 1; i < partes.length; i += 2) {
  grupos[partes[i]] = [...new Set(partes[i + 1].split(/\r?\n/).filter((l) => l.startsWith("| ") && !l.startsWith("| tag")).map((l) => l.split("|")[1].trim()))].sort()
}
if (grupos.A?.length !== 86 || grupos.A6?.length !== 8) throw new Error(`grupos de adulto inesperados: A=${grupos.A?.length} A6=${grupos.A6?.length}`)

// Passo v3 do Conteúdo Adulto, lido como montar-entradas-candidata.py
const T = JSON.parse(txt.v3Trechos).entrada
const G = JSON.parse(txt.v3Tags)
const tipoPorTag = {}
for (const [k, v] of Object.entries(G.grupos)) if (k in G.linha_da_entrada) for (const t of v) tipoPorTag[t] = G.linha_da_entrada[k]
if (T.linhas_novas.length !== 4 || T.ordem_dos_tipos.length !== 4 || !T.linhas_novas.every((l) => l.includes("{lista}"))) throw new Error("trechos v3 inesperados")

const origem = Object.fromEntries(Object.entries(FONTES).map(([k, f]) => [k, { arquivo: path.relative(AUD, f.arquivo), sha256: sha(txt[k]) }]))
const saida = `// GERADO por scripts/niveis/gerar-assets.mjs — NÃO EDITAR À MÃO.
// Cópia byte a byte da configuração B aprovada em 27/12/2026 (sistema 85221d83…, ferramenta b2d4f231…) e das tabelas de
// tags que o montador da entrada usou. Os sha256 ficam conferidos em tests/unit/ai-evaluation/niveis/assets-congelados.test.ts.
// Só do servidor: o texto do prompt não vai ao navegador (tests/unit/attributes/prompt-fora-do-navegador.test.ts).

import "server-only"

export const ORIGEM_DOS_ASSETS = ${JSON.stringify(origem, null, 2)} as const

/** Texto do sistema da configuração B, byte a byte (sha256 85221d83…). */
export const SISTEMA_B: string = ${JSON.stringify(txt.sistema)}

/** Ferramenta \`registrar_atributos\` da configuração B, byte a byte (sha256 b2d4f231…). */
export const FERRAMENTA_B_JSON: string = ${JSON.stringify(txt.ferramenta)}

/** Tags não inferidas que mostram o ato (grupo A) e as preliminares (grupo A6), como \`grupos_adulto()\` de 09/12. */
export const TAGS_ADULTO_ATO: readonly string[] = ${JSON.stringify(grupos.A)}
export const TAGS_ADULTO_PRELIMINARES: readonly string[] = ${JSON.stringify(grupos.A6)}

/** Passo v3 do Conteúdo Adulto (adotado em 17/12/2026): linhas e tipos de tag. */
export const V3_TRECHOS = ${JSON.stringify(T, null, 2)} as const
export const V3_TIPO_POR_TAG: Readonly<Record<string, string>> = ${JSON.stringify(tipoPorTag)}
`
const destino = path.resolve("lib/ai-evaluation/niveis/assets.generated.ts")
fs.writeFileSync(destino, saida)
console.log(`assets gerados: ${path.relative(process.cwd(), destino)} · sistema ${txt.sistema.length} chars · ferramenta ${txt.ferramenta.length} · A ${grupos.A.length} · A6 ${grupos.A6.length} · tipos ${Object.keys(tipoPorTag).length}`)
console.log(JSON.stringify(Object.fromEntries(Object.entries(origem).map(([k, v]) => [k, v.sha256.slice(0, 16)]))))
