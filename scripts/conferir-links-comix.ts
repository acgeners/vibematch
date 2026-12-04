/**
 * Confere TODOS os códigos da Comix vinculados (`work_external_ids`, source='comix') e marca os que
 * devolvem 404 — a lista "Código não funciona (404)" do painel da Comix e o "(404)" da aba Fontes.
 *
 * POR QUÊ: até a migration 222 o 404 só existia no log. Os lotes (capítulos e reviews) passaram a
 * gravar a marca sozinhos, mas o de reviews leva ~11 h para dar a volta no catálogo; este script
 * faz a primeira passada inteira em minutos (uma página por código, sem reviews nem capítulos).
 * Na 1ª medição (lote de capítulos de 11/11), 12 códigos deram 404.
 *
 * A REGRA (dono: `recordSourceLinkStatus`, `lib/external/link-status.ts`):
 *   · 404/410 → marca o código como morto (só se ele ainda é o vinculado);
 *   · página existe → limpa a marca daquele código, se houver;
 *   · indisponível (Cloudflare, timeout, rede) → NÃO grava nada: não prova nada sobre o código.
 * O resumo conta os indisponíveis em separado: muitos deles = rode de novo com o Docker ligado.
 *
 * E CONFERE SE O CÓDIGO ABRE ESTA OBRA (só relata, nunca grava): a página que ele já abre traz
 * os códigos de AniList, MAL, MangaUpdates e MangaDex da obra que ela é, e eles são comparados
 * com os nossos (régua: `conferirVinculo`, `lib/external/comix-link-check.ts`). Medido em
 * 04/12/2026: 6 dos 1.102 vínculos abriam outra obra, um deles com título idêntico ao nosso.
 * Código ligado a duas obras também é relatado. Qualquer um dos dois faz o script sair com 1;
 * a correção é à mão, com evidência (`scripts/fix-external-ids-compartilhados.ts`).
 *
 * CUSTO DE IA: ZERO.
 *
 * Uso:
 * 🔴 ALVO: NUVEM — este script GRAVA (só as colunas de marca da 222, nunca o vínculo).
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/conferir-links-comix.ts            # ensaio
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/conferir-links-comix.ts --execute
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/conferir-links-comix.ts --limit=20
 */
import { createClient } from "@supabase/supabase-js"
import { fetchComixByIdOutcome } from "../lib/external/comix"
import { recordSourceLinkStatus } from "../lib/external/link-status"
import { classifySourceLink } from "../lib/external/source-link-state"
import { CODIGOS_DA_PAGINA, codigosRepetidos, conferirVinculo } from "../lib/external/comix-link-check"
import type { ConferenciaDoVinculo } from "../lib/external/comix-link-check"
import { criarFunil } from "./lib/funil.mjs"

const EXECUTE = process.argv.includes("--execute")
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1] ?? null
const LIMITE = Number(arg("limit")) || Infinity
// Polidez com o origin: uma página por código, em sequência.
const PAUSA_MS = 300

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Linha = {
  id: string
  work_id: string
  external_id: string | null
  is_rejected: boolean | null
  not_found_external_id: string | null
}

/** Paginado e com ordem total (`id`): o `select` corta em 1000 sem avisar. */
async function vinculosComix(): Promise<Linha[]> {
  const out: Linha[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from("work_external_ids")
      .select("id, work_id, external_id, is_rejected, not_found_external_id")
      .eq("source", "comix")
      .order("id")
      .range(from, from + 999)
    if (error) throw new Error(`work_external_ids: ${error.message}`)
    out.push(...(data as Linha[]))
    if (data.length < 1000) break
  }
  return out
}

type Obra = { titulo: string; titulos: string[] }

