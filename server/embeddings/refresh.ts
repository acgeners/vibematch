import "server-only"

// Geração de embeddings (custa API). NÃO é `"use server"`: `refreshEmbeddingForWork`
// roda dentro da cascata de criação (sem sessão), então gate aqui a mataria; e como
// endpoint público era gasto de API grátis pra qualquer um. A fachada
// `server/actions/embeddings.ts` expõe só `refreshEmbeddings` (o botão do painel).

import { createAdminClient } from "@/lib/supabase/admin"
import { TAG_GROUP_ID_TO_NORMALIZED_SLUG } from "@/lib/constants/tag-groups-utils"
import type { CategoryScoreMap, CriterionSlug } from "@/types/domain"
import {
  buildEmbeddingInput,
  type EmbeddingInputData,
} from "@/lib/ml/embedding-input"
import {
  embedTexts,
  EMBEDDING_MODEL,
  MAX_BATCH_SIZE,
} from "@/lib/ml/embeddings"
import {
  classifyEmbeddingError,
  isAccountWideFailure,
  isStatementTimeout,
} from "@/lib/ml/embedding-failure"
import type { EmbeddingFailure, EmbeddingFailureKind } from "@/lib/ml/embedding-failure"
import { pickPrimarySynopsis } from "@/lib/work-derived"
import { buildReviewContext } from "@/lib/tags/infer-from-text"
import { ensureAdmin } from "@/server/queries/current-user"
import { fetchAllRows } from "@/lib/supabase/paginate"

/**
 * Tamanho da PÁGINA das duas leituras, não um teto de resultado.
 *
 * 🔴 Era `QUERY_LIMIT = 2000` aplicado numa requisição só, e isso causava dois
 * problemas de naturezas opostas — ver `loadEmbeddingCandidates`.
 */
const PAGE_SIZE = 200

/**
 * Linhas por comando de GRAVAÇÃO em `work_embeddings` (a chamada à OpenAI segue em lotes de
 * `MAX_BATCH_SIZE`).
 *
 * 🔴 O Supabase corta todo comando que chega pela API em 8 s (`statement_timeout` do papel
 * `authenticator`), e cada vetor gravado é encaixado no índice HNSW, conta pesada de CPU. A CPU do
 * banco gratuito oscila muito: em 21/12/2026 a MESMA busca no índice, toda em cache, levou de 9 ms
 * a 694 ms. Nesse dia 24 vetores num comando só estouraram o limite e nenhum foi gravado.
 */
export const WRITE_BATCH_SIZE = 5

/**
 * 🔴 Teto rígido de UMA execução (D3, 30/12/2026: o re-embed do catálogo sem as notas da v32 foi autorizado até
 * US$0,10; a estimativa é ~US$0,03). Recusa ANTES de chamar a OpenAI se a estimativa passar, e para antes do lote
 * seguinte se o gasto real mais a estimativa do lote passarem. text-embedding-3-small: US$0,02 por milhão de tokens.
 */
export const EMBEDDING_REFRESH_MAX_USD = 0.1
const USD_POR_MTOK = 0.02
/** Estimativa CONSERVADORA: 2 caracteres por token (o texto destas obras dá ~4). Erra para cima, de propósito. */
export const estimarTokens = (texto: string) => Math.ceil(texto.length / 2)
export const custoDeTokens = (tokens: number) => (tokens / 1_000_000) * USD_POR_MTOK
const usd = (v: number) => `US$${v.toFixed(4).replace(".", ",")}`

/** Esperas antes de repetir uma gravação que passou do tempo (3 tentativas no total). */
const WRITE_RETRY_DELAYS_MS = [1_000, 3_000]

type UpsertRow = {
  work_id: string
  embedding: string
  model_name: string
  input_hash: string
  updated_at: string
}

/**
 * Grava um lote pequeno. Só o tempo esgotado é repetido: é a falha que passa sozinha quando a CPU
 * do banco alivia. Repetir aqui não chama a OpenAI de novo — o vetor já está pago.
 * Exceção lançada (queda de conexão) volta como erro, para não ser confundida com falha da OpenAI.
 */
