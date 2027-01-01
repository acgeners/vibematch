import "server-only"
import { cache } from "react"
import { createAdminClient } from "@/lib/supabase/admin"
import { createUserClient } from "@/lib/supabase/user"
import { getSessionUserId, getOwnerUserId, ensureSignedIn, ensurePermission } from "./current-user"
import { writeWithLabelTransitions } from "@/lib/server/predictions/label-transition"
import { createLabelTransitionDeps } from "@/lib/server/predictions/label-transition-io"
import type { SynopsisQuality, SynopsisQualitySource } from "@/types/domain"
import { parseMixedEdition } from "@/lib/editions/mixed-edition"
import type { MixedEdition } from "@/lib/editions/mixed-edition"
import type { ReadEditionContext } from "@/lib/editions/read-edition"
import { groupRowsByPlan, planReadEditionsForWrite } from "./read-edition-plan"
import { after } from "next/server"
import { computeTasteUserScore, TASTE_SCORE_KEYS } from "./pilot-taste"
import { splitByTasteLabel, touchesLabelOrGate } from "@/lib/ratings/taste-label-restore"
import type { LabelState } from "@/lib/ratings/taste-label-restore"

// ═══════════════════════════════════════════════════════════════════════════════════════
// Estado de LEITURA per-usuário — FATIA 1 (PLANO-MULTIUSER-FASE2.md §13)
//
// Este arquivo é o ÚNICO lugar que responde às duas perguntas da fatia:
//   1. de onde vem o estado de leitura de quem está olhando?   (get)
//   2. para onde vai o estado de leitura de quem está clicando? (write)
// Espalhar essas respostas seria repetir 8 vezes uma decisão que erra em silêncio.
//
// ── O modelo (FASE D — o dono passou a ler o espelho) ─────────────────────────────────
//
//   LEITURA   TODOS     → `user_work_state`  (as próprias linhas, SEM fallback)
//   ESCRITA   TODOS     → `user_work_state`  (cliente de SESSÃO, a RLS vale)
//
// Uma fonte, um caminho, sem ramo. É a pré-condição do `DROP COLUMN` das 19 colunas
// pessoais de `works` (§13.4): enquanto o dono LESSE `works`, dropar era impossível.
//
// ── Por que o ramo do dono existiu, e por que ele caiu ─────────────────────────────────
//
// Na Fatia 1 o dono continuou lendo `works` por um motivo concreto: OITO writers gravavam
// aquelas colunas, e quatro deles (`createWork`, `updateWork`, `addWorksToList`, o import de
// CSV) eram caminhos de CURADORIA que NÃO espelhavam. Se o espelho fosse a fonte do dono
// naquele momento, um import de planilha atualizaria `works` e a /reading dele mostraria os
// capítulos ANTIGOS — sem erro e sem log.
//
// **A Fase A (PR #136) converteu os oito.** A razão caiu junto. E não é fé: com o espelho
// já em dia, as 19 colunas do dono batem com `works` nas 882 obras (0 divergências, medido
// contra o banco antes desta troca) — ou seja, trocar a fonte de leitura do dono é, hoje,
// provadamente um no-op. É o único momento em que essa troca é gratuita; deixar passar seria
// ter que reprovar tudo de novo depois.
//
// ⚠️ O custo: o dono paga UMA query a mais por request (as ~882 linhas do espelho dele), que
// antes vinha de graça embutida na linha de `works`. É memoizada por request (React `cache`),
// então uma página com tabela + KPIs + cards paga uma só.
// ═══════════════════════════════════════════════════════════════════════════════════════

/** As 8 notas pós-leitura ("Como foi pra você"). */
export const POST_READING_COLUMNS = [
  "post_story_score",
  "post_fl_score",
  "post_ml_score",
  "post_character_development_score",
  "post_pacing_score",
  "post_art_visual_score",
  "post_impact_immersion_score",
  "post_originality_score",
] as const

export type PostReadingColumn = (typeof POST_READING_COLUMNS)[number]

export interface PersonalWorkState {
  // ── Acompanhamento (Fatia 1)
  isFavorite: boolean
  personalStatusId: number | null
  chaptersRead: number | null
  /** Dia (YYYY-MM-DD) — normalizado. Ver `toDay()`. */
  lastReadAt: string | null

