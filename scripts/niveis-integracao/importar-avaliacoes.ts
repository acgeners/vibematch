/**
 * Importa as avaliações JÁ PAGAS da configuração B (Opus 5.5, medium, `niveis-b1`), com a procedência e a data da
 * evidência de cada uma. US$0: só lê arquivos em disco e grava direto nas tabelas da 233 (nenhuma chamada paga,
 * nenhum enriquecimento, nenhum recálculo — o recálculo é passo próprio da publicação).
 *
 * ALVO: NUVEM só com `--alvo=nuvem` (e a autorização); o alvo de trabalho é o stack LOCAL dos Níveis.
 *
 *   # NIVEIS_AUDITORIA=<pasta Auditoria> NIVEIS_BACKUPS=<.backups do checkout com os backups lidos>, nas duas formas
 *   # ensaio (padrão): lê o alvo, monta o plano, grava PLANO.json em .backups/niveis-importacao-…; nada no banco
 *   node_modules/.bin/tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/niveis-integracao/importar-avaliacoes.ts --alvo=local
 *   node_modules/.bin/tsx --tsconfig tsconfig.smoke.json --env-file=<arquivo com as credenciais da nuvem> scripts/niveis-integracao/importar-avaliacoes.ts --alvo=nuvem [--com-prioridade]
 *   # gravação: o hash do plano revisto + a autorização escrita
 *   … --gravar --plano=<hash> --autorizacao="<quem, quando, para quê>"
 *   # desfazer uma gravação (mesmo fluxo: ensaio, depois --gravar --plano=…)
 *   … --desfazer=.backups/niveis-importacao-<stamp>-avaliacoes-<alvo>
 *
 * 🔴 Gravação sem apagar nada: cada avaliação entra uma vez (o banco garante pela chave `origin_run, custom_id`);
 * a já presente é pulada. A avaliação em vigor de uma obra só é trocada pela importada se a do alvo for MAIS ANTIGA
 * (uma reavaliação feita pelo app depois da publicação fica). Tudo entra fora de vigor e a troca vem depois, uma obra
 * por vez. O `adult_by_level` só é gravado onde muda, e com o valor do plano conferido no UPDATE.
 *
 * Fontes (as quatro rodadas válidas da B): teste do raciocínio (`tr-bm-`), confirmação final (`cf-bn-`),
 * teste em medium (`vu-bn-`) e piloto (`nv-`). A lista das obras e a procedência da evidência saem de
 * `evidencias-2026-12-30/avaliadas/SITUACAO-AVALIADAS.json` (343 válidas, já sem as 19 reservadas).
 *
 * 🔴 Proteções:
 *   · nenhum caminho com NAO-ABRIR/LACRADO/SELAD/PROTEGIDO/RESERVAD é aberto; pedido marcado como selado
 *     no registro do lote (`hashesSeladas`) é pulado sem abrir o arquivo dele;
 *   · a etapa prioritária EM ANDAMENTO (`evidencias-2026-12-30/respostas/`) NÃO é lida por este script;
 *   · cada resposta é RECONFERIDA pelo mesmo validador do executor; nada é completado. Resposta inválida
 *     entra como avaliação inválida (sem níveis) e a obra fica pendente;
 *   · o modelo da resposta tem de ser `claude-opus-5-5` (senão aborta).
 */
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import type { SupabaseClient } from "@supabase/supabase-js"
import { conferirResultado } from "@/lib/ai-evaluation/niveis/resposta"
import type { ConferenciaDaResposta, ResultadoDoPedido } from "@/lib/ai-evaluation/niveis/resposta"
import { niveisConfiguracaoUsada, NIVEIS_MODELO } from "@/lib/ai-evaluation/niveis/config"
import { buildLevelEvaluationRows } from "@/lib/attributes/level-evaluation-rows"
import { adultByLevel } from "@/lib/attributes/levels"
import type { WorkLevels } from "@/lib/attributes/levels"
import {
  abrirPastaDeRecuperacao, blocos, cliente, decidirAlvo, escreverJson, exigirAutorizacao, hashDoPlano, jsonEstavel, lerTudo,
  pastaDaAuditoria, pastaDosBackups, pastaParaDesfazer, preConferirEsquema, registrarProgresso, semChavesPagas,
} from "./lib/importacao"
import type { Alvo } from "./lib/importacao"

// Fora do repositório (variáveis de ambiente, sem padrão): o material da avaliação e os backups lidos.
const AUD = pastaDaAuditoria()
const TB = `${AUD}/consolidacao-2026-12-20/base-N-2026-12-20/ampliacao-extremos-2026-12-21/piloto-configuracoes-2026-12-22/testes-B-opus-2026-12-26`
const NIV = `${AUD}/avaliador-niveis-2026-12-29`
const SITUACAO = `${NIV}/evidencias-2026-12-30/avaliadas/SITUACAO-AVALIADAS.json`
const CLASSIFICACAO = `${NIV}/evidencias-2026-12-30/avaliadas/CLASSIFICACAO-AVALIADAS.json`
const BACKUPS = pastaDosBackups()
const PROIB = /LACRADO|NAO-ABRIR|PROTEGIDO|SELAD|RESERVAD/i
/**
 * `--com-prioridade`: inclui a etapa prioritária (evidências de 30/12). Recusa enquanto o executor estiver
 * rodando (`ESTADO.txt`), e lê só o que ele deixou pronto — nunca mexe na pasta dele.
 */
