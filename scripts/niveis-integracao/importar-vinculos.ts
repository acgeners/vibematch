/**
 * Importa as decisões de VÍNCULO da coleta da avaliação em níveis (evidências de 30/12/2026). US$0, sem rede externa.
 *
 * ALVO: NUVEM só com `--alvo=nuvem` (e a autorização); o alvo de trabalho é o stack LOCAL dos Níveis.
 * Material da coleta: `NIVEIS_AUDITORIA=<pasta Auditoria>` (fora do repositório).
 *
 *   node_modules/.bin/tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/niveis-integracao/importar-vinculos.ts --alvo=local [--associacoes=nenhuma|duas-plataformas|conferidas]
 *   node_modules/.bin/tsx --tsconfig tsconfig.smoke.json --env-file=<arquivo com as credenciais da nuvem> scripts/niveis-integracao/importar-vinculos.ts --alvo=nuvem …
 *   … --gravar --plano=<hash do ensaio> --autorizacao="<quem, quando, para quê>"
 *   … --desfazer=.backups/niveis-importacao-<stamp>-vinculos-<alvo>
 *
 * Regras:
 *   · vínculo provado errado pela coleta E confirmado pela revisão de 30/12 (4) vira `is_rejected = true` — só se o
 *     código gravado no alvo for o MESMO da prova e ainda não estiver rejeitado (o UPDATE confere os dois);
 *   · "mantido, com divergência a conferir" (36) não muda nada;
 *   · associação nova (19 na coleta) só pela escolha `--associacoes` (é curadoria, não correção), e só onde o alvo
 *     não tem linha nenhuma para a fonte (vínculo ou ausência declarada: a decisão anterior vence). A mesma escolha vale
 *     no importador de reviews.
 *   · o estado anterior de cada linha tocada vai para ANTES.json; o `--desfazer` o devolve.
 */
import type { SupabaseClient } from "@supabase/supabase-js"
import {
  abrirPastaDeRecuperacao, blocos, cliente, decidirAlvo, escreverJson, exigirAutorizacao, hashDoPlano, lerTudo, pastaParaDesfazer,
  preConferirEsquema, registrarProgresso, semChavesPagas,
} from "./lib/importacao"
import type { Alvo } from "./lib/importacao"
import { associacoesAceitas, associacoesNovas, lerRevisados, lerVinculos, provadosConfirmados } from "./lib/coleta"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function planejar(sb: SupabaseClient, alvo: Alvo) {
  const vinculos = lerVinculos()
  const { provados, confirmados } = provadosConfirmados(vinculos, lerRevisados())
  const todas = associacoesNovas(vinculos)
  const { escolha, aceitas } = associacoesAceitas(process.argv, todas)

  const obras = [...new Set([...confirmados.map((p) => p.workId), ...aceitas.map((a) => a.workId)])].sort()
  const linhas = new Map<string, Json>()
  const works = new Map<string, Json>()
  for (const b of blocos(obras, 100)) {
    for (const r of await lerTudo(() => sb.from("work_external_ids").select("work_id, source, external_id, is_rejected").in("work_id", b), ["work_id", "source"])) {
      linhas.set(`${r.work_id}\t${r.source}`, r)
    }
    for (const w of await lerTudo(() => sb.from("works").select("id, is_archived").in("id", b), ["id"])) works.set(String(w.id), w)
  }
  const rejeitar: Json[] = []
  const rejeicaoPulada: Json[] = []
  for (const p of confirmados) {
    const atual = linhas.get(`${p.workId}\t${p.fonte}`) ?? null
    if (!works.has(p.workId) || works.get(p.workId)!.is_archived) { rejeicaoPulada.push({ ...p, motivo: "obra ausente ou arquivada no alvo" }); continue }
    if (!atual || atual.external_id !== p.codigo) { rejeicaoPulada.push({ ...p, motivo: `o código gravado no alvo é outro (${atual?.external_id ?? "sem linha"})` }); continue }
    if (atual.is_rejected) { rejeicaoPulada.push({ ...p, motivo: "já rejeitado no alvo" }); continue }
    rejeitar.push({ work_id: p.workId, source: p.fonte, external_id: p.codigo, antes: atual, prova: p.motivo })
  }
  const associar: Json[] = []
  const associacaoPulada: Json[] = []
  for (const a of aceitas) {
    const atual = linhas.get(`${a.workId}\t${a.fonte}`) ?? null
    if (!works.has(a.workId) || works.get(a.workId)!.is_archived) { associacaoPulada.push({ ...a, motivo: "obra ausente ou arquivada no alvo" }); continue }
    if (atual) { associacaoPulada.push({ ...a, motivo: `o alvo já tem linha para a fonte (${atual.external_id ?? "ausência declarada"}${atual.is_rejected ? ", rejeitada" : ""})` }); continue }
    associar.push({ work_id: a.workId, source: a.fonte, external_id: a.codigo, classe: a.classe, prova: a.motivo })
  }
  const plano = {
    tipo: "vinculos",
    alvo,
    associacoes: escolha,
    provadosErradosNaColeta: provados.length,
    confirmadosPelaRevisao: confirmados.length,
    rejeitar: rejeitar.map(({ antes: _a, ...r }) => r), // eslint-disable-line @typescript-eslint/no-unused-vars
    rejeicaoPulada,
    associacoesNaColeta: todas.length,
    associar,
    associacaoPulada,
  }
  return { plano, rejeitar }
}

