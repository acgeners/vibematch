/**
 * Incorpora ao SatorIA a revisão das notas pessoais feita na ferramenta local de dezembro de 2026 (exportação no formato
 * 3): grava as estrelas revisadas em `pilot_taste_scores` e a nota que sai delas pelo escritor do app
 * (`mirrorOwnerState`). As decisões de cada obra estão em
 * `scripts/lib/incorporar-revisao.ts`, com as regras do app importadas.
 *
 * 🔴 ALVO: NUVEM — GRAVA as categorias e a nota da dona. Contra o local, que é réplica descartável, o trabalho é
 * jogado fora no próximo `db:pull`.
 *
 *   # ensaio (PADRÃO): imprime o plano e NÃO grava nada (só leitura: escrita no banco é recusada antes de sair)
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/incorporar-revisao-de-notas.ts --arquivo=<exportação.json> [--plano=<saída.json>]
 *   # ... --copiar    grava a cópia conferida do estado anterior em .backups/ e para aí
 *   # ... --execute   copia, grava, confere e marca o recálculo
 *   # saída 2: argumentos recusados (só --execute e --copiar exatos, sem valor; nada lido nem gravado)
 *   # saída 3: notas gravadas e conferidas, mas o recálculo não foi marcado (não repita: falta só o recálculo)
 *
 * ⚠️ US$0 de modelo. Trocar uma nota existente carimba `label_changed_at` nas previsões dela (não descarta); preencher
 * a nota VAZIA de obra que já teve nota descarta as previsões antigas dela (regra do ledger). O ensaio conta as duas.
 * ⚠️ Não grava as decisões da ferramenta (confirmada, nota nova, sem confiança): elas ficam no arquivo exportado, que é
 * a base de referência da validação. Obra em conflito não é gravada, de nenhum lado.
 * ⚠️ O `updated_at` de `user_work_state` volta ao que era (incorporar não é leitura; a `/reading` o usa como
 * estimativa); o de `pilot_taste_scores` fica com a hora da gravação, como no salvamento da tela.
 */
import fs from "node:fs"
import path from "node:path"
import { createClient } from "@supabase/supabase-js"
import { TASTE_SCORE_KEYS, computeTasteUserScore } from "@/server/queries/pilot-taste"
import { getOwnerUserId } from "@/server/queries/current-user"
import { mirrorOwnerState } from "@/server/queries/user-work-state"
import { conferirExportacao, fechamentoDaExecucao, lerArgumentos, normalizarEstrelas, planejarObra } from "./lib/incorporar-revisao"
import type { Desfecho, EstadoAtual, ObraExportada } from "./lib/incorporar-revisao"
import { criarFunil } from "./lib/funil.mjs"
import { copiarNotas } from "./lib/copia-notas.mjs"

// Argumento inválido ou ambíguo para tudo aqui, antes da trava do ensaio e de qualquer cliente: nada é lido nem gravado.
const LIDOS = lerArgumentos(process.argv.slice(2))
if (!LIDOS.ok) {
  fs.writeSync(2, `argumentos recusados: ${LIDOS.erro}\n`)
  process.exit(2)
}
const ARGUMENTOS = LIDOS.args
const EXECUTAR = ARGUMENTOS.modo === "executar"
const COPIAR = ARGUMENTOS.modo !== "ensaio"

// Ensaio = só leitura, garantido no transporte: qualquer escrita no banco é recusada antes de sair da máquina.
// Instalada ANTES de criar qualquer cliente (o supabase-js captura o `fetch` global na criação).
if (!COPIAR) {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const metodo = String(init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase()
    if (metodo !== "GET" && metodo !== "HEAD") throw new Error(`ensaio: escrita recusada (${metodo})`)
    return original(input as never, init)
  }) as typeof fetch
}

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

async function emBlocos<T>(ids: string[], ler: (bloco: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await ler(ids.slice(i, i + 100))
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
  }
  return out
}

const num = (v: unknown): number | null => (v == null ? null : Number(v))