  // ── Gosto (Fatia 2a): a nota, as anotações, o interesse e a pós-leitura.
  //
  // ⚠️ O SCORING NÃO LÊ DAQUI. O Ridge, a chance, o viés de atributo, o ledger e o perfil de
  // gosto continuam lendo `works` — porque lá moram os RÓTULOS DO DONO, que é com o que o
  // modelo dele foi treinado. Trocar aquelas leituras por estas faria o modelo treinar com o
  // dado de quem abriu a página: notas erradas, sem erro e sem log. Ver §13.3 do plano.
  userScore: number | null
  observations: string | null
  observationAdjustment: number
  synopsisQuality: SynopsisQuality | null
  synopsisQualitySource: SynopsisQualitySource | null
  synopsisQualityPredictionId: string | null
  synopsisInterestSkipped: boolean
  postScores: Record<PostReadingColumn, number | null>
  /**
   * A versão que a avaliação descreve (obra mixed, mig 216): `normal` | `r18`, ou `null` — sem
   * avaliação, ou avaliação histórica de versão desconhecida. Dono da regra: `lib/editions/read-edition.ts`.
   */
  readEdition: MixedEdition | null
}

const EMPTY_POST_SCORES = Object.fromEntries(
  POST_READING_COLUMNS.map((c) => [c, null]),
) as Record<PostReadingColumn, number | null>

/**
 * O estado de uma obra que a pessoa nunca tocou (sem linha no espelho).
 *
 * `synopsisQualitySource` é `null` porque não há ♥: sem valor não existe origem. Isto
 * mudou na **migration 179** — antes a coluna era `NOT NULL DEFAULT 'legacy_unknown'` e
 * este default era a mesma string, o que fazia toda obra nunca tocada aparecer carimbada
 * como "Desconhecido" e entrar no filtro de proveniência. Hoje a view `works_owner`
 * também devolve `null` (o `coalesce` saiu junto) e um CHECK garante o par
 * `(synopsis_quality IS NULL) = (synopsis_quality_source IS NULL)`.
 */
export const EMPTY_PERSONAL_STATE: PersonalWorkState = {
  isFavorite: false,
  personalStatusId: null,
  chaptersRead: null,
  lastReadAt: null,
  userScore: null,
  readEdition: null,
  observations: null,
  observationAdjustment: 0,
  synopsisQuality: null,
  synopsisQualitySource: null,
  synopsisQualityPredictionId: null,
  synopsisInterestSkipped: false,
  postScores: EMPTY_POST_SCORES,
}

/** As colunas pessoais, como vêm de uma linha de `works` (ou do espelho — os nomes batem). */
export interface WorkReadingColumns {
  is_favorite?: boolean | null
  personal_status_id?: number | null
  chapters_read?: number | null
  last_read_at?: string | null
  user_score?: number | null
  /** Mig 216 — ver `PersonalWorkState.readEdition`. */
  read_edition?: string | null
  observations?: string | null
  observation_adjustment?: number | null
  synopsis_quality?: SynopsisQuality | string | null
  synopsis_quality_source?: SynopsisQualitySource | string | null
  synopsis_quality_prediction_id?: string | null
  synopsis_interest_skipped?: boolean | null
  post_story_score?: number | null
  post_fl_score?: number | null
  post_ml_score?: number | null
  post_character_development_score?: number | null
  post_pacing_score?: number | null
  post_art_visual_score?: number | null
  post_impact_immersion_score?: number | null
  post_originality_score?: number | null
}

/** As 12 colunas de gosto, para os `select` (a Fatia 2a). */
export const TASTE_COLUMNS = [
  "user_score",
  "observations",
  "observation_adjustment",
  "synopsis_quality",
  "synopsis_quality_source",
  "synopsis_quality_prediction_id",
  "synopsis_interest_skipped",
  ...POST_READING_COLUMNS,
] as const

/** As 4 de acompanhamento (Fatia 1) + as 12 de gosto (Fatia 2a). */
export const PERSONAL_COLUMNS = [
  "is_favorite",
  "personal_status_id",
  "chapters_read",
  "last_read_at",
  ...TASTE_COLUMNS,
] as const

/**
 * ⚠️ Os dois lados têm TIPOS diferentes: `works.last_read_at` é **date** ("2025-02-03") e
 * `user_work_state.last_read_at` é **timestamptz** (assim nasceu na mig 138) — a mesma data
 * volta da API como "2025-02-03T00:00:00+00:00".
 *
 * Não é cosmético: meia-noite UTC, formatada no fuso do Brasil (UTC-3), é o DIA ANTERIOR. Sem
 * esta normalização, trocar a fonte de leitura empurraria toda "última leitura" um dia pra
 * trás — em silêncio, e só para quem lê do espelho. Cortar em 10 caracteres serve aos dois
 * formatos e devolve exatamente o que `works.last_read_at` sempre devolveu.
 */
export function toDay(value: string | null | undefined): string | null {
  return value == null ? null : String(value).slice(0, 10)
}