const COM_PRIORIDADE = process.argv.includes("--com-prioridade")
const EV30 = `${NIV}/evidencias-2026-12-30`
const PRIORIDADE_COPIA = process.argv.find((x) => x.startsWith("--prioridade-copia="))?.slice("--prioridade-copia=".length) ?? null
const PRIORIDADE_DIR = PRIORIDADE_COPIA ?? `${EV30}/respostas`

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ler = (p: string): Json => {
  if (PROIB.test(p)) throw new Error(`caminho protegido recusado: ${p}`)
  return JSON.parse(fs.readFileSync(p, "utf8"))
}
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex")

interface Fonte { run: string; dir: string; prefixo: string; teste: string; sublotes?: boolean }
const FONTES: Fonte[] = [
  { run: "teste-raciocinio", dir: `${TB}/teste-raciocinio/respostas`, prefixo: "tr-bm-", teste: "teste-raciocinio" },
  { run: "confirmacao-final", dir: `${TB}/confirmacao-final/respostas`, prefixo: "cf-bn-", teste: "confirmacao-final" },
  { run: "teste-medium", dir: `${TB}/plano-versao-unica-2026-12-27/teste-medium/respostas`, prefixo: "vu-bn-", teste: "teste-medium" },
  { run: "piloto", dir: `${NIV}/respostas`, prefixo: "nv-", teste: "piloto", sublotes: true },
  ...(COM_PRIORIDADE ? [{ run: "prioridade", dir: PRIORIDADE_DIR, prefixo: "nv-", teste: "prioridade", sublotes: true }] : []),
]

// ── etapa prioritária: só depois que o executor terminou, ou de uma CÓPIA ESTÁVEL ─────────────
// `--prioridade-copia=<pasta>` (30/12/2026): lê de uma cópia das partes já concluídas (manifesto `COPIA-ESTAVEL.json`
// íntegro), nunca da pasta viva. A trava não sai: na pasta viva, RODANDO continua recusando; na cópia, toda resposta
// precisa ter o sublote concluído NA cópia (o "sem data do lote" abaixo aborta) e o manifesto precisa dizer `integra`.
if (COM_PRIORIDADE) {
  if (PRIORIDADE_COPIA) {
    const m = ler(path.join(PRIORIDADE_COPIA, "COPIA-ESTAVEL.json"))
    if (m.integra !== true) throw new Error(`a cópia da prioridade não está íntegra (${PRIORIDADE_COPIA})`)
  } else {
    const estado = fs.readFileSync(`${EV30}/logs-avaliacao/ESTADO.txt`, "utf8").trim().split("\n").at(-1) ?? ""
    if (/RODANDO/.test(estado)) throw new Error(`a etapa prioritária ainda está rodando — não importe agora (${estado}); use uma cópia estável (--prioridade-copia)`)
  }
}
const entradasPrioridade: Record<string, Json> = COM_PRIORIDADE ? (ler(`${EV30}/ENTRADAS-PRIORIDADE.json`).obras as Record<string, Json>) : {}
/** Procedência por obra da etapa prioritária: a coleta de 30/12 daquela obra (`coletadoEm`). */
function situacaoDaPrioridade(workId: string): Json | null {
  const e = entradasPrioridade[workId]
  if (!e) return null
  const c = ler(`${EV30}/coleta/${workId}.json`)
  return {
    teste: "prioridade",
    evidenciaAsOf: c.coletadoEm,
    evidenciaSource: "coleta 2026-12-30 (backup 2026-12-30T06-05-44-195Z)",
    mensagemSha256: e.sha256,
    classificacao: { edicaoAntes: e.estadoEdicao ?? null },
  }
}

// ── procedência da evidência ────────────────────────────────────────────────────────────────
const situacao = ler(SITUACAO).obras as Record<string, Json>
const classificacao = ler(CLASSIFICACAO).obras as Record<string, Json>
const takenAt = new Map<string, string>()
const backupTakenAt = (stamp: string) => {
  if (!takenAt.has(stamp)) takenAt.set(stamp, ler(path.join(BACKUPS, stamp, "manifest.json")).takenAt)
  return takenAt.get(stamp)!
}
/** Data da evidência: a do congelamento (início do dia, em São Paulo) ou o instante do backup lido. */
function evidencia(o: Json): { asOf: string; source: string } {
  if (o.evidenciaAsOf) return { asOf: o.evidenciaAsOf, source: o.evidenciaSource }
  const t: string = o.evidencia
  if (/^backup de /.test(t)) return { asOf: backupTakenAt(String(o.backupDaEvidencia).slice(0, 24)), source: `backup ${o.backupDaEvidencia}` }
  const m = /congelada(?: da nuvem)? em (\d{2})(?:–\d{2})?\/(\d{2})\/(\d{4})/.exec(t)
  if (!m) throw new Error(`evidência sem data reconhecível: ${t}`)
  return { asOf: `${m[3]}-${m[2]}-${m[1]}T00:00:00-03:00`, source: `congelada ${m[3]}-${m[2]}-${m[1]} (${o.backupDaEvidencia})` }
}
function flags(workId: string): string[] {
  const c = classificacao[workId]
  const f: string[] = []
  if (c?.podemComprometer?.length) f.push("evidencia_pode_estar_comprometida")
  if ((c?.provavelmenteNao ?? []).some((m: string) => /sinal adulto sem classificação/.test(m))) f.push("conteudo_adulto_sem_classificacao")
  if ((c?.provavelmenteNao ?? []).some((m: string) => /nota com 0 votos/.test(m))) f.push("nota_com_zero_votos_no_prompt")
  return f
}

