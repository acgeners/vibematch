#!/usr/bin/env node
/**
 * Mostra o último relatório da verificação semanal de capas (`scripts/capas-semanal.ts`).
 *
 *   npm run capas:conferir
 *
 * SÓ LEITURA, e só do disco (`.backups/capas-semanal-*`): US$0, nenhuma chamada ao banco.
 * Existe porque o log do agente (`~/Library/Logs/animedb-capas.log`) ninguém lê — mesma razão do
 * `backup:conferir`.
 */
import fs from "node:fs"
import path from "node:path"
import { BASE, listarFamilia } from "./lib/backups-retencao.mjs"

const nomes = listarFamilia("capas-semanal")
if (nomes.length === 0) {
  console.log("Nenhuma rodada da verificação semanal de capas em .backups/ (ela só grava com --execute).")
  process.exit(0)
}

const lista = (titulo, itens, linha) => {
  console.log(`\n${titulo} (${itens.length})`)
  for (const i of itens) console.log(`  ${linha(i)}`)
}

const nome = nomes[0]
let r
try {
  r = JSON.parse(fs.readFileSync(path.join(BASE, nome, "relatorio.json"), "utf8"))
} catch (e) {
  console.error(`🔴 ${nome}: relatório ilegível (${e.message})`)
  process.exit(1)
}

console.log(`Última rodada: ${r.geradoEm}  (${nomes.length} guardada(s) em .backups/)`)
if (!r.completo) console.log("🔴 INCOMPLETA: as gravações não terminaram. Esta rodada não confirma a próxima.")
const c = r.contagens ?? {}
console.log(`Capas: viva ${c.viva ?? "?"} · morta ${c.morta ?? "?"} · bloqueada ${c.bloqueada ?? "?"} · sem resposta ${c.indeterminada ?? "?"}`)
if (r.arquivamentoSuspenso) console.log("🔴 Arquivamento SUSPENSO nesta rodada: passou do teto (ver o log da execução).")

const marca = (x) => (x.ok === false ? "✗ " : "")
lista("Capa principal trocada", r.trocas ?? [], (t) => `${marca(t)}${t.titulo}\n    de:   ${t.de}\n    para: ${t.para}`)
lista("Arquivadas (link morto em duas rodadas)", r.arquivadas ?? [], (a) => `${marca(a)}${a.titulo}: ${a.url}`)
lista("Restauradas (voltaram a carregar)", r.restauradas ?? [], (a) => `${marca(a)}${a.titulo}: ${a.url}`)
lista("Obras em que NENHUMA capa carrega (precisam de capa nova)", r.semCapa ?? [], (s) => `${s.titulo}  (${s.capas} capa(s))`)
lista("Obras sem nenhuma capa cadastrada", r.semCapaCadastrada ?? [], (s) => s.titulo)

const falhas = [...(r.trocas ?? []), ...(r.arquivadas ?? []), ...(r.restauradas ?? [])].filter((x) => x.ok === false)
if (falhas.length) console.log(`\n🔴 ${falhas.length} gravação(ões) falharam (marcadas com ✗). A rodada seguinte tenta de novo.`)