function stateFromMirrorRow(row: WorkReadingColumns): PersonalWorkState {
  const postScores = Object.fromEntries(
    POST_READING_COLUMNS.map((c) => [c, (row[c] as number | null | undefined) ?? null]),
  ) as Record<PostReadingColumn, number | null>

  return {
    isFavorite: Boolean(row.is_favorite ?? false),
    personalStatusId: row.personal_status_id ?? null,
    chaptersRead: row.chapters_read ?? null,
    lastReadAt: toDay(row.last_read_at),
    userScore: row.user_score ?? null,
    observations: row.observations ?? null,
    observationAdjustment: Number(row.observation_adjustment ?? 0),
    synopsisQuality: (row.synopsis_quality as SynopsisQuality | null) ?? null,
    synopsisQualitySource: (row.synopsis_quality_source as SynopsisQualitySource | null) ?? null,
    synopsisQualityPredictionId: row.synopsis_quality_prediction_id ?? null,
    synopsisInterestSkipped: Boolean(row.synopsis_interest_skipped ?? false),
    postScores,
    readEdition: parseMixedEdition(row.read_edition),
  }
}

/** Alias público (o nome citado na mig 143 e no script de backfill). */
export const personalStateFromRow = stateFromMirrorRow

const PAGE = 1000

export interface PersonalStateReader {
  /**
   * Dono do estado que este leitor representa — `null` quando NÃO HÁ SESSÃO.
   *
   * ⚠️ `null` de propósito, e o tipo é a proteção. Até 2026-08-03 este campo devolvia o id do
   * DONO para o anônimo, com o comentário de que era "só para satisfazer o tipo". Não era: dois
   * módulos o usavam como identidade real — `resolvePersonalFilterIds` filtrava
   * `user_work_state` por ele e `getFavoritesSummary` o usava como chave de `unstable_cache`.
   * Resultado, medido em produção: um visitante sem conta abria `/reading` e via a lista de
   * obras que o dono acompanha ("Obras que você acompanha", "Continuar lendo"), com o progresso
   * zerado — porque `get()` já devolvia vazio, mas o `userId` não.
   *
   * Um id de outra pessoa nunca "satisfaz o tipo": ou é a identidade da requisição, ou é `null`.
   * Quem precisar de um id para escrever deve exigir sessão explicitamente.
   */
  userId: string | null
  /**
   * Estado pessoal do usuário atual para uma obra. Obra sem linha = estado vazio (é o que
   * "não acompanho isto" significa) — nunca o estado de outra pessoa.
   *
   * ⚠️ NÃO recebe mais a linha de `works`. Recebia, e para o dono aquelas colunas ERAM a
   * resposta. Agora a resposta vem sempre do espelho — e o parâmetro foi REMOVIDO de
   * propósito: deixá-lo aí, ignorado, seria um convite a alguém "otimizar" de volta pro
   * caminho antigo e reintroduzir o ramo que esta fase existe pra apagar.
   */
  get(workId: string): PersonalWorkState
}

/**
 * Leitor do estado pessoal do usuário da requisição. Memoizado por request (React `cache`):
 * uma página que renderiza tabela + KPIs + cards paga uma query só.
 *
 * ⚠️ Usa `getSessionUserId()` (null sem sessão), NUNCA `getCurrentUserId()`. Este arquivo já
 * dizia que cair no singleton para o anônimo era intencional — "o catálogo é compartilhado
 * por design". O catálogo é; o ESTADO DE LEITURA não. Pelo caminho antigo, um visitante sem
 * conta via os favoritos, o status ("Lendo", "Terminei"), os capítulos lidos e as notas do
 * dono espalhados pelo catálogo, como se fossem dele. Isso não é catálogo compartilhado, é
 * dado pessoal de uma pessoa exposto a quem passa.
 *
 * Anônimo → estado vazio, que é o que "não acompanho isto" já significa em toda a API. E não
 * custa query nenhuma: sem sessão não há o que carregar (também poupa egress).
 */
export const getPersonalStateReader = cache(async (): Promise<PersonalStateReader> => {
  const sessionId = await getSessionUserId()

  if (!sessionId) {
    // Sem sessão não há identidade — e emprestar a do dono aqui foi exatamente o que vazou a
    // lista de leitura dele para visitantes anônimos (ver o comentário de `userId` acima).
    return {
      userId: null,
      get: () => EMPTY_PERSONAL_STATE,
    }
  }

  return getPersonalStateReaderFor(sessionId)
})

/**
 * O mesmo leitor para uma conta JÁ RESOLVIDA, memoizado por conta e por requisição. Para código que roda onde a
 * sessão não pode ser lida — dentro de `unstable_cache` — e recebe a conta de fora, como manda o Next.
 */
export const getPersonalStateReaderFor = cache(async (userId: string): Promise<PersonalStateReader> => {
  const byWorkId = await loadUserWorkState(userId)
  return {
    userId,
    get: (workId) => byWorkId.get(workId) ?? EMPTY_PERSONAL_STATE,
  }
})