/** As 3 obras sem resposta válida depois do reenvio (SITUACAO: `invalidasSemValida`; plano: `respondidasInvalidas`). */
const INVALIDAS_CONHECIDAS = new Set(["a650a454", "3e4cacb5", "5a0d777c"])
/** Procedência das inválidas: o registro por obra não existe; vale a da rodada (sem conferência por obra). */
function situacaoDaInvalida(f: Fonte): Json {
  if (f.run === "piloto") return { teste: "piloto", evidencia: "backup de 27/12/2026 (ENTRADAS-CATALOGO.json)", backupDaEvidencia: "2026-12-27T04-46-34-221Z" }
  return { teste: f.teste, evidencia: "congelada da nuvem em 29/11/2026", backupDaEvidencia: "2026-11-29T07-00-05-274Z (data não registrada por obra; a mais antiga da rodada)" }
}

// ── leitura das respostas ───────────────────────────────────────────────────────────────────
interface Resposta {
  run: string; customId: string; workId: string; arquivo: string; arquivoSha: string; reenvio: boolean
  loteId: string | null; evaluatedAt: string; evaluatedAtSource: "lote_concluido" | "lote_enviado"
  custoUsd: number | null; mensagemSha: string | null; capaSha: string | null; evidenciaSha: string | null
  duasVersoes: boolean; conf: ConferenciaDaResposta; situacao: Json
}

function resultadoDe(r: Json): ResultadoDoPedido {
  if (r.resultado !== "succeeded") return { tipo: r.resultado, erro: r.erro ?? null }
  if (r.uso?.model && r.uso.model !== NIVEIS_MODELO) throw new Error(`${r.customId}: modelo ${r.uso.model} ≠ ${NIVEIS_MODELO}`)
  return { tipo: "succeeded", mensagem: { content: r.resposta ? [{ type: "tool_use", name: "registrar_atributos", input: r.resposta }] : [], stop_reason: r.uso?.stop ?? null } }
}

const respostas: Resposta[] = []
const puladasSeladas: Record<string, number> = {}
const foraDaLista: Record<string, number> = {}
for (const f of FONTES) {
  const partes = fs.readdirSync(f.dir).filter((p) => !PROIB.test(p) && fs.statSync(path.join(f.dir, p)).isDirectory())
  const isPiloto = f.sublotes === true
  const pastas = f.run === "piloto" ? ["piloto", ...partes.filter((p) => p.startsWith("reenvio-"))] : partes
  for (const parte of pastas) {
    const base = path.join(f.dir, parte)
    const reenvio = parte.startsWith("reenvio-")
    // datas e marcas de selado por lote/sublote
    const concluido = new Map<string, string>()
    let enviadoEm: string | null = null
    const selados = new Set<string>()
    if (isPiloto) {
      for (const s of fs.readdirSync(base).filter((x) => /^sublote-\d+$/.test(x))) {
        const L = path.join(base, s, "LEDGER-SUBLOTE.json")
        if (fs.existsSync(L)) concluido.set(s, ler(L).concluidoEm)
      }
    } else {
      enviadoEm = ler(path.join(base, "LOTE.json")).enviadoEm
      for (const k of Object.keys(ler(path.join(base, "LEDGER.json")).hashesSeladas ?? {})) selados.add(k)
    }
    for (const arq of fs.readdirSync(base).filter((x) => x.startsWith(f.prefixo) && x.endsWith(".json"))) {
      const customId = arq.replace(/\.json$/, "")
      if (selados.has(customId) || selados.has(customId.replace(/-re$/, ""))) { puladasSeladas[f.run] = (puladasSeladas[f.run] ?? 0) + 1; continue }
      const p = path.join(base, arq)
      const txt = fs.readFileSync(p)
      const r = JSON.parse(txt.toString("utf8"))
      if (!r.workId) throw new Error(`${p}: sem workId`)
      let s = f.run === "prioridade" ? situacaoDaPrioridade(r.workId) : situacao[r.workId]
      if (!s || s.teste !== f.teste) {
        // Só as 3 obras que ficaram inválidas depois do reenvio podem estar fora da lista; qualquer outra aborta.
        if (s || !INVALIDAS_CONHECIDAS.has(r.workId.slice(0, 8))) throw new Error(`${p}: obra fora da lista das avaliadas`)
        foraDaLista[f.run] = (foraDaLista[f.run] ?? 0) + 1
        s = situacaoDaInvalida(f)
      }
      const duasVersoes = isPiloto ? Boolean(r.entrada?.duasVersoes) : s.classificacao?.edicaoAntes === "mixed"
      const conf = conferirResultado(resultadoDe(r), { duasVersoes })
      const evaluatedAt = isPiloto ? concluido.get(r.sublote) ?? null : enviadoEm
      if (!evaluatedAt) throw new Error(`${p}: sem data do lote`)
      respostas.push({
        run: f.run, customId: r.customId ?? customId, workId: r.workId, arquivo: p, arquivoSha: sha(txt), reenvio,
        loteId: r.loteId ?? null, evaluatedAt, evaluatedAtSource: isPiloto ? "lote_concluido" : "lote_enviado",
        custoUsd: typeof r.custoUsd === "number" ? r.custoUsd : null,
        mensagemSha: r.entrada?.mensagemSha256 ?? s.mensagemSha256 ?? null, capaSha: r.entrada?.capaSha256 ?? null,
        evidenciaSha: r.entrada?.evidenciaSha256 ?? null, duasVersoes, conf, situacao: s,
      })
    }
  }
}