async function obrasAtivas(): Promise<Map<string, Obra>> {
  const out = new Map<string, Obra>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from("works")
      .select("id, title, original_title, alternative_titles")
      .eq("is_archived", false)
      .order("id")
      .range(from, from + 999)
    if (error) throw new Error(`works: ${error.message}`)
    for (const w of data as Array<{ id: string; title: string; original_title: string | null; alternative_titles: string[] | null }>) {
      out.set(w.id, { titulo: w.title, titulos: [w.title, w.original_title ?? "", ...(w.alternative_titles ?? [])].filter(Boolean) })
    }
    if (data.length < 1000) break
  }
  return out
}

/** Os NOSSOS códigos das fontes que a página da Comix também traz, por obra. */
async function nossosCodigos(): Promise<Map<string, Record<string, string>>> {
  const out = new Map<string, Record<string, string>>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from("work_external_ids")
      .select("id, work_id, source, external_id")
      .in("source", Object.values(CODIGOS_DA_PAGINA))
      .eq("is_rejected", false)
      .not("external_id", "is", null)
      .order("id")
      .range(from, from + 999)
    if (error) throw new Error(`work_external_ids (códigos): ${error.message}`)
    for (const r of data as Array<{ work_id: string; source: string; external_id: string }>) {
      const m = out.get(r.work_id) ?? {}
      m[r.source] = String(r.external_id)
      out.set(r.work_id, m)
    }
    if (data.length < 1000) break
  }
  return out
}

async function main() {
  console.log(`conferir-links-comix — ${EXECUTE ? "EXECUTE (grava as marcas)" : "ensaio (não grava)"}`)
  const funil = criarFunil(EXECUTE ? "links da Comix --execute" : "links da Comix")
  const [linhas, ativas, codigos] = await Promise.all([vinculosComix(), obrasAtivas(), nossosCodigos()])
  funil.passo("vínculos da Comix", linhas.length)
  // Só o que tem código: ausente declarado e lacuna não têm página para abrir.
  const comCodigo = linhas.filter((l) => {
    const estado = classifySourceLink(l)
    return (estado === "linked" || estado === "dead") && ativas.has(l.work_id)
  })
  const alvo = comCodigo.slice(0, LIMITE)
  funil.passo("com código, em obra ativa", alvo.length)
  const repetidos = codigosRepetidos(comCodigo.map((l) => ({ workId: l.work_id, codigo: l.external_id as string })))

  const mortos: Array<{ titulo: string; hid: string; nova: boolean }> = []
  const conferidos: Array<{ titulo: string; hid: string; daPagina: string; c: ConferenciaDoVinculo }> = []
  let ok = 0
  let indisponiveis = 0
  let revividos = 0
  for (const [i, l] of alvo.entries()) {
    const hid = l.external_id as string
    const { linkStatus, detail } = await fetchComixByIdOutcome(hid)
    const obra = ativas.get(l.work_id)
    if (linkStatus === "not_found") {
      mortos.push({ titulo: obra?.titulo ?? l.work_id, hid, nova: l.not_found_external_id !== hid })
    } else if (linkStatus === "ok") {
      ok++
      if (detail && obra) {
        const c = conferirVinculo({
          nossosCodigos: codigos.get(l.work_id) ?? {},
          codigosDaPagina: detail.links,
          nossosTitulos: obra.titulos,
          titulosDaPagina: [detail.title, ...detail.alternativeTitles],
        })
        conferidos.push({ titulo: obra.titulo, hid, daPagina: detail.title, c })
      }
      if (l.not_found_external_id === hid) revividos++
    } else {
      indisponiveis++
    }
    if (EXECUTE && linkStatus) await recordSourceLinkStatus(l.work_id, "comix", hid, linkStatus)
    if ((i + 1) % 50 === 0) console.log(`  … ${i + 1}/${alvo.length} (404: ${mortos.length} · indisponíveis: ${indisponiveis})`)
    await sleep(PAUSA_MS)
  }

  funil.passo("responderam (existe ou 404)", ok + mortos.length, { reterAoMenos: 0.9 })
  funil.passo("com 404", mortos.length)
  const passou = funil.relatar()

  console.log(`\nexiste: ${ok} · 404: ${mortos.length} · indisponíveis: ${indisponiveis} · voltaram a existir: ${revividos}`)
  for (const m of mortos.sort((a, b) => a.titulo.localeCompare(b.titulo))) {
    console.log(`  404 · ${m.hid} · ${m.titulo}${m.nova ? "" : " (já marcada)"}`)
  }
  if (indisponiveis > 0) {
    console.log(`\n⚠️ ${indisponiveis} código(s) não responderam: nada foi gravado para eles. Ligue o Docker e rode de novo.`)
  }
  if (!EXECUTE) {
    if (mortos.length === 0 && revividos === 0) funil.nadaAFazer("nenhuma marca a gravar")
    else console.log(`\nensaio: ${mortos.filter((m) => m.nova).length} marca(s) nova(s) e ${revividos} a limpar. Rode com --execute para gravar.`)
  } else {
    console.log(`\ngravado: ${mortos.length} marcada(s) como 404 · ${revividos} marca(s) limpa(s).`)
  }
  const outraObra = relatarVinculos(conferidos, repetidos, ativas)
  if (!passou || outraObra) process.exitCode = 1
}