async function main() {
  semChavesPagas()
  const { alvo, url, key } = decidirAlvo(process.argv, process.env)
  const sb = cliente(url, key)
  const esquema = await preConferirEsquema(sb)

  const d = pastaParaDesfazer(process.argv, "vinculos", alvo)
  if (d) {
    const pl = { tipo: "desfazer-vinculos", pasta: d.pasta, rejeicoes: d.depois.rejeitados ?? [], associacoes: d.depois.associados ?? [] }
    const planoSha = hashDoPlano(pl)
    const { gravar, autorizacao } = exigirAutorizacao(process.argv, planoSha)
    console.log(JSON.stringify({ alvo, desfazer: d.pasta, rejeicoesADevolver: pl.rejeicoes.length, associacoesARemover: pl.associacoes.length, planoSha }, null, 1))
    if (!gravar) return console.log(`ensaio do desfazer: nada gravado. Para executar: --desfazer=${d.pasta} --gravar --plano=${planoSha} --autorizacao="…"`)
    let devolvidas = 0
    let removidas = 0
    for (const r of pl.rejeicoes as Json[]) {
      // Devolve o `is_rejected` anterior só se a linha ainda é a que esta gravação deixou.
      const u = await sb.from("work_external_ids").update({ is_rejected: r.antes.is_rejected }).eq("work_id", r.work_id).eq("source", r.source).eq("external_id", r.external_id).eq("is_rejected", true).select("work_id")
      if (u.error) throw new Error(`desfazer rejeição ${r.source}: ${u.error.message}`)
      devolvidas += u.data.length
    }
    for (const a of pl.associacoes as Json[]) {
      const x = await sb.from("work_external_ids").delete().eq("work_id", a.work_id).eq("source", a.source).eq("external_id", a.external_id).eq("is_rejected", false).select("work_id")
      if (x.error) throw new Error(`desfazer associação ${a.source}: ${x.error.message}`)
      removidas += x.data.length
    }
    escreverJson(d.pasta, `DESFEITO-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, { autorizacao, planoSha, devolvidas, removidas })
    return console.log(JSON.stringify({ desfeito: { rejeicoesDevolvidas: devolvidas, associacoesRemovidas: removidas } }, null, 1))
  }

  const p = await planejar(sb, alvo)
  const planoSha = hashDoPlano(p.plano)
  const { gravar, autorizacao } = exigirAutorizacao(process.argv, planoSha)
  const pasta = abrirPastaDeRecuperacao("vinculos", alvo)
  escreverJson(pasta, "PLANO.json", { geradoEm: new Date().toISOString(), modo: gravar ? `gravar (${alvo})` : `ensaio (${alvo}, nada gravado)`, alvoUrl: url, esquema, planoSha, plano: p.plano })
  const sintese = {
    alvo, planoSha, associacoes: p.plano.associacoes, rejeitar: p.plano.rejeitar.length, rejeicaoPulada: p.plano.rejeicaoPulada.length,
    associar: p.plano.associar.length, associacaoPulada: p.plano.associacaoPulada.length, associacoesNaColeta: p.plano.associacoesNaColeta,
  }
  if (!gravar) {
    console.log(JSON.stringify(sintese, null, 1))
    return console.log(`ensaio: nada gravado. Plano em ${pasta}/PLANO.json\nPara gravar: --gravar --plano=${planoSha} --autorizacao="…"`)
  }
  escreverJson(pasta, "ANTES.json", { autorizacao, planoSha, alvo, alvoUrl: url, em: new Date().toISOString(), linhasAntes: p.rejeitar.map((r) => r.antes), associacoesSemLinhaAntes: p.plano.associar })
  const depois: Json = { rejeitados: [] as Json[], associados: [] as Json[] }
  for (const r of p.rejeitar) {
    const u = await sb.from("work_external_ids").update({ is_rejected: true }).eq("work_id", r.work_id).eq("source", r.source).eq("external_id", r.external_id).eq("is_rejected", false).select("work_id")
    if (u.error) throw new Error(`rejeitar ${r.source}: ${u.error.message}`)
    if (u.data.length !== 1) throw new Error(`rejeitar ${r.work_id} ${r.source}: a linha mudou desde o plano`)
    depois.rejeitados.push({ work_id: r.work_id, source: r.source, external_id: r.external_id, antes: { is_rejected: r.antes.is_rejected } })
    registrarProgresso(pasta, depois, false)
  }
  for (const a of p.plano.associar) {
    const ins = await sb.from("work_external_ids").insert({ work_id: a.work_id, source: a.source, external_id: a.external_id, is_rejected: false }).select("work_id")
    if (ins.error) throw new Error(`associar ${a.source}: ${ins.error.message}`)
    depois.associados.push({ work_id: a.work_id, source: a.source, external_id: a.external_id })
    registrarProgresso(pasta, depois, false)
  }
  registrarProgresso(pasta, depois, true)
  console.log(JSON.stringify({ ...sintese, rejeitados: depois.rejeitados.length, associados: depois.associados.length }, null, 1))
  console.log(`recuperação: ${pasta} (desfazer: --desfazer=${pasta})`)
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