// ── as 19 reservadas: SÓ no fim do lacre (D6), com autorização escrita ─────────────────────────
/**
 * `--com-reservadas --autorizacao-lacre="<quem, quando>"`: abre a pasta selada do teste em medium (a ÚNICA pasta
 * protegida que este script abre, e só com as duas opções) e importa as respostas como as demais. A integridade é
 * conferida pelos hashes que os registros NORMAIS dos lotes guardam (`hashesSeladas`): arquivo sem hash registrado,
 * hash sem arquivo ou obra fora do manifesto da rodada abortam antes de qualquer gravação. Duas versões e o hash da
 * mensagem saem do manifesto da rodada (`MENSAGENS-264.json`); a data da evidência é a mais antiga da rodada
 * (29/11/2026 — não há registro por obra), o lado que mais conta reviews como "novas desde a avaliação".
 */
const COM_RESERVADAS = process.argv.includes("--com-reservadas")
const reservadasLidas: string[] = []
if (COM_RESERVADAS) {
  const autorizacaoLacre = (process.argv.find((x) => x.startsWith("--autorizacao-lacre="))?.slice("--autorizacao-lacre=".length) ?? "").trim()
  if (autorizacaoLacre.split(/\s+/).filter(Boolean).length < 5) throw new Error('--com-reservadas exige --autorizacao-lacre="<quem autorizou o fim do lacre, e quando>"')
  const TM = `${TB}/plano-versao-unica-2026-12-27/teste-medium`
  const SELADAS = `${TM}/respostas-reservadas-SELADAS`
  const porHash = new Map<string, { customId: string; enviadoEm: string; reenvio: boolean }>()
  for (const parte of fs.readdirSync(`${TM}/respostas`).filter((p) => !PROIB.test(p) && fs.statSync(path.join(`${TM}/respostas`, p)).isDirectory())) {
    const base = path.join(`${TM}/respostas`, parte)
    const enviadoEm = ler(path.join(base, "LOTE.json")).enviadoEm as string
    for (const [customId, h] of Object.entries((ler(path.join(base, "LEDGER.json")).hashesSeladas ?? {}) as Record<string, string>)) {
      porHash.set(h, { customId, enviadoEm, reenvio: parte.startsWith("reenvio-") })
    }
  }
  const mensagens = ler(`${TM}/MENSAGENS-264.json`).obras as Record<string, Json>
  const arquivosSelados = (dir: string): string[] =>
    fs.readdirSync(dir).flatMap((n) => {
      const p = path.join(dir, n)
      return fs.statSync(p).isDirectory() ? arquivosSelados(p) : n.endsWith(".json") ? [p] : []
    })
  const vistos = new Set<string>()
  for (const p of arquivosSelados(SELADAS)) {
    const txt = fs.readFileSync(p)
    const h = sha(txt)
    const reg = porHash.get(h)
    if (!reg) throw new Error(`reservada sem hash registrado nos lotes (integridade): ${path.relative(SELADAS, p)}`)
    const r = JSON.parse(txt.toString("utf8"))
    if (!r.workId) throw new Error(`${path.relative(SELADAS, p)}: sem workId`)
    if (r.customId && r.customId !== reg.customId) throw new Error(`${path.relative(SELADAS, p)}: customId ${r.customId} ≠ registrado ${reg.customId}`)
    const m = mensagens[r.workId]
    if (!m) throw new Error(`reservada fora do manifesto da rodada: ${r.workId}`)
    const s = {
      teste: "teste-medium",
      evidencia: "congelada da nuvem em 29/11/2026",
      backupDaEvidencia: "2026-11-29T07-00-05-274Z (reservada até a publicação; data não registrada por obra, a mais antiga da rodada)",
      mensagemSha256: m.sha256,
      reservada: true,
    }
    const conf = conferirResultado(resultadoDe(r), { duasVersoes: Boolean(m.duas_versoes) })
    respostas.push({
      run: "teste-medium", customId: reg.customId, workId: r.workId, arquivo: p, arquivoSha: h, reenvio: reg.reenvio,
      loteId: r.loteId ?? null, evaluatedAt: reg.enviadoEm, evaluatedAtSource: "lote_enviado",
      custoUsd: typeof r.custoUsd === "number" ? r.custoUsd : null, mensagemSha: m.sha256 ?? null, capaSha: null, evidenciaSha: null,
      duasVersoes: Boolean(m.duas_versoes), conf, situacao: s,
    })
    vistos.add(h)
    reservadasLidas.push(r.workId)
  }
  const semArquivo = [...porHash.keys()].filter((h) => !vistos.has(h))
  if (semArquivo.length) throw new Error(`${semArquivo.length} respostas reservadas registradas nos lotes sem o arquivo na pasta selada (integridade)`)
  const obrasReservadas = new Set(reservadasLidas).size
  if (obrasReservadas !== 19) throw new Error(`esperava 19 obras reservadas, achou ${obrasReservadas}`)
}

