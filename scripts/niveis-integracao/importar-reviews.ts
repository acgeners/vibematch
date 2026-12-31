/**
 * Importa as reviews NOVAS da coleta da avaliação em níveis (evidências de 30/12/2026), com a data da evidência.
 * US$0: grava direto em `work_reviews`, sem passar por `saveWorkReviews` (que pode disparar resumo/digest pagos).
 *
 * ALVO: NUVEM só com `--alvo=nuvem` (e a autorização); o alvo de trabalho é o stack LOCAL dos Níveis.
 * Material da coleta: `NIVEIS_AUDITORIA=<pasta Auditoria>` (fora do repositório).
 *
 *   node_modules/.bin/tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/niveis-integracao/importar-reviews.ts --alvo=local [--associacoes=nenhuma|duas-plataformas|conferidas]
 *   node_modules/.bin/tsx --tsconfig tsconfig.smoke.json --env-file=<arquivo com as credenciais da nuvem> scripts/niveis-integracao/importar-reviews.ts --alvo=nuvem …
 *   … --gravar --plano=<hash do ensaio> --autorizacao="<quem, quando, para quê>"
 *   … --desfazer=.backups/niveis-importacao-<stamp>-reviews-<alvo>
 *
 * Regras:
 *   · review nova = texto que ainda não existe na obra NO ALVO, pela MESMA chave do modo acumulativo do app
 *     (`reviewAccumulateKey`) e montada pela MESMA linha (`buildWorkReviewRow`). Nada é apagado nem reescrito;
 *   · `created_at` e `fetched_at` = `coletadoEm` da obra: a review FAZ PARTE da evidência daquela data. Com a data da
 *     importação, o "+N desde a avaliação" (`work_review_growth_levels`) contaria a própria evidência;
 *   · fora: fontes rejeitadas, vínculos provados errados e as fontes de ASSOCIAÇÃO NOVA não aceita (a mesma escolha
 *     `--associacoes` do importador de vínculos — rode os dois com o mesmo valor);
 *   · obra ausente ou arquivada no alvo: pulada e listada.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import { buildWorkReviewRow, reviewAccumulateKey } from "@/lib/external/persist-reviews"
import type { SourcedReview } from "@/lib/external/types"
import {
  abrirPastaDeRecuperacao, blocos, cliente, decidirAlvo, escreverJson, exigirAutorizacao, hashDoPlano, lerTudo, pastaParaDesfazer,
  preConferirEsquema, registrarProgresso, semChavesPagas, sha256,
} from "./lib/importacao"
import type { Alvo } from "./lib/importacao"
import { associacoesAceitas, associacoesNovas, lerColetas, lerVinculos } from "./lib/coleta"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function planejar(sb: SupabaseClient, alvo: Alvo) {
  const coletas = lerColetas()
  const todas = associacoesNovas(lerVinculos())
  const { escolha, aceitas } = associacoesAceitas(process.argv, todas)
  const aceita = new Set(aceitas.map((a) => `${a.workId}\t${a.fonte}`))
  const deAssociacao = new Set(todas.map((a) => `${a.workId}\t${a.fonte}`))

  const ids = coletas.filter((c) => c.ok).map((c) => String(c.workId)).sort()
  const works = new Map<string, Json>()
  const vistas = new Map<string, Set<string>>()
  for (const b of blocos(ids, 50)) {
    for (const w of await lerTudo(() => sb.from("works").select("id, is_archived").in("id", b), ["id"])) works.set(String(w.id), w)
    for (const r of await lerTudo(() => sb.from("work_reviews").select("id, work_id, source, text").in("work_id", b), ["id"])) {
      const w = String(r.work_id)
      if (!vistas.has(w)) vistas.set(w, new Set())
      vistas.get(w)!.add(reviewAccumulateKey(String(r.source), String(r.text ?? "")))
    }
  }
  const inserir: Json[] = []
  const porObra: Record<string, number> = {}
  const c: Record<string, number> = { lidas: 0, jaNoAlvo: 0, foraPorFonteRejeitadaOuProvadaErrada: 0, foraPorAssociacaoNaoAceita: 0, jaNoAlvoDeAssociacaoNaoAceita: 0 }
  const ausentes: string[] = []
  const arquivadas: string[] = []
  for (const col of coletas) {
    if (!col.ok) continue
    const workId = String(col.workId)
    if (!works.has(workId)) { ausentes.push(workId); continue }
    if (works.get(workId)!.is_archived) { arquivadas.push(workId); continue }
    const excluidas = new Set<string>([...(col.rejectedSources ?? []), ...((col.provadosErrados ?? []) as Json[]).map((p) => p.fonte ?? p.source)])
    const v = vistas.get(workId) ?? new Set<string>()
    for (const r of (col.resultado?.allReviews ?? []) as SourcedReview[]) {
      c.lidas++
      if (excluidas.has(r.source)) { c.foraPorFonteRejeitadaOuProvadaErrada++; continue }
      const linha = buildWorkReviewRow(workId, r, { fetchedAt: col.coletadoEm, createdAt: col.coletadoEm })
      const k = reviewAccumulateKey(linha.source, linha.text)
      const daAssociacaoNaoAceita = deAssociacao.has(`${workId}\t${r.source}`) && !aceita.has(`${workId}\t${r.source}`)
      if (v.has(k)) { c.jaNoAlvo++; if (daAssociacaoNaoAceita) c.jaNoAlvoDeAssociacaoNaoAceita++; continue }
      if (daAssociacaoNaoAceita) { c.foraPorAssociacaoNaoAceita++; continue }
      v.add(k)
      inserir.push(linha)
      porObra[workId] = (porObra[workId] ?? 0) + 1
    }
  }
  const plano = {
    tipo: "reviews",
    alvo,
    associacoes: escolha,
    associacoesAceitas: aceitas.map((a) => `${a.workId}:${a.fonte}:${a.codigo}`),
    inserir: inserir.map((l) => ({ work_id: l.work_id, source: l.source, created_at: l.created_at, textoSha256: sha256(String(l.text)) })),
    contagens: c,
    obrasComReviewsNovas: Object.keys(porObra).length,
    obrasAusentesNoAlvo: ausentes,
    obrasArquivadasNoAlvo: arquivadas,
  }
  return { plano, inserir }
}

async function main() {
  semChavesPagas()
  const { alvo, url, key } = decidirAlvo(process.argv, process.env)
  const sb = cliente(url, key)
  const esquema = await preConferirEsquema(sb)

  const d = pastaParaDesfazer(process.argv, "reviews", alvo)
  if (d) {
    const ids = ((d.depois.inseridas ?? []) as Json[]).map((x) => String(x.id))
    const pl = { tipo: "desfazer-reviews", pasta: d.pasta, apagar: ids }
    const planoSha = hashDoPlano(pl)
    const { gravar, autorizacao } = exigirAutorizacao(process.argv, planoSha)
    console.log(JSON.stringify({ alvo, desfazer: d.pasta, apagar: ids.length, planoSha }, null, 1))
    if (!gravar) return console.log(`ensaio do desfazer: nada gravado. Para executar: --desfazer=${d.pasta} --gravar --plano=${planoSha} --autorizacao="…"`)
    let apagadas = 0
    // Só os ids que esta gravação inseriu: review que chegou depois por outro caminho não é tocada.
    for (const b of blocos(ids, 200)) {
      const r = await sb.from("work_reviews").delete().in("id", b).select("id")
      if (r.error) throw new Error(`desfazer reviews: ${r.error.message}`)
      apagadas += r.data.length
    }
    escreverJson(d.pasta, `DESFEITO-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, { autorizacao, planoSha, apagadas })
    return console.log(JSON.stringify({ desfeito: { apagadas } }, null, 1))
  }

  const p = await planejar(sb, alvo)
  const planoSha = hashDoPlano(p.plano)
  const { gravar, autorizacao } = exigirAutorizacao(process.argv, planoSha)
  const pasta = abrirPastaDeRecuperacao("reviews", alvo)
  escreverJson(pasta, "PLANO.json", { geradoEm: new Date().toISOString(), modo: gravar ? `gravar (${alvo})` : `ensaio (${alvo}, nada gravado)`, alvoUrl: url, esquema, planoSha, plano: p.plano })
  const sintese = { alvo, planoSha, associacoes: p.plano.associacoes, reviewsParaInserir: p.plano.inserir.length, obrasComReviewsNovas: p.plano.obrasComReviewsNovas, ...p.plano.contagens, obrasAusentesNoAlvo: p.plano.obrasAusentesNoAlvo.length, obrasArquivadasNoAlvo: p.plano.obrasArquivadasNoAlvo.length }
  if (!gravar) {
    console.log(JSON.stringify(sintese, null, 1))
    return console.log(`ensaio: nada gravado. Plano em ${pasta}/PLANO.json\nPara gravar: --gravar --plano=${planoSha} --autorizacao="…"`)
  }
  escreverJson(pasta, "ANTES.json", { autorizacao, planoSha, alvo, alvoUrl: url, em: new Date().toISOString(), nota: "inserção pura: o estado anterior é a ausência destas linhas" })
  const depois: Json = { inseridas: [] as Json[] }
  for (const b of blocos(p.inserir, 500)) {
    const r = await sb.from("work_reviews").insert(b).select("id, work_id, source")
    if (r.error) throw new Error(`work_reviews: ${r.error.message}`)
    if (r.data.length !== b.length) throw new Error("work_reviews: o banco aceitou menos linhas que as enviadas")
    depois.inseridas.push(...r.data)
    registrarProgresso(pasta, depois, false)
  }
  registrarProgresso(pasta, depois, true)
  console.log(JSON.stringify({ ...sintese, gravadas: depois.inseridas.length }, null, 1))
  console.log(`recuperação: ${pasta} (desfazer: --desfazer=${pasta})`)
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