async function upsertWithRetry(
  supabase: ReturnType<typeof createAdminClient>,
  rows: UpsertRow[],
): Promise<{ message: string } | null> {
  for (let attempt = 0; ; attempt++) {
    let error: { message: string; code?: string } | null
    try {
      ;({ error } = await supabase.from("work_embeddings").upsert(rows, { onConflict: "work_id" }))
    } catch (err) {
      error = { message: err instanceof Error ? err.message : String(err) }
    }
    if (!error) return null
    const delay = WRITE_RETRY_DELAYS_MS[attempt]
    if (delay === undefined || !isStatementTimeout(error)) return error
    console.warn(`[embeddings] gravação de ${rows.length} obras passou do tempo; nova tentativa em ${delay} ms`)
    await new Promise((resolve) => setTimeout(resolve, delay))
  }
}

export interface RefreshEmbeddingsResult {
  totalWorks: number
  /** Quantas obras já tinham embedding atualizado (hash bate). */
  skipped: number
  /** Quantas obras embedaram nesta execução. */
  refreshed: number
  /** Tokens consumidos no total — multiplique por $0.02/M pra estimar custo. */
  tokensUsed: number
  /** Estimativa de custo em USD (text-embedding-3-small: $0.02/M tokens). */
  estimatedCostUsd: number
  /** Quantas obras falharam. */
  failed: number
  /**
   * POR QUE falharam, agrupado por motivo — é o que o aviso imprime.
   * Antes só a contagem voltava, e o aviso mandava "ver os logs do servidor",
   * que não é um lugar do app.
   */
  failures: EmbeddingFailure[]
}

interface WorkForEmbedding {
  workId: string
  data: EmbeddingInputData
}

interface ExistingHashRow {
  work_id: string
  input_hash: string
  model_name: string
}

function buildWorkFromRow(row: Record<string, unknown>): WorkForEmbedding {
  const categoryScores: CategoryScoreMap = {}
  for (const cs of (row.category_scores as Array<{ criterion_slug: string; score: number }> | null) ??
    []) {
    categoryScores[cs.criterion_slug as CriterionSlug] = Number(cs.score)
  }

  const tags = ((row.work_tags as
    | Array<{ tags?: { name?: string; tag_group_id?: string | null } | null }>
    | null) ?? [])
    .map((wt) => wt?.tags)
    .filter(
      (t): t is { name: string; tag_group_id?: string | null } => Boolean(t?.name),
    )
    .map((t) => ({
      name: t.name,
      group: t.tag_group_id ? TAG_GROUP_ID_TO_NORMALIZED_SLUG[t.tag_group_id] ?? null : null,
    }))

  const synopsis = pickPrimarySynopsis(
    (row.work_synopses as
      | Array<{ text?: string | null; is_primary?: boolean | null; position?: number | null }>
      | undefined)?.map((s) => ({
      text: s.text ?? null,
      is_primary: s.is_primary ?? null,
      position: s.position ?? null,
    })),
  )

  const reviewContext =
    buildReviewContext(row.review_summary, row.review_digest) ?? null

  return {
    workId: row.id as string,
    data: {
      synopsis,
      tags,
      categoryScores,
      reviewContext,
    },
  }
}

type Candidate = WorkForEmbedding & { hash: string; text: string }

const EXISTING_COLS = "work_id, input_hash, model_name"

/**
 * Envolve uma leitura com o NOME do passo — e traduz a falha de transporte.
 *
 * 🔴 `fetchAllRows` rotula só o erro que o PostgREST DEVOLVE (`{ error }`). Um
 * corte de conexão não é isso: o `fetch` do Node LANÇA, e a exceção sobe crua até
 * o toast, que exibia exatamente `TypeError: terminated` — uma mensagem que não
 * diz nem o que estava sendo lido, nem que a causa é transporte e não código. Foi
 * o que a Ana viu no painel de embeddings.
 */
async function comContexto<T>(rotulo: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    // `terminated` é o erro do undici pra "o corpo da resposta morreu no meio".
    const dica = /terminated|socket|ECONNRESET|fetch failed|aborted/i.test(msg)
      ? " (a resposta foi cortada no meio — timeout do PostgREST ou queda de conexão, não erro de código; rode de novo)"
      : ""
    throw new Error(`${rotulo} falhou: ${msg}${dica}`)
  }
}