/** Todas as linhas de estado de um usuário, paginadas. */
async function loadUserWorkState(userId: string): Promise<Map<string, PersonalWorkState>> {
  const supabase = createAdminClient()
  const byWorkId = new Map<string, PersonalWorkState>()

  // ⚠️ Paginado: o `select` corta em 1000 linhas SEM AVISAR. São 882 obras hoje — abaixo do
  // teto, mas o dia em que passarem, um select cru devolveria um recorte e a página diria,
  // convicta, que as obras 1001+ não têm estado nenhum.
  // Literal de propósito: o client do Supabase tipa o retorno a partir da STRING do select —
  // montá-la com `join()` devolve `ParserError` em vez das colunas. Se mexer em
  // PERSONAL_COLUMNS, mexa aqui também.
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("user_work_state")
      .select(
        `work_id, is_favorite, personal_status_id, chapters_read, last_read_at,
         user_score, observations, observation_adjustment,
         synopsis_quality, synopsis_quality_source, synopsis_quality_prediction_id,
         synopsis_interest_skipped,
         post_story_score, post_fl_score, post_ml_score, post_character_development_score,
         post_pacing_score, post_art_visual_score, post_impact_immersion_score,
         post_originality_score, read_edition`,
      )
      .eq("user_id", userId)
      .order("work_id", { ascending: true })
      .range(from, from + PAGE - 1)

    if (error) throw new Error(`user_work_state: ${error.message}`)
    if (!data?.length) break
    for (const row of data) {
      byWorkId.set(row.work_id as string, stateFromMirrorRow(row as WorkReadingColumns))
    }
    if (data.length < PAGE) break
  }

  return byWorkId
}

/**
 * Ids das obras do usuário atual que casam com um filtro de estado pessoal.
 *
 * `null` = "não há filtro pessoal nenhum" (o caller não pediu). É a ÚNICA razão de um `null`
 * hoje — o dono também recebe a lista de ids, como todo mundo.
 *
 * ⚠️ Lista VAZIA significa "nenhuma obra casa", e o caller tem que devolver resultado vazio —
 * NÃO ignorar o filtro. Ignorar vazaria o catálogo inteiro como se fosse tudo favorito dela.
 *
 * 🔴 Isto NÃO serve pra filtrar por STATUS de leitura, e a diferença é sutil o bastante pra
 * ter custado caro: uma obra SEM linha em `user_work_state` **é** "Want to Read" (é o default
 * que o resto do app usa). Mas uma lista de ids só consegue dizer quem TEM linha — ela não
 * consegue dizer "e também todas as que não têm". Como o /ranking filtra por
 * ["Want to Read", "Untracked"] POR PADRÃO, filtrar status por id fazia a Leitora (zero
 * linhas) abrir um catálogo de 882 obras e ler "Nenhuma obra encontrada". Não deu erro — deu
 * vazio, que é pior. Status se filtra EM MEMÓRIA, sobre o estado já resolvido (que carrega o
 * default). Favorito e Interesse ♥ podem sair por id: sem linha = não é favorito e não tem ♥,
 * e aí a lista de ids diz a verdade inteira.
 */
export async function resolvePersonalFilterIds(filter: {
  personalStatusIds?: number[] | null
  onlyFavorites?: boolean
  /** Interesse ♥ manual (`synopsis_quality`) — Fatia 2a. */
  synopsisQualities?: string[] | null
}): Promise<string[] | null> {
  const { personalStatusIds, onlyFavorites, synopsisQualities } = filter
  const wantsStatus = personalStatusIds != null && personalStatusIds.length > 0
  const wantsInterest = synopsisQualities != null && synopsisQualities.length > 0
  if (!wantsStatus && !onlyFavorites && !wantsInterest) return null

  const reader = await getPersonalStateReader()
  // Sem sessão não existe "meu estado": devolve LISTA VAZIA, que os chamadores já leem como
  // "não acompanho nada". ⚠️ `[]`, nunca `null` — `null` aqui significa "sem filtro pessoal" e
  // faria a página cair no catálogo inteiro.
  //
  // ⚠️ Este guard é explícito de propósito: o `.eq()` do Supabase aceita `null` sem erro de
  // tipo nem de runtime, então tornar `reader.userId` nullable NÃO faz o compilador apontar
  // esta linha — ela compilava e vazava. Só a checagem explícita fecha.
  if (!reader.userId) return []

  const supabase = createAdminClient()
  const ids: string[] = []

  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from("user_work_state")
      .select("work_id")
      .eq("user_id", reader.userId)
      .order("work_id", { ascending: true })
      .range(from, from + PAGE - 1)

    if (wantsStatus) query = query.in("personal_status_id", personalStatusIds)
    if (onlyFavorites) query = query.eq("is_favorite", true)
    if (wantsInterest) query = query.in("synopsis_quality", synopsisQualities)

    const { data, error } = await query
    if (error) throw new Error(`user_work_state: ${error.message}`)
    if (!data?.length) break
    ids.push(...data.map((r) => r.work_id as string))
    if (data.length < PAGE) break
  }

  return ids
}