// ── uma avaliação em vigor por obra: a válida mais recente (o reenvio vence a 1ª passada) ─────
const porObra = new Map<string, Resposta[]>()
for (const r of respostas) porObra.set(r.workId, [...(porObra.get(r.workId) ?? []), r])
const corrente = new Map<string, Resposta>()
for (const [w, rs] of porObra) {
  // A mais RECENTE vence (entre rodadas, a evidência mais nova); no empate de data, o reenvio.
  const validas = rs.filter((r) => r.conf.situacao !== "invalida").sort((a, b) => b.evaluatedAt.localeCompare(a.evaluatedAt) || Number(b.reenvio) - Number(a.reenvio))
  if (validas[0]) corrente.set(w, validas[0])
}
const esperadas = Object.keys(situacao)
if (COM_PRIORIDADE && !respostas.some((r) => r.run === "prioridade")) {
  throw new Error("nenhuma resposta da etapa prioritária no formato esperado (nv-*.json em sublotes): conferir o layout da pasta antes de importar")
}
const semValida = esperadas.filter((w) => !corrente.has(w))
const semResposta = esperadas.filter((w) => !porObra.has(w))

// ── linhas ──────────────────────────────────────────────────────────────────────────────────
const cfg = niveisConfiguracaoUsada({ lote: true })
const manifestoEntrada = sha(respostas.map((r) => `${r.arquivo}\t${r.arquivoSha}`).sort().join("\n"))
const avaliacoes: Json[] = []
const niveis: Json[] = []
const wls: WorkLevels[] = []
for (const r of respostas) {
  const ev = evidencia(r.situacao)
  // As linhas saem do MESMO dono que o avaliador do app usa (`lib/attributes/level-evaluation-rows.ts`).
  const linhas = buildLevelEvaluationRows(r.conf, {
    id: crypto.randomUUID(), workId: r.workId, isCurrent: corrente.get(r.workId) === r, duasVersoes: r.duasVersoes, config: cfg,
    messageSha256: r.mensagemSha, evidenceSha256: r.evidenciaSha, coverSha256: r.capaSha, evidenceAsOf: ev.asOf, evidenceSource: ev.source,
    evidenceFlags: r.situacao.reservada ? ['reservada_ate_a_publicacao'] : flags(r.workId), evaluatedAt: r.evaluatedAt, evaluatedAtSource: r.evaluatedAtSource, originRun: r.run,
    batchId: r.loteId, customId: r.customId, costUsd: r.custoUsd, importManifestSha256: manifestoEntrada,
  })
  avaliacoes.push(linhas.evaluation)
  niveis.push(...linhas.levels)
  if (linhas.workLevels) wls.push({ ...linhas.workLevels, evidenceFlags: [] })
}

const resumo = {
  geradoEm: new Date().toISOString(),
  fonteDaLista: SITUACAO,
  obrasEsperadas: esperadas.length,
  respostasLidas: respostas.length,
  porRodada: Object.fromEntries(FONTES.map((f) => [f.run, respostas.filter((r) => r.run === f.run).length])),
  puladasSeladas,
  reservadas: COM_RESERVADAS ? { respostas: reservadasLidas.length, obras: new Set(reservadasLidas).size } : "fora (lacre)",
  foraDaLista,
  avaliacoesValidasEmVigor: corrente.size,
  avaliacoesInvalidas: respostas.filter((r) => r.conf.situacao === "invalida").length,
  obrasSemValida: semValida,
  obrasSemResposta: semResposta,
  comDuasVersoes: [...corrente.values()].filter((r) => r.duasVersoes).length,
  convencaoDaArte: [...corrente.values()].filter((r) => r.conf.situacao === "valida_convencao_arte").length,
  marcas: Object.fromEntries(["evidencia_pode_estar_comprometida", "conteudo_adulto_sem_classificacao", "nota_com_zero_votos_no_prompt"].map((k) => [k, [...corrente.keys()].filter((w) => flags(w).includes(k)).length])),
  linhasDeNivel: niveis.length,
  manifestoDaEntradaSha256: manifestoEntrada,
}