/** O caminho de UMA obra não pagina — mas tem que falhar igual ao paginado. */
async function fetchOne<T>(
  query: () => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  label: string,
): Promise<T[]> {
  const { data, error } = await query()
  if (error) throw new Error(`${label}: ${error.message}`)
  return data ?? []
}

/**
 * Carrega o catálogo e os hashes já persistidos, em PÁGINAS.
 *
 * 🔴 **Duas leituras, dois problemas opostos, os dois silenciosos** (2026-08-14):
 *
 * 1. **`works` vinha numa requisição só** — `.limit(2000)` sobre o catálogo com
 *    quatro joins embutidos e as colunas mais gordas da tabela (`review_digest`,
 *    `review_summary`). Medido: **8,6 MB crus em 978 linhas**. É a maior resposta
 *    única do app, e ela é o suspeito do `TypeError: terminated` que o painel de
 *    embeddings mostrou: undici lança isso quando o CORPO da resposta morre no
 *    meio — o que acontece se o PostgREST estourar o `statement_timeout` DEPOIS de
 *    já ter mandado os headers. ⚠️ Isso é a hipótese mais provável, não uma causa
 *    confirmada: a falha não foi reproduzida, e um corte de rede dá a mesma
 *    mensagem. A paginação vale de qualquer forma — cada página fica bem abaixo de
 *    qualquer timeout, e o erro passa a dizer QUAL página caiu.
 *
 * 2. **`work_embeddings` não paginava NEM tinha limite** ⇒ o corte default de
 *    1000 linhas do PostgREST, o erro que este projeto mais paga. Medido no mesmo
 *    dia: **985 linhas — 15 do estouro.** A partir de 1001, as linhas cortadas
 *    sumiriam do mapa de hashes, as obras correspondentes passariam por "nunca
 *    embedadas" e seriam **re-embedadas e re-pagas a cada execução**, com o painel
 *    dizendo "N atualizados" e nada acusando. Erro que produz resultado.
 *
 * ⚠️ Página de 200 e não 1000: o peso aqui é BYTE, não linha — 1000 linhas desta
 * projeção são os mesmos 8,6 MB de antes, só que com `.range()` em volta.
 */
async function loadEmbeddingCandidates(workId?: string): Promise<{
  totalWorks: number
  skipped: number
  candidates: Candidate[]
}> {
  const supabase = createAdminClient()

  const WORK_COLS = `id, review_digest, review_summary,
       category_scores(criterion_slug, score),
       work_tags(tags(name, tag_group_id)),
       work_synopses(text, is_primary, position)`

  const [workRows, existingRows] = await Promise.all([
    workId
      ? fetchOne(() => supabase.from("works").select(WORK_COLS).eq("id", workId), "works")
      : comContexto("Leitura do catálogo", () =>
          fetchAllRows<Record<string, unknown>>(
            () =>
              supabase
                .from("works")
                .select(WORK_COLS)
                .eq("is_archived", false),
            { orderBy: ["id"], label: "loadEmbeddingCandidates(works)", page: PAGE_SIZE },
          ),
        ),
    workId
      ? fetchOne(
          () => supabase.from("work_embeddings").select(EXISTING_COLS).eq("work_id", workId),
          "work_embeddings",
        )
      : comContexto("Leitura dos embeddings já salvos", () =>
          fetchAllRows<ExistingHashRow>(
            () => supabase.from("work_embeddings").select(EXISTING_COLS),
            { orderBy: ["work_id"], label: "loadEmbeddingCandidates(work_embeddings)", page: PAGE_SIZE },
          ),
        ),
  ])

  const existingByWork = new Map<string, ExistingHashRow>(
    (existingRows as ExistingHashRow[]).map((r) => [r.work_id, r]),
  )

  const works = (workRows as Array<Record<string, unknown>>).map(buildWorkFromRow)
  const totalWorks = works.length

  const candidates: Candidate[] = []
  let skipped = 0

  for (const w of works) {
    const { text, hash } = buildEmbeddingInput(w.data)
    const existing = existingByWork.get(w.workId)
    const upToDate = existing?.input_hash === hash && existing?.model_name === EMBEDDING_MODEL
    if (upToDate) {
      skipped += 1
      continue
    }
    candidates.push({ ...w, hash, text })
  }

  return { totalWorks, skipped, candidates }
}