// ═══════════════════════════════════════════════════════════════════════════════════════
// ESCRITA
//
// ⚠️ Isto NÃO é uma server action (o arquivo não tem "use server") — é chamado de DENTRO
// delas. Toda função exportada de um arquivo "use server" vira um endpoint HTTP público, e
// um writer de estado que aceita `userId` como argumento seria um "escreva na linha de quem
// você quiser". O `userId` aqui vem sempre de `ensureSignedIn()`, no call site.
// ═══════════════════════════════════════════════════════════════════════════════════════

/** Acompanhamento (Fatia 1). */
export type ReadingStatePatch = Partial<{
  is_favorite: boolean
  personal_status_id: number | null
  chapters_read: number | null
  last_read_at: string | null
}>

/** Gosto (Fatia 2a): nota, anotações, interesse ♥ e as 8 pós-leitura. */
export type TasteStatePatch = Partial<{
  user_score: number | null
  /** Nota rápida 0–10 (mig 171). NÃO é o rótulo — ver lib/onboarding/quick-score-precedence.ts. */
  quick_score: number | null
  observations: string | null
  observation_adjustment: number
  synopsis_quality: string | null
  synopsis_quality_source: string | null
  synopsis_quality_prediction_id: string | null
  synopsis_interest_skipped: boolean
  post_story_score: number | null
  post_fl_score: number | null
  post_ml_score: number | null
  post_character_development_score: number | null
  post_pacing_score: number | null
  post_art_visual_score: number | null
  post_impact_immersion_score: number | null
  post_originality_score: number | null
}>

export type PersonalStatePatch = ReadingStatePatch & TasteStatePatch

/**
 * `readEditionsWritten`: quantas linhas tiveram a versão da avaliação gravada/limpa (mig 216).
 * `categoriesWon`: as obras em que a nota das categorias de gosto decidiu, e o `user_score` do patch não
 * entrou (`splitByTasteLabel`). Quem conta "notas alteradas" desconta estas.
 */
export type WriteResult = { error: string | null; readEditionsWritten?: number; categoriesWon?: string[] }

/**
 * Grava o estado pessoal de UM usuário em N obras. Upsert idempotente.
 *
 * Vai no cliente de SESSÃO (`createUserClient`) de propósito: a RLS da mig 142 exige
 * `user_id = auth.uid()` no `with check`, então uma tentativa de escrever na linha de outra
 * pessoa é NEGADA pelo Postgres — em vez de virar dado errado em silêncio, que é o que a
 * service role faria se algum dia o `user_id` viesse errado daqui.
 */
export async function writeReadingState(
  userId: string,
  workIds: string[],
  patch: PersonalStatePatch,
  editionContext: ReadEditionContext = { kind: "default" },
  /** `skipTasteRestore`: quem APAGA a nota de propósito (remover, desfazer). */
  opts: { skipTasteRestore?: boolean } = {},
): Promise<WriteResult> {
  const ids = Array.from(new Set(workIds.filter(Boolean)))
  if (ids.length === 0) return { error: null }

  const supabase = await createUserClient()
  return writeByTasteLabel(supabase, userId, ids, patch, opts, (groupIds, groupPatch) =>
    writeSessionRows(supabase, userId, groupIds, groupPatch, editionContext),
  )
}

/** A gravação de `writeReadingState`, já com o patch que vale para estas obras. */
async function writeSessionRows(
  supabase: Awaited<ReturnType<typeof createUserClient>>,
  userId: string,
  ids: string[],
  patch: PersonalStatePatch,
  editionContext: ReadEditionContext,
): Promise<WriteResult> {
  // A versão da avaliação (obra mixed, mig 216) — ver lib/editions/read-edition.ts.
  const plano = await planReadEditionsForWrite(
    { userId, workIds: ids, patch, context: editionContext },
    { stateClient: supabase },
  )
  if (plano.error) return { error: plano.error }
  if (Object.keys(patch).length === 0 && plano.plans.size === 0) return { error: null }

  const now = new Date().toISOString()
  const grupos = groupRowsByPlan(
    ids.map((workId) => ({ user_id: userId, work_id: workId, ...patch, updated_at: now })),
    plano.plans,
  )

  // A nota passa por AQUI em todo caminho de sessão (form, status, nota rápida, ficha de gosto,
  // criar obra, import de lista). É o ponto único que captura a previsão PRÉ-nota — ver
  // lib/server/predictions/label-transition.ts. Patch sem `user_score` passa direto.
  const { result } = await writeWithLabelTransitions({
    userId,
    workIds: ids,
    nextScore: nextLabel(patch),
    source: "writeReadingState",
    deps: createLabelTransitionDeps({ userId, stateClient: supabase, ledgerClient: supabase }),
    write: async () => {
      for (const rows of grupos) {
        const { error } = await supabase
          .from("user_work_state")
          .upsert(rows, { onConflict: "user_id,work_id" })
        if (error) return { error: `Falha salvando o seu estado: ${error.message}` }
      }
      return { error: null }
    },
  })
  return result.error ? result : { error: null, readEditionsWritten: plano.plans.size }
}