// ── plano contra o ALVO (só leitura) ────────────────────────────────────────────────────────
const chave = (run: unknown, cid: unknown) => `${String(run)}\t${String(cid)}`
const semId = (r: Json) => { const { id: _id, is_current: _c, evaluation_id: _e, ...resto } = r; return resto } // eslint-disable-line @typescript-eslint/no-unused-vars
const niveisPorAvaliacao = new Map<string, Json[]>()
for (const n of niveis) niveisPorAvaliacao.set(String(n.evaluation_id), [...(niveisPorAvaliacao.get(String(n.evaluation_id)) ?? []), n])
const conteudoSha = (a: Json) => sha(jsonEstavel({ avaliacao: semId(a), niveis: (niveisPorAvaliacao.get(String(a.id)) ?? []).map(semId) }))

async function planejar(sb: SupabaseClient, alvo: Alvo) {
  const obras = [...new Set(avaliacoes.map((a) => String(a.work_id)))].sort()
  const noAlvo: Json[] = []
  const works = new Map<string, Json>()
  for (const b of blocos(obras, 100)) {
    noAlvo.push(...(await lerTudo(() => sb.from("attribute_level_evaluations").select("id, work_id, origin_run, custom_id, is_current, evaluated_at, status").in("work_id", b), ["id"])))
    for (const w of await lerTudo(() => sb.from("works").select("id, is_archived, edition_state, adult_by_level").in("id", b), ["id"])) works.set(String(w.id), w)
  }
  const porChave = new Map(noAlvo.filter((r) => r.custom_id != null).map((r) => [chave(r.origin_run, r.custom_id), r]))
  const correnteNoAlvo = new Map(noAlvo.filter((r) => r.is_current).map((r) => [String(r.work_id), r]))
  const ausentes = obras.filter((w) => !works.has(w))
  const arquivadas = obras.filter((w) => works.get(w)?.is_archived)
  const fora = new Set([...ausentes, ...arquivadas])

  const inserir = avaliacoes.filter((a) => !fora.has(String(a.work_id)) && !porChave.has(chave(a.origin_run, a.custom_id)))
  const jaPresentes = avaliacoes.filter((a) => porChave.has(chave(a.origin_run, a.custom_id))).length
  const trocas: Json[] = []
  const mantidas: Json[] = []
  const adulto: Json[] = []
  for (const wl of wls) {
    if (fora.has(wl.workId)) continue
    const cand = avaliacoes.find((a) => a.id === wl.evaluationId)!
    const atual = correnteNoAlvo.get(wl.workId) ?? null
    const k = chave(cand.origin_run, cand.custom_id)
    let ficaANossa = false
    if (atual && atual.custom_id != null && chave(atual.origin_run, atual.custom_id) === k) ficaANossa = true
    else if (atual && String(atual.evaluated_at) >= String(cand.evaluated_at)) {
      // A do alvo é mais recente (ex.: reavaliação pelo app depois da publicação): não é sobrescrita.
      mantidas.push({ work_id: wl.workId, corrente: { id: atual.id, origin_run: atual.origin_run, custom_id: atual.custom_id, evaluated_at: atual.evaluated_at }, importada: { origin_run: cand.origin_run, custom_id: cand.custom_id, evaluated_at: cand.evaluated_at } })
    } else {
      trocas.push({ work_id: wl.workId, de: atual ? { id: atual.id, origin_run: atual.origin_run, custom_id: atual.custom_id, evaluated_at: atual.evaluated_at } : null, para: { origin_run: cand.origin_run, custom_id: cand.custom_id, evaluated_at: cand.evaluated_at } })
      ficaANossa = true
    }
    if (!ficaANossa) continue
    const w = works.get(wl.workId)!
    const v = adultByLevel(wl, (w.edition_state as string | null) ?? null)
    if (Boolean(w.adult_by_level) !== v) adulto.push({ work_id: wl.workId, de: Boolean(w.adult_by_level), para: v, estruturaMudou: (w.edition_state === "mixed") !== wl.twoVersions })
  }
  const plano = {
    tipo: "avaliacoes",
    alvo,
    manifestoDaEntradaSha256: manifestoEntrada,
    inserir: inserir.map((a) => ({ origin_run: a.origin_run, custom_id: a.custom_id, work_id: a.work_id, status: a.status, conteudoSha256: conteudoSha(a) })),
    jaPresentes,
    trocas,
    mantidasPorSerMaisRecentes: mantidas,
    adultoPorNivel: adulto,
    obrasAusentesNoAlvo: ausentes,
    obrasArquivadasNoAlvo: arquivadas,
  }
  return { plano, inserir, correnteNoAlvo, works }
}

