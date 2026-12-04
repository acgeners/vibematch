/**
 * Verificação SEMANAL das capas do catálogo. Roda sozinha pelo agente do launchd
 * (`scripts/launchd/com.geners.animedb-capas.plist`), como o backup.
 *
 * O que ela faz, numa passada (as regras moram em `lib/server/covers/cover-sweep.ts`):
 *
 *   1. troca a capa PRINCIPAL quando a exibida não carrega e há outra que carrega;
 *   2. arquiva a capa que deu 404/410 nesta rodada E na rodada anterior (marcada `automatico`);
 *   3. devolve ao catálogo a capa arquivada automaticamente que voltou a carregar;
 *   4. lista as obras em que nenhuma capa carrega (curadoria: capa nova).
 *
 * A pergunta "carrega?" é feita pelo MESMO caminho que a tela usa (`sondarCapa`): hosts proxied
 * pelo `/api/image-proxy` do app em produção, os demais direto, como um navegador.
 *
 * 🔴 ALVO: NUVEM — grava no catálogo (`work_covers`, `work_cover_archive`). O agente usa
 * `.env.supabase-cloud` (alvo fixo; o `.env.local` é um interruptor).
 *
 *   # ensaio (PADRÃO): imprime o plano, não grava nada e não conta como rodada
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/capas-semanal.ts
 *
 *   # o que o agente roda
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.supabase-cloud scripts/capas-semanal.ts --execute --avisar
 *
 *   # o último relatório (só lê o disco)
 *   npm run capas:conferir
 *
 * ⚠️ US$0: só HTTP contra os CDNs de capa e o proxy do app. Nenhuma chamada de modelo.
 *
 * ⚠️ A confirmação de "morta" vem do relatório da rodada anterior, gravado em
 * `.backups/capas-semanal-<stamp>/relatorio.json`. Só rodada `--execute` grava relatório e conta;
 * o ensaio só lê.
 */
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { createClient } from "@supabase/supabase-js"
import { APP_DE_PRODUCAO, sondarCapa } from "@/lib/server/covers/cover-liveness"
import type { EstadoDaCapa } from "@/lib/server/covers/cover-liveness"
import { measureCover, scoreCover } from "@/lib/server/covers/measure-cover"
import {
  FRACAO_MAXIMA_DE_MORTAS,
  arquivamentoSuspenso as rodadaSuspeita,
  capasAArquivar,
  capasARestaurar,
  melhorCandidata,
  mortasDaRodada,
  pontuacaoParaEscolha,
  rodadaQueConfirma,
  semCapaQueCarrega,
  situacaoDaObra,
} from "@/lib/server/covers/cover-sweep"
import type { CapaArquivada, CapaDaObra, RodadaRegistrada } from "@/lib/server/covers/cover-sweep"
// O dono da retenção de `.backups` é ÚNICO — ver scripts/lib/backups-retencao.mjs.
import { BASE, listarFamilia, podar } from "./lib/backups-retencao.mjs"
import { criarFunil } from "./lib/funil.mjs"
import { exigeAlvoNuvem } from "./lib/exige-alvo-nuvem"

const EXECUTAR = process.argv.includes("--execute")
const AVISAR = process.argv.includes("--avisar")
const APP = (
  process.argv.find((a) => a.startsWith("--app="))?.slice("--app=".length) ?? APP_DE_PRODUCAO
).replace(/\/+$/, "")
// Baixo de propósito: os hosts proxied são perguntados ao servidor do app em produção, uma
// máquina pequena servindo leitores ao mesmo tempo.
const CONCORRENCIA = 8
const FAMILIA = "capas-semanal"

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
})

interface Relatorio {
  geradoEm: string
  modo: "execute"
  alvo: string
  app: string
  /** `false` enquanto as gravações não terminaram. Relatório incompleto não confirma rodada. */
  completo: boolean
  contagens: Record<string, number>
  trocas: Array<{ workId: string; titulo: string; de: string; para: string; largura: number | null; ok?: boolean }>
  arquivadas: Array<{ workId: string; titulo: string; url: string; ok?: boolean }>
  arquivamentoSuspenso: boolean
  restauradas: Array<{ workId: string; titulo: string; url: string; ok?: boolean }>
  semCapa: Array<{ workId: string; titulo: string; capas: number }>
  semCapaCadastrada: Array<{ workId: string; titulo: string }>
  indeterminadasPorHost: Record<string, number>
  /** As capas `morta` desta rodada: é o que a rodada seguinte lê para confirmar. */
  mortas: RodadaRegistrada["mortas"]
}