type StateClient = Awaited<ReturnType<typeof createUserClient>> | ReturnType<typeof createAdminClient>

/**
 * Categorias de gosto completas + leitura liberada ⇒ a nota da obra é a delas, venha a escrita de onde vier
 * (regra e motivo em `lib/ratings/taste-label-restore.ts`). Divide a escrita ANTES de gravar, pelos dois
 * escritores. Um lote com mais de um grupo grava em mais de um upsert: se um falha, os anteriores ficam.
 */
async function writeByTasteLabel(
  client: StateClient,
  userId: string,
  ids: string[],
  patch: PersonalStatePatch,
  opts: { skipTasteRestore?: boolean },
  write: (ids: string[], patch: PersonalStatePatch) => Promise<WriteResult>,
): Promise<WriteResult> {
  if (opts.skipTasteRestore || !touchesLabelOrGate(patch)) return write(ids, patch)
  const { groups, changed, won } = await planTasteLabels(client, userId, ids, patch)
  let last: WriteResult = { error: null }
  let editions = 0
  for (const g of groups) {
    last = await write(g.ids, g.patch)
    if (last.error) return last
    editions += last.readEditionsWritten ?? 0
  }
  if (changed.length > 0) await markTasteLabelRecalc(userId)
  const result: WriteResult = groups.length === 1 ? last : { error: null, readEditionsWritten: editions }
  return won.length > 0 ? { ...result, categoriesWon: won } : result
}

/** Lê o que `splitByTasteLabel` precisa. Falha de leitura loga e grava o patch como veio, como antes da regra. */
async function planTasteLabels(
  client: StateClient,
  userId: string,
  ids: string[],
  patch: PersonalStatePatch,
): Promise<{ groups: { ids: string[]; patch: PersonalStatePatch }[]; changed: string[]; won: string[] }> {
  const asIs = { groups: [{ ids, patch }], changed: [], won: [] }
  try {
    const labelByWork = new Map<string, number | null>()
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await client
        .from("pilot_taste_scores")
        // As 8: o Final entra na nota quando avaliado; lendo só as 7, a conta voltaria à média antiga.
        .select(["work_id", ...TASTE_SCORE_KEYS].join(", "))
        .eq("user_id", userId)
        .in("work_id", ids.slice(i, i + 100))
      if (error) throw new Error(`categorias: ${error.message}`)
      for (const t of (data ?? []) as unknown as Record<string, unknown>[]) {
        const label = computeTasteUserScore(t as never)
        if (label != null) labelByWork.set(t.work_id as string, label)
      }
    }
    if (labelByWork.size === 0) return asIs

    const complete = [...labelByWork.keys()]
    const stored = new Map<string, Record<string, unknown>>()
    const totals = new Map<string, number | null>()
    const catalog = createAdminClient() // o total de capítulos é catálogo: o cliente de sessão não lê `works`
    for (let i = 0; i < complete.length; i += 100) {
      const chunk = complete.slice(i, i + 100)
      const { data, error } = await client
        .from("user_work_state")
        .select("work_id, user_score, personal_status_id, chapters_read")
        .eq("user_id", userId)
        .in("work_id", chunk)
      if (error) throw new Error(`estado: ${error.message}`)
      for (const r of data ?? []) stored.set(r.work_id as string, r)
      const { data: works, error: worksError } = await catalog.from("works").select("id, total_chapters").in("id", chunk)
      if (worksError) throw new Error(`obras: ${worksError.message}`)
      for (const w of works ?? []) totals.set(w.id as string, (w.total_chapters as number | null) ?? null)
    }
    const has = (k: keyof PersonalStatePatch) => Object.prototype.hasOwnProperty.call(patch, k)
    const states: LabelState[] = complete.map((workId) => {
      const r = stored.get(workId)
      return {
        workId,
        personalStatusId: has("personal_status_id") ? (patch.personal_status_id ?? null) : ((r?.personal_status_id as number | null) ?? null),
        chaptersRead: has("chapters_read") ? (patch.chapters_read ?? null) : ((r?.chapters_read as number | null) ?? null),
        totalChapters: totals.get(workId) ?? null,
        score: r?.user_score == null ? null : Number(r.user_score),
      }
    })
    return splitByTasteLabel(ids, patch, states, labelByWork)
  } catch (e) {
    console.error("[tasteLabels]", e instanceof Error ? e.message : e)
    return asIs
  }
}