async function executar(sb: SupabaseClient, pasta: string, p: Awaited<ReturnType<typeof planejar>>) {
  const depois: Json = { avaliacoesInseridas: [] as Json[], trocasFeitas: [] as Json[], adultoGravado: [] as Json[] }
  const idDe = new Map<string, string>() // chave → id no alvo
  for (const b of blocos(p.inserir, 100)) {
    // Entram SEM estar em vigor: a troca vem depois, uma obra por vez, como no avaliador do app.
    const linhas = b.map((a) => ({ ...a, is_current: false }))
    const r = await sb.from("attribute_level_evaluations").insert(linhas).select("id, origin_run, custom_id, work_id")
    if (r.error) throw new Error(`avaliações: ${r.error.message}`)
    if (r.data.length !== b.length) throw new Error("avaliações: o banco aceitou menos linhas que as enviadas")
    for (const x of r.data) { idDe.set(chave(x.origin_run, x.custom_id), x.id); depois.avaliacoesInseridas.push(x) }
    registrarProgresso(pasta, depois, false)
    const nv = b.flatMap((a) => (niveisPorAvaliacao.get(String(a.id)) ?? []).map((n) => ({ ...n, evaluation_id: a.id })))
    for (const c of blocos(nv, 500)) {
      const rn = await sb.from("work_attribute_levels").insert(c).select("work_id")
      if (rn.error) throw new Error(`níveis: ${rn.error.message}`)
      if (rn.data.length !== c.length) throw new Error("níveis: o banco aceitou menos linhas que as enviadas")
    }
  }
  for (const t of p.plano.trocas) {
    let para = idDe.get(chave(t.para.origin_run, t.para.custom_id))
    if (!para) {
      // Já estava no alvo (reexecução depois de um passo parcial): pega o id gravado.
      const r = await sb.from("attribute_level_evaluations").select("id").eq("origin_run", t.para.origin_run).eq("custom_id", t.para.custom_id).single()
      if (r.error) throw new Error(`troca ${t.work_id}: ${r.error.message}`)
      para = r.data.id as string
    }
    if (t.de) {
      const u = await sb.from("attribute_level_evaluations").update({ is_current: false }).eq("id", t.de.id).eq("is_current", true).select("id")
      if (u.error) throw new Error(`troca ${t.work_id} (desligar): ${u.error.message}`)
      if (u.data.length !== 1) throw new Error(`troca ${t.work_id}: a avaliação em vigor mudou desde o plano`)
    }
    const l = await sb.from("attribute_level_evaluations").update({ is_current: true }).eq("id", para).select("id")
    if (l.error) throw new Error(`troca ${t.work_id} (ligar): ${l.error.message}`)
    depois.trocasFeitas.push({ work_id: t.work_id, de: t.de?.id ?? null, para })
    registrarProgresso(pasta, depois, false)
  }
  for (const a of p.plano.adultoPorNivel) {
    const u = await sb.from("works").update({ adult_by_level: a.para }).eq("id", a.work_id).eq("adult_by_level", a.de).select("id")
    if (u.error) throw new Error(`adult_by_level ${a.work_id}: ${u.error.message}`)
    if (u.data.length !== 1) throw new Error(`adult_by_level ${a.work_id}: o valor mudou desde o plano`)
    depois.adultoGravado.push(a)
    registrarProgresso(pasta, depois, false)
  }
  registrarProgresso(pasta, depois, true)
  return { inseridas: depois.avaliacoesInseridas.length, niveis: niveis.filter((n) => idDe.has(chave(avaliacoes.find((a) => a.id === n.evaluation_id)?.origin_run, avaliacoes.find((a) => a.id === n.evaluation_id)?.custom_id))).length, trocas: depois.trocasFeitas.length, adulto: depois.adultoGravado.length }
}

/** O inverso, na ordem inversa: devolve o 18+ e a avaliação em vigor anteriores, e apaga só o que esta gravação inseriu. */
function planoDeDesfazer(d: { antes: Json; depois: Json }) {
  return {
    tipo: "desfazer-avaliacoes",
    pasta: d.antes.pasta,
    adulto: [...(d.depois.adultoGravado ?? [])].reverse().map((a: Json) => ({ work_id: a.work_id, voltaPara: a.de })),
    trocas: [...(d.depois.trocasFeitas ?? [])].reverse().map((t: Json) => ({ work_id: t.work_id, desligar: t.para, religar: t.de })),
    apagar: (d.depois.avaliacoesInseridas ?? []).map((x: Json) => x.id),
  }
}
async function desfazer(sb: SupabaseClient, pl: ReturnType<typeof planoDeDesfazer>) {
  for (const a of pl.adulto) {
    const u = await sb.from("works").update({ adult_by_level: a.voltaPara }).eq("id", a.work_id).select("id")
    if (u.error) throw new Error(`desfazer adult_by_level ${a.work_id}: ${u.error.message}`)
  }
  for (const t of pl.trocas) {
    const d = await sb.from("attribute_level_evaluations").update({ is_current: false }).eq("id", t.desligar).select("id")
    if (d.error) throw new Error(`desfazer troca ${t.work_id}: ${d.error.message}`)
    if (t.religar) {
      const r = await sb.from("attribute_level_evaluations").update({ is_current: true }).eq("id", t.religar).select("id")
      if (r.error) throw new Error(`desfazer troca ${t.work_id} (religar): ${r.error.message}`)
    }
  }
  let apagadas = 0
  for (const b of blocos(pl.apagar, 100)) {
    // Os níveis saem junto (FK com ON DELETE CASCADE). Só os ids que esta gravação inseriu.
    const r = await sb.from("attribute_level_evaluations").delete().in("id", b).select("id")
    if (r.error) throw new Error(`desfazer avaliações: ${r.error.message}`)
    apagadas += r.data.length
  }
  return { adultoDevolvido: pl.adulto.length, trocasDesfeitas: pl.trocas.length, avaliacoesApagadas: apagadas }
}