export interface EmbeddingsPendingCount {
  totalWorks: number
  pending: number
}

/**
 * Conta obras com embedding desatualizado (sem chamar a OpenAI). Usa o mesmo
 * critério do refresh: hash atual difere do persistido, modelo mudou, ou não
 * há linha em work_embeddings.
 */
export async function countStaleEmbeddings(): Promise<EmbeddingsPendingCount> {
  const { totalWorks, candidates } = await loadEmbeddingCandidates()
  return { totalWorks, pending: candidates.length }
}

/**
 * O que o próximo "Atualizar embeddings" enviaria e quanto custaria, pela MESMA estimativa conservadora do teto
 * (sem chamar a OpenAI). Para conferir, antes da publicação, que o re-embed cabe no teto.
 */
export async function estimateEmbeddingsRefresh(): Promise<{ pending: number; caracteres: number; tokensEstimados: number; usdEstimado: number; teto: number }> {
  const { candidates } = await loadEmbeddingCandidates()
  const caracteres = candidates.reduce((s, c) => s + c.text.length, 0)
  const tokens = candidates.reduce((s, c) => s + estimarTokens(c.text), 0)
  return { pending: candidates.length, caracteres, tokensEstimados: tokens, usdEstimado: custoDeTokens(tokens), teto: EMBEDDING_REFRESH_MAX_USD }
}

/**
 * Identifica obras com embedding desatualizado e re-embeda apenas elas.
 *
 * Critério "desatualizado": `input_hash` da obra atual difere do que está
 * persistido em `work_embeddings`, OU não existe registro pra essa obra,
 * OU `model_name` mudou.
 */
export async function refreshEmbeddings(): Promise<RefreshEmbeddingsResult> {
  const gate = await ensureAdmin()
  if (!gate.ok) throw new Error(gate.error)
  const supabase = createAdminClient()
  const { totalWorks, skipped, candidates } = await loadEmbeddingCandidates()

  if (candidates.length === 0) {
    return {
      totalWorks,
      skipped,
      refreshed: 0,
      tokensUsed: 0,
      estimatedCostUsd: 0,
      failed: 0,
      failures: [],
    }
  }

  const estimado = custoDeTokens(candidates.reduce((s, c) => s + estimarTokens(c.text), 0))
  if (estimado > EMBEDDING_REFRESH_MAX_USD) {
    // Nada é enviado: a estimativa conservadora já passa do teto.
    return {
      totalWorks,
      skipped,
      refreshed: 0,
      tokensUsed: 0,
      estimatedCostUsd: 0,
      failed: candidates.length,
      failures: [
        {
          kind: "teto_de_custo",
          detail: `a estimativa (${usd(estimado)} para ${candidates.length} obras) passa do teto de ${usd(EMBEDDING_REFRESH_MAX_USD)} por execução; nada foi enviado`,
          works: candidates.length,
        },
      ],
    }
  }

  const { refreshed, failed, failures, totalTokens } = await embedAndUpsert(supabase, candidates, EMBEDDING_REFRESH_MAX_USD)

  return {
    totalWorks,
    skipped,
    refreshed,
    tokensUsed: totalTokens,
    estimatedCostUsd: custoDeTokens(totalTokens),
    failed,
    failures,
  }
}

/**
 * Núcleo compartilhado: embeda os candidatos em chunks (alinhados ao batch da
 * API pra erros granulares) e faz upsert em work_embeddings (onConflict work_id).
 * Usado por refreshEmbeddings (catálogo) e refreshEmbeddingForWork (1 obra).
 *
 * ⚠️ Motivo que vale pra CONTA inteira (sem crédito, chave recusada, chave ausente)
 * encerra o laço: o próximo lote receberia a mesma recusa. As obras não tentadas
 * contam como falha pelo MESMO motivo — senão o total do aviso diria menos do que
 * ficou sem embedding.
 */