/** Lê uma tabela inteira, em páginas de 1000 ordenadas por chave única (o PostgREST corta em 1000 calado). */
async function lerTudo<T>(
  tabela: string,
  colunas: string,
  filtro?: { coluna: string; valor: string | boolean },
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const base = sb.from(tabela).select(colunas)
    const filtrada = filtro ? base.eq(filtro.coluna, filtro.valor) : base
    const { data, error } = await filtrada.order("id").range(from, from + 999)
    if (error) throw new Error(`${tabela}: ${error.message}`)
    if (!data?.length) break
    out.push(...(data as unknown as T[]))
    if (data.length < 1000) break
  }
  return out
}

async function emLotes<T>(itens: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < itens.length; i += n) {
    await Promise.all(itens.slice(i, i + n).map(fn))
    if (process.stderr.isTTY) process.stderr.write(`${Math.min(i + n, itens.length)}/${itens.length}\r`)
  }
}

/** Relatórios completos de rodadas anteriores (`--execute`), do mais novo ao mais velho. */
function rodadasAnteriores(): RodadaRegistrada[] {
  const out: RodadaRegistrada[] = []
  for (const nome of listarFamilia(FAMILIA)) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(BASE, nome, "relatorio.json"), "utf8")) as Relatorio
      if (r.modo === "execute" && r.completo && Array.isArray(r.mortas)) out.push({ geradoEm: r.geradoEm, mortas: r.mortas })
    } catch {
      /* relatório ilegível ou ausente: não confirma nada */
    }
  }
  return out
}