/** `--despejar=<arquivo>`: as linhas geradas (sem os ids aleatórios), para conferir refatorações. */
function despejar() {
  const alvo = process.argv.find((x) => x.startsWith("--despejar="))?.slice("--despejar=".length)
  if (!alvo) return
  const idx = new Map(avaliacoes.map((a, i) => [a.id as string, i]))
  const semId = (r: Json) => ({ ...r, id: undefined, evaluation_id: r.evaluation_id ? idx.get(r.evaluation_id) : undefined })
  fs.writeFileSync(alvo, JSON.stringify({ avaliacoes: avaliacoes.map(semId), niveis: niveis.map(semId), wls: wls.map((w) => ({ ...w, evaluationId: idx.get(w.evaluationId) })) }))
}

async function main() {
  semChavesPagas()
  despejar()
  if (semResposta.length) throw new Error(`${semResposta.length} obras da lista sem resposta encontrada: ${semResposta.slice(0, 5).join(", ")}`)
  const { alvo, url, key } = decidirAlvo(process.argv, process.env)
  const sb = cliente(url, key)
  const esquema = await preConferirEsquema(sb)

  const paraDesfazer = pastaParaDesfazer(process.argv, "avaliacoes", alvo)
  if (paraDesfazer) {
    const pl = planoDeDesfazer({ ...paraDesfazer, antes: { ...paraDesfazer.antes, pasta: paraDesfazer.pasta } })
    const planoSha = hashDoPlano(pl)
    const { gravar, autorizacao } = exigirAutorizacao(process.argv, planoSha)
    console.log(JSON.stringify({ alvo, desfazer: paraDesfazer.pasta, adulto: pl.adulto.length, trocas: pl.trocas.length, apagar: pl.apagar.length, planoSha }, null, 1))
    if (!gravar) return console.log(`ensaio do desfazer: nada gravado. Para executar: --desfazer=${paraDesfazer.pasta} --gravar --plano=${planoSha} --autorizacao="…"`)
    const r = await desfazer(sb, pl)
    escreverJson(paraDesfazer.pasta, `DESFEITO-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, { autorizacao, planoSha, ...r })
    return console.log(JSON.stringify({ desfeito: r }, null, 1))
  }

  const p = await planejar(sb, alvo)
  const planoSha = hashDoPlano(p.plano)
  const { gravar, autorizacao } = exigirAutorizacao(process.argv, planoSha)
  const pasta = abrirPastaDeRecuperacao("avaliacoes", alvo)
  escreverJson(pasta, "PLANO.json", { ...resumo, modo: gravar ? `gravar (${alvo})` : `ensaio (${alvo}, nada gravado)`, alvoUrl: url, esquema, planoSha, plano: p.plano })
  const sintese = {
    alvo, planoSha, avaliacoesParaInserir: p.plano.inserir.length, jaPresentes: p.plano.jaPresentes, trocasDeAvaliacaoEmVigor: p.plano.trocas.length,
    mantidasPorSerMaisRecentes: p.plano.mantidasPorSerMaisRecentes.length, adultoPorNivelMuda: p.plano.adultoPorNivel.length,
    obrasAusentesNoAlvo: p.plano.obrasAusentesNoAlvo.length, obrasArquivadasNoAlvo: p.plano.obrasArquivadasNoAlvo.length,
    validasEmVigorNaEntrada: resumo.avaliacoesValidasEmVigor, invalidasNaEntrada: resumo.avaliacoesInvalidas,
  }
  if (!gravar) {
    console.log(JSON.stringify(sintese, null, 1))
    return console.log(`ensaio: nada gravado. Plano em ${pasta}/PLANO.json\nPara gravar: --gravar --plano=${planoSha} --autorizacao="…"`)
  }
  escreverJson(pasta, "ANTES.json", {
    autorizacao, planoSha, alvo, alvoUrl: url, em: new Date().toISOString(),
    avaliacaoEmVigorAntes: Object.fromEntries([...p.correnteNoAlvo].map(([w, r]) => [w, r.id])),
    adultoPorNivelAntes: Object.fromEntries(p.plano.adultoPorNivel.map((a: Json) => [a.work_id, a.de])),
  })
  const gravacao = await executar(sb, pasta, p)
  console.log(JSON.stringify({ ...sintese, gravacao }, null, 1))
  console.log(`recuperação: ${pasta} (desfazer: --desfazer=${pasta})`)
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