/** O rótulo mudou: a Nota Prevista precisa ser refeita. Import dinâmico: a fila puxa o cálculo inteiro. */
async function markTasteLabelRecalc(userId: string): Promise<void> {
  try {
    if (userId === (await getOwnerUserId())) {
      const { markRecalcPending } = await import("@/server/recalc/queue")
      await markRecalcPending("tasteLabels")
    } else {
      const { scheduleUserRecalc } = await import("@/server/recalc/user-recalc-schedule")
      after(() => scheduleUserRecalc(userId, "tasteLabels"))
    }
  } catch (e) {
    console.error("[tasteLabels] recálculo não marcado:", e instanceof Error ? e.message : e)
  }
}

/**
 * Apaga o estado pessoal de UM usuário em N obras — a linha inteira, como se a obra nunca tivesse
 * sido tocada. É o "Desfazer última" do deck e o "Remover" da tela de notas das boas-vindas (o deck
 * só oferece obra SEM linha, então desfazer é voltar exatamente ao antes, e não gravar "Untracked").
 *
 * Nota existente sai ANTES por `writeReadingState`, para a medição prospectiva registrar a nota
 * apagada (lib/server/predictions/label-transition.ts); a linha sai pelo cliente de SESSÃO — a
 * política `_own_delete` da mig 142 garante no banco que é dela.
 */
export async function deleteReadingState(
  userId: string,
  workIds: string[],
): Promise<{ error: string | null; hadLabel: boolean; hadInterest: boolean }> {
  const ids = Array.from(new Set(workIds.filter(Boolean)))
  if (ids.length === 0) return { error: null, hadLabel: false, hadInterest: false }

  const supabase = await createUserClient()
  const { data: rows, error } = await supabase
    .from("user_work_state")
    .select("work_id, user_score, synopsis_quality")
    .eq("user_id", userId)
    .in("work_id", ids)
  if (error) return { error: error.message, hadLabel: false, hadInterest: false }
  const labeled = (rows ?? []).filter((r) => r.user_score != null).map((r) => r.work_id as string)
  const hadInterest = (rows ?? []).some((r) => r.synopsis_quality != null)
  if (labeled.length > 0) {
    const clear = await writeReadingState(
      userId,
      labeled,
      { user_score: null, quick_score: null },
      { kind: "default" },
      { skipTasteRestore: true }, // apagar é o objetivo: a linha sai logo abaixo
    )
    if (clear.error) return { error: clear.error, hadLabel: true, hadInterest }
  }
  const { error: delError } = await supabase
    .from("user_work_state")
    .delete()
    .eq("user_id", userId)
    .in("work_id", ids)
  if (delError) return { error: delError.message, hadLabel: labeled.length > 0, hadInterest }
  return { error: null, hadLabel: labeled.length > 0, hadInterest }
}

/** `undefined` = o patch não toca a nota; `null` = a nota está sendo APAGADA. */
function nextLabel(patch: PersonalStatePatch): number | null | undefined {
  return Object.prototype.hasOwnProperty.call(patch, "user_score") ? (patch.user_score ?? null) : undefined
}

/**
 * Espelha o estado pessoal do DONO — para os caminhos de CURADORIA que escrevem essas colunas
 * em `works` (criação/edição de obra, import de CSV, import de lista externa, aplicar ♥ por
 * IA, recomputar a nota a partir dos pesos). Sem sessão: vai na service role.
 *
 * ⚠️ Por que não `writeReadingState` (cliente de sessão), que é o certo em todo o resto?
 * Porque esses caminhos rodam em BACKGROUND — `after()`, cascatas, o import que processa em
 * lote. Sem sessão, `auth.uid()` é NULL, a política da mig 142 nega o `insert`, e o espelho
 * simplesmente não é escrito. A escrita falharia silenciosa, e o espelho do dono voltaria a
 * apodrecer — que é exatamente o problema que esta função existe pra fechar.
 *
 * ⚠️ A service role IGNORA a RLS. Logo, o `userId` tem que vir EXPLÍCITO e ser o do dono
 * (`getOwnerUserId()`), nunca "o usuário corrente" — sem sessão, `getCurrentUserId()` cairia
 * no singleton por acidente e não por decisão. É a diferença entre estar certo e ter sorte.
 */
export async function mirrorOwnerState(
  ownerId: string,
  workIds: string[],
  patch: PersonalStatePatch,
  editionContext: ReadEditionContext = { kind: "default" },
  /** Ver `writeReadingState`. */
  opts: { skipTasteRestore?: boolean } = {},
): Promise<WriteResult> {
  const ids = Array.from(new Set(workIds.filter(Boolean)))
  if (ids.length === 0) return { error: null }

  const supabase = createAdminClient()
  return writeByTasteLabel(supabase, ownerId, ids, patch, opts, (groupIds, groupPatch) =>
    writeOwnerRows(supabase, ownerId, groupIds, groupPatch, editionContext),
  )
}