async function embedAndUpsert(
  supabase: ReturnType<typeof createAdminClient>,
  candidates: Candidate[],
  maxUsd: number = EMBEDDING_REFRESH_MAX_USD,
): Promise<{
  refreshed: number
  failed: number
  failures: EmbeddingFailure[]
  totalTokens: number
}> {
  let refreshed = 0
  let failed = 0
  let totalTokens = 0
  const porMotivo = new Map<string, EmbeddingFailure>()
  const registrar = (kind: EmbeddingFailureKind, detail: string, works: number) => {
    failed += works
    const chave = `${kind}|${detail}`
    const atual = porMotivo.get(chave)
    if (atual) atual.works += works
    else porMotivo.set(chave, { kind, detail, works })
  }

  for (let i = 0; i < candidates.length; i += MAX_BATCH_SIZE) {
    const chunk = candidates.slice(i, i + MAX_BATCH_SIZE)
    const estimadoDoLote = custoDeTokens(chunk.reduce((s, c) => s + estimarTokens(c.text), 0))
    if (custoDeTokens(totalTokens) + estimadoDoLote > maxUsd) {
      const restantes = candidates.length - i
      registrar(
        "teto_de_custo",
        `o teto de ${usd(maxUsd)} por execução seria passado (gasto até aqui ${usd(custoDeTokens(totalTokens))}); ${restantes} obras não foram enviadas`,
        restantes,
      )
      break
    }
    try {
      const { vectors, tokensUsed } = await embedTexts(chunk.map((c) => c.text))
      totalTokens += tokensUsed

      const rows: UpsertRow[] = chunk.map((c, idx) => ({
        work_id: c.workId,
        embedding: JSON.stringify(vectors[idx]),
        model_name: EMBEDDING_MODEL,
        input_hash: c.hash,
        updated_at: new Date().toISOString(),
      }))

      // Gravação em lotes pequenos: um lote que falhar perde só as obras dele, e o resto do
      // que a OpenAI já devolveu (e cobrou) é gravado.
      for (let j = 0; j < rows.length; j += WRITE_BATCH_SIZE) {
        const part = rows.slice(j, j + WRITE_BATCH_SIZE)
        const upsertErr = await upsertWithRetry(supabase, part)
        if (upsertErr) {
          console.error(`[embeddings] gravação falhou (chunk ${i}, obras ${j}–${j + part.length - 1}): ${upsertErr.message}`)
          registrar("gravacao", upsertErr.message, part.length)
        } else {
          refreshed += part.length
        }
      }
    } catch (err) {
      const { kind, detail } = classifyEmbeddingError(err)
      console.error(`[embeddings] chunk ${i} (${chunk.length} obras) falhou [${kind}]:`, detail)
      registrar(kind, detail, chunk.length)
      if (isAccountWideFailure(kind)) {
        const naoTentadas = candidates.length - (i + chunk.length)
        if (naoTentadas > 0) {
          console.error(
            `[embeddings] ${naoTentadas} obras não foram tentadas: o motivo vale pra conta inteira`,
          )
          registrar(kind, detail, naoTentadas)
        }
        break
      }
    }
  }

  return { refreshed, failed, failures: [...porMotivo.values()], totalTokens }
}

export interface RefreshEmbeddingForWorkResult {
  /** true se re-embedou; false se o input_hash não mudou (no-op). */
  refreshed: boolean
  tokensUsed: number
  estimatedCostUsd: number
  failed: boolean
  /** Por que falhou (vazio quando não falhou). */
  failures: EmbeddingFailure[]
}

/**
 * Escopa o refresh de embedding a UMA obra (passo final da cascata generate_all).
 * Reusa loadEmbeddingCandidates(workId): se o input_hash não mudou, é no-op barato
 * (o embedding depende de sinopse+tags+scores+digest, então roda por último).
 */
export async function refreshEmbeddingForWork(
  workId: string,
): Promise<RefreshEmbeddingForWorkResult> {
  const supabase = createAdminClient()
  const { candidates } = await loadEmbeddingCandidates(workId)
  if (candidates.length === 0) {
    return { refreshed: false, tokensUsed: 0, estimatedCostUsd: 0, failed: false, failures: [] }
  }
  const { refreshed, failed, failures, totalTokens } = await embedAndUpsert(supabase, candidates)
  return {
    refreshed: refreshed > 0,
    tokensUsed: totalTokens,
    estimatedCostUsd: (totalTokens / 1_000_000) * 0.02,
    failed: failed > 0,
    failures,
  }
}