function avisarNoMac(mensagem: string): void {
  const texto = mensagem.replace(/["\\]/g, "")
  spawnSync("osascript", ["-e", `display notification "${texto}" with title "SatorIA · capas"`])
}

function hostDe(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return "?"
  }
}

async function main() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    console.error("FATAL: sem credenciais — use --env-file=.env.supabase-cloud (ou .env.local)")
    process.exit(1)
  }
  // Gravar no banco local descartável jogaria a rodada fora no próximo `db:pull`, e o relatório
  // dela confirmaria arquivamentos na nuvem que nunca foram perguntados lá.
  if (EXECUTAR) exigeAlvoNuvem("npm run capas:semanal:agente")
  const alvo = process.env.NEXT_PUBLIC_SUPABASE_URL
  console.log(`alvo: ${alvo}`)
  console.log(`capas proxied perguntadas a: ${APP}/api/image-proxy`)
  console.log(EXECUTAR ? "modo: EXECUTAR (grava)\n" : "modo: ensaio (--execute para gravar)\n")

  // A coluna `archived_by` (migration 229) é o que separa o arquivamento automático do da
  // curadoria. Sem ela, arquivar marcaria tudo como curadoria e nada voltaria sozinho.
  let temMarca = true
  {
    const { error } = await sb.from("work_cover_archive").select("archived_by").limit(1)
    if (error) {
      if (EXECUTAR) {
        console.error(`FATAL: work_cover_archive.archived_by indisponível (${error.message}). Aplique a migration 229.`)
        process.exit(1)
      }
      temMarca = false
      console.log(`⚠️  sem a migration 229 (${error.message}): o ensaio segue sem ler arquivadas automáticas.\n`)
    }
  }

  // A máquina do Fly dorme; sem aquecer, as primeiras sondas pagariam o cold start e poderiam
  // sair `indeterminada`.
  await fetch(`${APP}/api/health`).catch(() => {})

  const obras = await lerTudo<{ id: string; title: string }>("works", "id, title", { coluna: "is_archived", valor: false })
  const titulo = new Map(obras.map((o) => [o.id, o.title]))
  const capasLidas = await lerTudo<{ id: string; work_id: string; url: string; source: string; is_primary: boolean; position: number }>(
    "work_covers",
    "id, work_id, url, source, is_primary, position",
  )
  const arquivadasAuto = (
    temMarca
      ? await lerTudo<{ work_id: string; url: string; source: string | null }>(
          "work_cover_archive",
          "id, work_id, url, source",
          { coluna: "archived_by", valor: "automatico" },
        )
      : []
  )
    .filter((a) => titulo.has(a.work_id))
    .map((a): CapaArquivada => ({ workId: a.work_id, url: a.url, source: a.source }))

  const porObra = new Map<string, CapaDaObra[]>()
  for (const c of capasLidas) {
    if (!titulo.has(c.work_id) || !c.url) continue // obra arquivada: fora da tela, fora da verificação
    const lista = porObra.get(c.work_id) ?? []
    lista.push({ id: c.id, url: c.url, source: c.source, isPrimary: c.is_primary, position: c.position ?? 0 })
    porObra.set(c.work_id, lista)
  }

  const funil = criarFunil("verificação semanal de capas")
  funil.passo("obras ativas", obras.length)
  funil.passo("com capa cadastrada", porObra.size)

  // ── sondagem ──────────────────────────────────────────────────────────────
  const urls = [...new Set([...[...porObra.values()].flat().map((c) => c.url), ...arquivadasAuto.map((a) => a.url)])]
  const estados = new Map<string, EstadoDaCapa>()
  console.log(`sondando ${urls.length} capas…`)
  await emLotes(urls, CONCORRENCIA, async (u) => {
    estados.set(u, await sondarCapa(u, { app: APP }))
  })
  const estado = (u: string): EstadoDaCapa => estados.get(u) ?? "indeterminada"
  const contagemEstados: Record<EstadoDaCapa, number> = { viva: 0, morta: 0, bloqueada: 0, indeterminada: 0 }
  for (const e of estados.values()) contagemEstados[e]++
  console.log(`\nviva ${contagemEstados.viva} · morta ${contagemEstados.morta} · bloqueada ${contagemEstados.bloqueada} · indeterminada ${contagemEstados.indeterminada}`)

  // ── decisões ──────────────────────────────────────────────────────────────
  const trocas: Relatorio["trocas"] = []
  const trocaPorObra = new Map<string, { de: CapaDaObra; para: CapaDaObra }>()
  const semCapa: Relatorio["semCapa"] = []
  const indeterminadasPorHost: Record<string, number> = {}
  for (const u of urls) if (estado(u) === "indeterminada") indeterminadasPorHost[hostDe(u)] = (indeterminadasPorHost[hostDe(u)] ?? 0) + 1

  await emLotes([...porObra.entries()], CONCORRENCIA, async ([workId, capas]) => {
    const s = situacaoDaObra(capas, estado)
    if (!s || !s.exibidaNaoCarrega) return
    if (semCapaQueCarrega(s)) {
      semCapa.push({ workId, titulo: titulo.get(workId) ?? workId, capas: capas.length })
      return
    }
    if (s.alternativasVivas.length === 0) return // sem viva conhecida e alguma indeterminada: não decide
    const candidatas = await Promise.all(
      s.alternativasVivas.map(async (c) => {
        const m = await measureCover(c.url).catch(() => null)
        return { capa: c, largura: m?.width ?? null, pontuacao: pontuacaoParaEscolha(c.url, m ? scoreCover(m) : null) }
      }),
    )
    const melhor = melhorCandidata(candidatas)!
    trocaPorObra.set(workId, { de: s.exibida, para: melhor.capa })
    trocas.push({ workId, titulo: titulo.get(workId) ?? workId, de: s.exibida.url, para: melhor.capa.url, largura: melhor.largura })
  })

  const semCapaCadastrada = obras.filter((o) => !porObra.has(o.id)).map((o) => ({ workId: o.id, titulo: o.title }))
  const confirmacao = rodadaQueConfirma(rodadasAnteriores(), new Date())
  const aArquivar = capasAArquivar({ porObra, estado, confirmacao })
  const arquivamentoSuspenso = rodadaSuspeita(contagemEstados.morta, urls.length)
  const aRestaurar = capasARestaurar(arquivadasAuto, estado)

  // O último passo é o resultado (obras cuja capa exibida não carrega): a queda até ele é o
  // catálogo saudável, não um dreno. Trocas e obras sem capa saem dele e vão no relatório abaixo.
  funil.passo("capas sondadas", urls.length)
  funil.passo("com resposta", urls.length - contagemEstados.indeterminada)
  funil.passo("obras com a capa exibida sem carregar", trocas.length + semCapa.length)
  funil.relatar()

  // ── relatório na tela ─────────────────────────────────────────────────────
  trocas.sort((a, b) => a.titulo.localeCompare(b.titulo))
  semCapa.sort((a, b) => a.titulo.localeCompare(b.titulo))
  console.log(`\n${trocas.length} troca(s) de capa principal:`)
  for (const t of trocas) console.log(`  ${t.titulo}\n    de:   ${t.de}\n    para: ${t.para}  [${t.largura ?? "?"}px]`)

  console.log(
    `\n${aArquivar.length} capa(s) a arquivar (404/410 nesta rodada e na de ${confirmacao?.geradoEm.slice(0, 10) ?? "—"}):`,
  )
  if (!confirmacao) console.log("  (nenhuma rodada anterior com 5+ dias: esta só registra as mortas)")
  for (const a of aArquivar) console.log(`  ${titulo.get(a.workId) ?? a.workId}: ${a.url}`)
  if (arquivamentoSuspenso) {
    console.log(
      `\n🔴 ${contagemEstados.morta} de ${urls.length} capas deram 404 (acima de ${FRACAO_MAXIMA_DE_MORTAS * 100}%): NADA será arquivado.` +
        `\n   Morte em massa costuma ser a régua errando (proxy, rede, cabeçalho), não os links. Confira por site.`,
    )
  }

  console.log(`\n${aRestaurar.length} capa(s) arquivada(s) automaticamente que voltaram a carregar:`)
  for (const r of aRestaurar) console.log(`  ${titulo.get(r.workId) ?? r.workId}: ${r.url}`)

  console.log(`\n${semCapa.length} obra(s) em que NENHUMA capa carrega (precisam de capa nova):`)
  for (const s of semCapa) console.log(`  ${s.titulo}  (${s.capas} capa(s))`)
  if (semCapaCadastrada.length) {
    console.log(`\n${semCapaCadastrada.length} obra(s) sem nenhuma capa cadastrada:`)
    for (const s of semCapaCadastrada) console.log(`  ${s.titulo}`)
  }

  const mortasPorHost: Record<string, number> = {}
  for (const u of urls) if (estado(u) === "morta") mortasPorHost[hostDe(u)] = (mortasPorHost[hostDe(u)] ?? 0) + 1
  const sitesMortos = Object.entries(mortasPorHost).sort((a, b) => b[1] - a[1])
  if (sitesMortos.length) {
    console.log(`\n${contagemEstados.morta} capa(s) com link morto (404/410) nesta rodada, por site:`)
    for (const [h, n] of sitesMortos) console.log(`   ${String(n).padStart(4)}  ${h}`)
  }

  const hosts = Object.entries(indeterminadasPorHost).sort((a, b) => b[1] - a[1])
  if (hosts.length) {
    console.log(`\n⚠️  ${contagemEstados.indeterminada} capa(s) sem resposta (não decidem nada), por site:`)
    for (const [h, n] of hosts) console.log(`   ${String(n).padStart(4)}  ${h}`)
  }

  if (!EXECUTAR) {
    console.log("\nensaio — nada gravado e nada registrado. Repita com --execute para aplicar.")
    return
  }

  // ── gravação ──────────────────────────────────────────────────────────────
  // O relatório vai para o disco ANTES de qualquer escrita (é a rede para desfazer: o banco não
  // tem PITR) e de novo no fim, com o resultado de cada operação e `completo: true`.
  podar("capas-semanal")
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const dir = path.join(BASE, `${FAMILIA}-${stamp}`)
  fs.mkdirSync(dir, { recursive: true })
  const relatorio: Relatorio = {
    geradoEm: new Date().toISOString(),
    modo: "execute",
    alvo,
    app: APP,
    completo: false,
    contagens: { ...contagemEstados, obras: obras.length },
    trocas,
    arquivadas: arquivamentoSuspenso ? [] : aArquivar.map((a) => ({ workId: a.workId, titulo: titulo.get(a.workId) ?? a.workId, url: a.url })),
    arquivamentoSuspenso,
    restauradas: aRestaurar.map((r) => ({ workId: r.workId, titulo: titulo.get(r.workId) ?? r.workId, url: r.url })),
    semCapa,
    semCapaCadastrada,
    indeterminadasPorHost,
    mortas: mortasDaRodada(porObra, estado),
  }
  const gravarRelatorio = () => fs.writeFileSync(path.join(dir, "relatorio.json"), JSON.stringify(relatorio, null, 2))
  gravarRelatorio()
  console.log(`\nrelatório em ${path.relative(process.cwd(), dir)}/relatorio.json`)

  for (const t of relatorio.trocas) {
    const { de, para } = trocaPorObra.get(t.workId)!
    // 🔴 Despromover ANTES de promover: `work_covers_one_primary` é UNIQUE parcial em (work_id)
    // WHERE is_primary. Se o 2º passo falhar, a obra fica sem principal — estado válido (a tela cai
    // para `position`), e a rodada seguinte conserta.
    let ok = true
    if (de.isPrimary) {
      const { error } = await sb.from("work_covers").update({ is_primary: false }).eq("id", de.id)
      if (error) ok = false
    }
    if (ok) {
      const { error } = await sb.from("work_covers").update({ is_primary: true }).eq("id", para.id)
      if (error) ok = false
    }
    t.ok = ok
  }

  for (const a of relatorio.arquivadas) {
    const capa = aArquivar.find((x) => x.workId === a.workId && x.url === a.url)!
    // Arquivo primeiro, remoção depois: se a remoção falhar, a capa fica nos dois lugares (a tela
    // segue igual) e a rodada seguinte tenta de novo. Na ordem inversa, uma falha perderia a capa.
    const { error: insErr } = await sb.from("work_cover_archive").upsert(
      { work_id: a.workId, url: a.url, source: capa.source, archived_by: "automatico", reason: "404/410 em duas rodadas da verificação semanal" },
      { onConflict: "work_id,url", ignoreDuplicates: true },
    )
    if (insErr) {
      a.ok = false
      continue
    }
    const { error: delErr } = await sb.from("work_covers").delete().eq("id", capa.id)
    a.ok = !delErr
  }

  const proximaPosicao = new Map<string, number>()
  for (const [workId, capas] of porObra) proximaPosicao.set(workId, Math.max(-1, ...capas.map((c) => c.position)) + 1)
  for (const r of relatorio.restauradas) {
    const origem = aRestaurar.find((x) => x.workId === r.workId && x.url === r.url)!
    const posicao = proximaPosicao.get(r.workId) ?? 0
    proximaPosicao.set(r.workId, posicao + 1)
    const { error: insErr } = await sb.from("work_covers").insert({
      work_id: r.workId,
      url: r.url,
      // A fonte veio de `work_covers` quando a capa foi arquivada, então cabe no CHECK de formato.
      source: origem.source ?? "arquivo",
      is_primary: false,
      position: posicao,
    })
    // 23505: a URL já está em `work_covers` (alguém a trouxe de volta). Só falta tirar do arquivo.
    if (insErr && insErr.code !== "23505") {
      r.ok = false
      continue
    }
    const { error: delErr } = await sb
      .from("work_cover_archive")
      .delete()
      .eq("work_id", r.workId)
      .eq("url", r.url)
      .eq("archived_by", "automatico")
    r.ok = !delErr
  }

  relatorio.completo = true
  gravarRelatorio()

  const falhas = [...relatorio.trocas, ...relatorio.arquivadas, ...relatorio.restauradas].filter((x) => x.ok === false).length
  const resumo =
    `${relatorio.trocas.filter((t) => t.ok).length} troca(s), ${relatorio.arquivadas.filter((a) => a.ok).length} arquivada(s), ` +
    `${relatorio.restauradas.filter((r) => r.ok).length} restaurada(s), ${semCapa.length} obra(s) sem capa que carregue`
  console.log(`\n✅ ${resumo}${falhas ? ` · ${falhas} falha(s) de gravação` : ""}`)

  if (AVISAR && (relatorio.trocas.length || relatorio.arquivadas.length || relatorio.restauradas.length || semCapa.length || arquivamentoSuspenso || falhas)) {
    avisarNoMac(`${arquivamentoSuspenso ? "Arquivamento suspenso (teto). " : ""}${resumo}. Detalhes: npm run capas:conferir`)
  }
  if (falhas > 0) process.exit(1)
}

main().catch((e) => {
  console.error("FATAL:", e)
  if (AVISAR) avisarNoMac(`A verificação de capas falhou: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