/** A gravação de `mirrorOwnerState`, já com o patch que vale para estas obras. */
async function writeOwnerRows(
  supabase: ReturnType<typeof createAdminClient>,
  ownerId: string,
  ids: string[],
  patch: PersonalStatePatch,
  editionContext: ReadEditionContext,
): Promise<WriteResult> {
  if (Object.keys(patch).length === 0 && editionContext.kind !== "explicit") return { error: null }

  // A versão da avaliação (obra mixed, mig 216) — mesma regra do `writeReadingState`.
  const plano = await planReadEditionsForWrite(
    { userId: ownerId, workIds: ids, patch, context: editionContext },
    { stateClient: supabase, catalogClient: supabase },
  )
  if (plano.error) return { error: plano.error }
  if (Object.keys(patch).length === 0 && plano.plans.size === 0) return { error: null }

  const now = new Date().toISOString()

  // Mesmo ponto único de `writeReadingState`, pelo caminho SEM sessão (service role, `ownerId`
  // explícito): a previsão é lida antes de a nota ser gravada, o ledger depois.
  const { result } = await writeWithLabelTransitions({
    userId: ownerId,
    workIds: ids,
    nextScore: nextLabel(patch),
    source: "mirrorOwnerState",
    deps: createLabelTransitionDeps({ userId: ownerId, stateClient: supabase, ledgerClient: supabase }),
    write: async () => {
      // Em blocos: o upsert de 800+ linhas de uma vez estoura o payload do PostgREST. E, dentro do
      // bloco, um upsert por plano de versão (`groupRowsByPlan`).
      for (let i = 0; i < ids.length; i += 500) {
        const bloco = ids.slice(i, i + 500).map((workId) => ({
          user_id: ownerId,
          work_id: workId,
          ...patch,
          updated_at: now,
        }))
        for (const rows of groupRowsByPlan(bloco, plano.plans)) {
          const { error } = await supabase
            .from("user_work_state")
            .upsert(rows, { onConflict: "user_id,work_id" })
          if (error) return { error: `Falha espelhando o estado do dono: ${error.message}` }
        }
      }
      return { error: null }
    },
  })
  return result.error ? result : { error: null, readEditionsWritten: plano.plans.size }
}

/**
 * Quem escreve o quê, em UMA decisão.
 *
 * 🔴 A armadilha que esta função existe pra fechar: `works` é a linha compartilhada, e as
 * colunas pessoais que moram nela são as do DONO. Um dual-write incondicional faria a Leitora
 * favoritar uma obra e sobrescrever o `is_favorite` DELE; marcar o capítulo 12 e o
 * `chapters_read` dele virar 12; dar 9 numa obra e a NOTA DELE virar 9 — e a nota do dono é o
 * rótulo que treina o Ridge, ou seja, o modelo dele passaria a aprender o gosto dela. Sem
 * erro, sem log. Por isso `works` só é tocada quando quem escreve É o dono.
 */
export async function canWriteSharedWorkRow(userId: string): Promise<boolean> {
  return userId === (await getOwnerUserId())
}

export type ReadingStateWriterGate =
  | { ok: true; userId: string; isOwner: boolean }
  | { ok: false; error: string }

/**
 * Gate dos writers de estado pessoal (acompanhamento E gosto).
 *
 * ⚠️ IDENTIDADE antes de PERMISSÃO, e nesta ordem. `ensurePermission("own_state")` sozinho
 * NÃO basta: o papel de um anônimo é `leitor` (fail-closed) e `own_state` é liberado pro
 * leitor — ou seja, o gate de papel PASSA. O que falta ao anônimo não é permissão, é um
 * `user_id` próprio: sem sessão, `getCurrentUserId()` cai no singleton e ele escreveria
 * como o DONO. Só `ensureSignedIn()` fecha isso.
 *
 * Mora AQUI (e não em `server/actions/works.ts`, de onde veio) porque o estado pessoal tem
 * dois writers enxutos em arquivos diferentes — status de leitura em `works.ts` e Interesse ♥
 * em `synopsis-quality.ts`. Duplicar um gate é como ele fica diferente dos dois lados.
 * Não pode ir num arquivo `"use server"`: lá todo export vira endpoint HTTP público, e este
 * devolve o `user_id` de quem chamou.
 */
export async function ensureReadingStateWriter(): Promise<ReadingStateWriterGate> {
  const session = await ensureSignedIn()
  if (!session.ok) return { ok: false, error: session.error }

  const gate = await ensurePermission("own_state")
  if (!gate.ok) return { ok: false, error: gate.error }

  return {
    ok: true,
    userId: session.userId,
    isOwner: await canWriteSharedWorkRow(session.userId),
  }
}