/**
 * O relatório de "o código abre esta obra?". Só imprime: corrigir exige evidência que o script
 * não tem (qual é o código certo, e se as reviews da página errada eram desta obra).
 * Devolve true quando há vínculo que abre outra obra ou código em duas obras.
 */
function relatarVinculos(
  conferidos: Array<{ titulo: string; hid: string; daPagina: string; c: ConferenciaDoVinculo }>,
  repetidos: Map<string, string[]>,
  ativas: Map<string, Obra>,
): boolean {
  const de = (v: ConferenciaDoVinculo["veredito"]) => conferidos.filter((x) => x.c.veredito === v)
  const outra = de("outra_obra")
  const divergente = de("codigo_divergente")
  const tituloDiverge = de("titulo_divergente")
  const comCodigo = conferidos.length - de("titulo_confere").length - tituloDiverge.length
  console.log(
    `\no código abre esta obra? ${conferidos.length} página(s) conferida(s) · ${comCodigo} pelos códigos, ` +
      `${conferidos.length - comCodigo} só pelo título (a página não traz código comparável)`,
  )
  const codigos = (x: (typeof conferidos)[number]) => x.c.diverge.map((d) => `${d.fonte} nosso=${d.nosso} página=${d.daPagina}`).join(" · ")
  if (outra.length > 0) {
    console.log(`\n🔴 ${outra.length} código(s) abrem OUTRA obra (nenhum código bate):`)
    for (const x of outra) console.log(`  ${x.hid} · ${x.titulo} ← página "${x.daPagina}" · ${codigos(x)}`)
  }
  if (repetidos.size > 0) {
    console.log(`\n🔴 ${repetidos.size} código(s) ligados a mais de uma obra:`)
    for (const [hid, obras] of repetidos) console.log(`  ${hid} · ${obras.map((w) => ativas.get(w)?.titulo ?? w).join(" | ")}`)
  }
  if (tituloDiverge.length > 0) {
    console.log(`\n⚠️ ${tituloDiverge.length} página(s) sem código para comparar e com título diferente (pode ser só outro nome — conferir):`)
    for (const x of tituloDiverge) console.log(`  ${x.hid} · ${x.titulo} ← página "${x.daPagina}" (título ${x.c.notaTitulo.toFixed(2)})`)
  }
  if (divergente.length > 0) {
    console.log(`\nⓘ ${divergente.length} vínculo(s) certos com outro código NOSSO divergindo da página (MangaDex tem duplicatas; AniList e MangaUpdates valem conferir):`)
    for (const x of divergente) console.log(`  ${x.hid} · ${x.titulo} · bate: ${x.c.bate.join(", ")} · ${codigos(x)}`)
  }
  if (outra.length > 0 || repetidos.size > 0) {
    console.log("\ncorreção: à mão, com evidência, em scripts/fix-external-ids-compartilhados.ts")
  }
  return outra.length > 0 || repetidos.size > 0
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