async function main() {
  const arquivo = ARGUMENTOS.arquivo
  const exp = JSON.parse(fs.readFileSync(path.resolve(arquivo), "utf8"))
  const problemas = conferirExportacao(exp)
  if (problemas.length) throw new Error(`exportação recusada: ${problemas.join("; ")}`)
  const obras = exp.obras as ObraExportada[]
  console.log(`alvo: ${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host} · ${EXECUTAR ? "EXECUTA" : COPIAR ? "copia" : "ensaio (só leitura)"}`)
  console.log(`exportação: ${path.basename(arquivo)} · ${exp.exportado_em} · ferramenta ${String(exp.ferramenta?.versao ?? "").split(" ")[0]}`)

  const ownerId = await getOwnerUserId()
  const funil = criarFunil("incorporação da revisão")
  funil.passo("obras na exportação", obras.length)

  const ids = obras.map((o) => o.id)
  const [categorias, estados, catalogo] = await Promise.all([
    emBlocos<Record<string, unknown>>(ids, (b) => sb.from("pilot_taste_scores").select(["work_id", "ending_na", "updated_at", ...TASTE_SCORE_KEYS].join(", ")).eq("user_id", ownerId).in("work_id", b)),
    emBlocos<Record<string, unknown>>(ids, (b) => sb.from("user_work_state").select("work_id, user_score, personal_status_id, chapters_read, updated_at").eq("user_id", ownerId).in("work_id", b)),
    emBlocos<Record<string, unknown>>(ids, (b) => sb.from("works").select("id, title, publication_status_id, total_chapters, is_archived").in("id", b)),
  ])
  const C = new Map(categorias.map((r) => [r.work_id as string, r]))
  const S = new Map(estados.map((r) => [r.work_id as string, r]))
  const W = new Map(catalogo.map((r) => [r.id as string, r]))
  const noCatalogo = obras.filter((o) => W.has(o.id) && !W.get(o.id)!.is_archived)
  funil.passo("ativas no catálogo", noCatalogo.length)

  const plano = noCatalogo.map((o) => {
    const c = C.get(o.id), s = S.get(o.id), w = W.get(o.id)!
    const hoje: EstadoAtual = {
      estrelas: c ? normalizarEstrelas(c) : null,
      finalNaoSeAplica: c?.ending_na === true,
      nota: num(s?.user_score),
      statusPessoalId: num(s?.personal_status_id),
      capitulosLidos: num(s?.chapters_read),
      capitulosTotal: num(w.total_chapters),
      publicacaoId: num(w.publication_status_id),
    }
    return { obra: o, temLinhaDeEstado: !!s, desfecho: planejarObra(o, hoje) as Desfecho }
  })
  const por = (t: Desfecho["tipo"]) => plano.filter((p) => p.desfecho.tipo === t)
  const conflitos = por("conflito"), fora = por("fora"), gravar = por("gravar")
  funil.passo("sem conflito com o SatorIA de hoje", plano.length - conflitos.length)
  funil.passo("com estrelas ou nota a gravar", gravar.length)
  const comNota = gravar.filter((p) => p.desfecho.tipo === "gravar" && p.desfecho.notaMuda)
  funil.passo("com a nota mudando", comNota.length)
  if (gravar.length === 0) {
    funil.nadaAFazer(conflitos.length ? `nada a gravar; ${conflitos.length} obra(s) em conflito, listadas abaixo.` : "nada a incorporar.")
  } else funil.relatar()

  const nome = (o: ObraExportada) => (W.get(o.id)?.title as string) ?? o.titulo
  if (conflitos.length) {
    console.log(`\n🔴 conflitos (${conflitos.length}) — nada gravado nelas:`)
    for (const p of conflitos) console.log(`  ${nome(p.obra)}: ${(p.desfecho as { motivo: string }).motivo}`)
  }
  if (fora.length) {
    console.log(`\nfora da incorporação (${fora.length}):`)
    for (const p of fora) console.log(`  ${nome(p.obra)}: ${(p.desfecho as { motivo: string }).motivo}`)
  }
  console.log(`\na gravar (${gravar.length}): nota antes → depois · categorias mudadas`)
  for (const p of gravar) {
    const d = p.desfecho as Extract<Desfecho, { tipo: "gravar" }>
    const nota = d.notaMuda ? `${d.notaAntes ?? "vazia"} → ${d.notaDepois}` : `${d.notaAntes ?? "vazia"} (fica${d.notaDepois !== d.notaAntes ? `: leitura não liberada; as categorias dariam ${d.notaDepois}` : ""})`
    console.log(`  ${nota.padEnd(14)} · ${d.mudancas.length} ${d.origemDaNota === "direta" ? "· nota direta" : ""}  ${nome(p.obra)}`)
  }

  // Efeito nas previsões: o mesmo critério do alinhamento.
  const idsGravar = gravar.map((p) => p.obra.id)
  const idsNota = comNota.map((p) => p.obra.id)
  const snaps = await emBlocos<Record<string, unknown>>(idsNota, (b) =>
    sb.from("prediction_snapshots").select("id, work_id, resolved_at, label_changed_at, discarded_at").eq("user_id", ownerId).in("work_id", b),
  )
  const vazias = new Set(comNota.filter((p) => (p.desfecho as Extract<Desfecho, { tipo: "gravar" }>).notaAntes == null).map((p) => p.obra.id))
  const carimbadas = snaps.filter((s) => !vazias.has(s.work_id as string) && s.resolved_at && !s.label_changed_at).length
  const descartadas = snaps.filter((s) => vazias.has(s.work_id as string) && !s.discarded_at).length
  console.log(`\nefeito nas previsões: ${carimbadas} carimbadas como "nota editada" (seguem nas métricas) · ${descartadas} descartadas`)
  const semLinha = gravar.filter((p) => !p.temLinhaDeEstado).map((p) => nome(p.obra))
  if (semLinha.length) console.log(`⚠ sem linha em user_work_state (a gravação cria uma, só com a nota): ${semLinha.join(", ")}`)

  const saida = ARGUMENTOS.plano
  if (saida) {
    fs.writeFileSync(path.resolve(saida), JSON.stringify({
      o_que: "plano da incorporação da revisão das notas (ensaio; nada gravado)", gerado_em: new Date().toISOString(),
      exportacao: { arquivo: path.basename(arquivo), exportado_em: exp.exportado_em, ferramenta: exp.ferramenta?.versao },
      previsoes: { carimbadas, descartadas },
      obras: plano.map((p) => ({ id: p.obra.id, titulo: nome(p.obra), decisao: p.obra.decisao, nota_no_satoria: p.obra.nota_no_satoria, ...p.desfecho })),
    }, null, 1))
    console.log(`plano gravado: ${saida}`)
  }

  if (!COPIAR) {
    console.log("\nensaio: nada gravado.")
    return
  }
  if (conflitos.length) throw new Error(`${conflitos.length} obra(s) em conflito: resolva antes de gravar (nada foi copiado nem gravado).`)
  if (gravar.length === 0) return
  const { tabelas } = await copiarNotas(sb, ownerId, idsGravar, "incorporar a revisão das notas pessoais")
  if (!EXECUTAR) return

  // 1. As categorias revisadas, como a tela grava (`savePilotTaste`).
  const agora = new Date().toISOString()
  const linhas = gravar.map((p) => {
    const d = p.desfecho as Extract<Desfecho, { tipo: "gravar" }>
    return { user_id: ownerId, work_id: p.obra.id, ending_na: d.finalNaoSeAplica, updated_at: agora, ...d.estrelas }
  })
  const { error: catErro } = await sb.from("pilot_taste_scores").upsert(linhas, { onConflict: "user_id,work_id" })
  if (catErro) throw new Error(`gravando as categorias: ${catErro.message}`)

  // 2. A nota, pelo escritor do app (agrupada por valor, como no alinhamento).
  const porNota = new Map<number, string[]>()
  for (const p of comNota) {
    const n = (p.desfecho as Extract<Desfecho, { tipo: "gravar" }>).notaDepois as number
    porNota.set(n, [...(porNota.get(n) ?? []), p.obra.id])
  }
  for (const [nota, workIds] of porNota) {
    const r = await mirrorOwnerState(ownerId, workIds, { user_score: nota })
    if (r.error) throw new Error(`gravando a nota ${nota}: ${r.error}`)
  }
  for (const row of tabelas.user_work_state as { work_id: string; updated_at: string }[]) {
    const { error } = await sb.from("user_work_state").update({ updated_at: row.updated_at }).eq("user_id", ownerId).eq("work_id", row.work_id)
    if (error) throw new Error(`devolvendo a data de ${row.work_id}: ${error.message}`)
  }

  // 3. Conferência: estrelas e nota como o plano.
  const [catDepois, estDepois] = await Promise.all([
    emBlocos<Record<string, unknown>>(idsGravar, (b) => sb.from("pilot_taste_scores").select(["work_id", "ending_na", ...TASTE_SCORE_KEYS].join(", ")).eq("user_id", ownerId).in("work_id", b)),
    emBlocos<Record<string, unknown>>(idsGravar, (b) => sb.from("user_work_state").select("work_id, user_score").eq("user_id", ownerId).in("work_id", b)),
  ])
  const ruins: string[] = []
  for (const p of gravar) {
    const d = p.desfecho as Extract<Desfecho, { tipo: "gravar" }>
    const c = catDepois.find((r) => r.work_id === p.obra.id), s = estDepois.find((r) => r.work_id === p.obra.id)
    const estrelas = normalizarEstrelas(c)
    if (!c || TASTE_SCORE_KEYS.some((k) => estrelas[k] !== d.estrelas[k]) || (c.ending_na === true) !== d.finalNaoSeAplica) ruins.push(`${nome(p.obra)} (categorias)`)
    const esperada = d.notaMuda ? d.notaDepois : d.notaAntes
    if (num(s?.user_score) !== esperada) ruins.push(`${nome(p.obra)} (nota ${num(s?.user_score)} ≠ ${esperada})`)
    if (d.origemDaNota === "categorias" && d.notaMuda && computeTasteUserScore(estrelas) !== num(s?.user_score)) ruins.push(`${nome(p.obra)} (nota ≠ categorias)`)
  }
  if (ruins.length) throw new Error(`${ruins.length} obra(s) não ficaram como o plano: ${ruins.join("; ")}`)
  // Daqui em diante a incorporação está feita: falha (devolvida ou lançada) só pode virar o código 3, nunca o FATAL.
  let erroDoRecalculo: string | null
  try {
    const { error } = await sb.rpc("touch_recalc_pending")
    erroDoRecalculo = error?.message ?? null
  } catch (e) {
    erroDoRecalculo = e instanceof Error ? e.message : String(e)
  }
  const fim = fechamentoDaExecucao(gravar.length, comNota.length, erroDoRecalculo)
  if (fim.codigo === 0) console.log(`\n${fim.texto}`)
  else {
    console.error(`\n${fim.texto}`)
    process.exitCode = fim.codigo
  }
}

main().catch((e) => {
  console.error("FATAL:", e instanceof Error ? e.message : e)
  process.exit(1)
})
