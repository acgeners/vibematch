import "server-only"

// Implementação do resolvedor da Comix. NÃO é `"use server"` de propósito: num
// arquivo com essa diretiva, TODA função exportada vira um endpoint HTTP público
// (o Next gera um id de action e qualquer um pode fazer POST nela) — e as funções
// de resolução aqui rodam em background/cascata, onde `ensureAdmin()` não serve de
// gate (sem request, `cookies()` lança → ele retornaria false e mataria as cascatas
// do próprio dono). Tirando-as do `"use server"`, elas deixam de existir como
// endpoint. A fachada `server/actions/comix-resolver.ts` reexporta como action só
// o que a UI de fato chama — e essas, sim, levam gate.

import { spawn } from "node:child_process"
import { promises as fs, openSync, closeSync } from "node:fs"
import path from "node:path"
import { revalidatePath } from "next/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchComixById, collectComixReviews, ComixUnavailableError } from "@/lib/external/comix"
import { extractComixHid } from "@/lib/external/comix-hid"
import { isBlockedCoverUrl, recordCoverUrlResult } from "@/lib/external/blocked-covers"
import { cleanSynopsisText, isSameSynopsis } from "@/lib/synopsis-text"
import { flareSolverrHealth } from "@/lib/external/flaresolverr"
import { getComixStatus, recordComixFailure } from "@/lib/external/comix-gate"
import { ensureComixHid } from "@/server/actions/comix-hid"
import { isComixRenderConfigured } from "@/lib/external/comix-render-client"
import { ensureAdmin } from "@/server/queries/current-user"
import { markSourceAbsent, unmarkSourceAbsent } from "@/server/external-ids/absence"

const CACHE_DIR = path.join(process.cwd(), ".cache")
const LOG_PATH = path.join(CACHE_DIR, "resolve-comix.log")
const STATUS_PATH = path.join(CACHE_DIR, "resolve-comix.status.json")
// Log das resoluções por-obra disparadas na criação (append; não colide com o
// log/status do batch, que alimentam o painel "Resolver").
const ONCREATE_LOG_PATH = path.join(CACHE_DIR, "resolve-comix-oncreate.log")
// Acima disso (e sem pid vivo) um "running" é considerado órfão — ex.: o
// servidor Next reiniciou no meio do batch e perdeu o listener de exit.
const STALE_MS = 20 * 60_000

interface ResolverStatus {
  state: "idle" | "running" | "done" | "failed"
  startedAt?: string
  finishedAt?: string
  pid?: number
  exitCode?: number
  summary?: string
}

async function readStatus(): Promise<ResolverStatus> {
  try {
    return JSON.parse(await fs.readFile(STATUS_PATH, "utf8")) as ResolverStatus
  } catch {
    return { state: "idle" }
  }
}

async function writeStatus(s: ResolverStatus): Promise<void> {
  await fs.mkdir(CACHE_DIR, { recursive: true })
  await fs.writeFile(STATUS_PATH, JSON.stringify(s, null, 2), "utf8")
}

function pidAlive(pid?: number): boolean {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function isStaleRunning(s: ResolverStatus): boolean {
  if (s.state !== "running") return false
  const started = s.startedAt ? Date.parse(s.startedAt) : 0
  return Date.now() - started > STALE_MS || !pidAlive(s.pid)
}

export async function getComixResolverStatus(): Promise<ResolverStatus & { logTail?: string }> {
  const raw = await readStatus()
  const status: ResolverStatus = isStaleRunning(raw)
    ? { ...raw, state: "failed", summary: raw.summary || "interrompido (servidor reiniciou?)" }
    : raw

  let logTail: string | undefined
  try {
    const log = await fs.readFile(LOG_PATH, "utf8")
    logTail = log.split("\n").filter(Boolean).slice(-12).join("\n")
  } catch {
    /* sem log ainda */
  }
  return { ...status, logTail }
}

/**
 * Dispara `npm run resolve-comix-hids` em background (não-await — o batch leva
 * ~10 min). O progresso vai pro log em `.cache/`; o status é lido por
 * getComixResolverStatus (polling no client). Recusa se já houver um run vivo.
 *
 * PRÉ-REQUISITO: Chrome/Chromium na máquina do servidor (CHROME_PATH). Em dev
 * (Mac) usa o Chrome do sistema; em prod precisa instalar o Chromium.
 */
export async function startComixResolver(): Promise<{ ok: boolean; error?: string }> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }
  const current = await readStatus()
  if (current.state === "running" && !isStaleRunning(current)) {
    return { ok: false, error: "O resolver já está em execução." }
  }

  await fs.mkdir(CACHE_DIR, { recursive: true })
  const logFd = openSync(LOG_PATH, "w") // trunca o log anterior
  const startedAt = new Date().toISOString()

  try {
    const child = spawn("npm", ["run", "resolve-comix-hids"], {
      cwd: process.cwd(),
      env: { ...process.env, COMIX_HEADLESS: "1" },
      stdio: ["ignore", logFd, logFd],
      detached: false,
    })

    await writeStatus({ state: "running", startedAt, pid: child.pid })

    child.on("exit", (code) => {
      void (async () => {
        let summary = ""
        try {
          const log = await fs.readFile(LOG_PATH, "utf8")
          summary = log.match(/Fim\.\s*(matched=\d+\s+noMatch=\d+\s+error=\d+)/)?.[1] ?? ""
        } catch {
          /* ignore */
        }
        await writeStatus({
          state: code === 0 ? "done" : "failed",
          startedAt,
          finishedAt: new Date().toISOString(),
          exitCode: code ?? undefined,
          summary,
        }).catch(() => {})
      })()
    })

    child.on("error", (err) => {
      void writeStatus({
        state: "failed",
        startedAt,
        finishedAt: new Date().toISOString(),
        summary: err.message,
      }).catch(() => {})
    })

    return { ok: true }
  } finally {
    closeSync(logFd) // o filho herdou a própria cópia do fd
  }
}

/**
 * Resolve o hid da Comix de UMA obra (recém-criada) em background, escopando o
 * batch script com `--work <id>`. Spawn detached, não-await: a busca exige um
 * browser real (Puppeteer) pra gerar o token `_=` da Comix, então roda fora do
 * caminho da requisição. A obra que já tiver hid é pulada pelo próprio script.
 *
 * PRÉ-REQUISITO: Chrome/Chromium na máquina (CHROME_PATH) — ok em dev. O pé
 * prod-safe (GitHub Action com Chrome) entra no deploy (II.A fase 5); por isso
 * NÃO há fallback aqui, só o caminho dev. Best-effort: falha de spawn só loga.
 */
/**
 * Status observado do Comix (ComixGate, in-memory) — exposto como action pra o
 * cliente (ex.: toast por lote na avaliação). Leitura passiva, sem rede.
 */
export async function getComixHealthStatus() {
  return getComixStatus()
}

/**
 * Status leve da resolução do Comix de uma obra (pro watcher da página atualizar
 * sozinha quando o resolver de background termina). `resolved` = a obra já tem um
 * hid do Comix aceito.
 */
export async function getComixResolutionStatus(workId: string): Promise<{ resolved: boolean }> {
  if (!workId) return { resolved: false }
  const supabase = createAdminClient()
  const { data } = await supabase
    .from("work_external_ids")
    .select("external_id")
    .eq("work_id", workId)
    .eq("source", "comix")
    .eq("is_rejected", false)
    .maybeSingle()
  return { resolved: Boolean(data?.external_id) }
}

/**
 * Roda o script resolver e RESOLVE quando o filho fecha (em vez de fire-and-forget).
 * Awaitar mantém o `after()` vivo até o fim (~60s, Chrome+Cloudflare) sem o filho
 * ser morto pelo ciclo do request — e ainda permite enriquecer/recalcular depois.
 * Retorna o exit code (-1 = falha de spawn).
 */
async function runResolverScript(extraArgs: string[]): Promise<number> {
  await fs.mkdir(CACHE_DIR, { recursive: true })
  const logFd = openSync(ONCREATE_LOG_PATH, "a") // append — acumula entre criações
  try {
    return await new Promise<number>((resolve) => {
      // --variants 12: vale gastar mais buscas pra tentar as alt-titles em inglês —
      // webtoons coreanos têm o título do Comix (ex.: "The Sorcerers") só lá no meio
      // das alternativas, fora do default 2. early-break em ≥0.95 corta cedo.
      const child = spawn(
        "npm",
        ["run", "resolve-comix-hids", "--", ...extraArgs, "--variants", "12"],
        {
          cwd: process.cwd(),
          env: { ...process.env, COMIX_HEADLESS: "1" },
          stdio: ["ignore", logFd, logFd],
        },
      )
      child.on("error", (err) => {
        console.error("[runResolverScript] spawn error:", err.message)
        resolve(-1)
      })
      child.on("close", (code) => resolve(code ?? 0))
    })
  } finally {
    closeSync(logFd)
  }
}

/**
 * Após o hid estar resolvido, busca o detalhe do Comix (via FlareSolverr — vale em
 * prod, é só o detalhe-por-hid) e grava:
 *  - **rating/votos** em `platform_ratings` (a média bayesiana `platform_avg` é
 *    recalculada do `platform_ratings` em todo recalc e NÃO filtra por fonte, então o
 *    Comix passa a pesar na nota);
 *  - **sinopse** em `work_synopses` (fonte `comix`) e **capa** em `work_covers` (fonte
 *    `comix`) — espelhando o que a colagem manual traz, mas de forma NÃO-DESTRUTIVA:
 *    só adiciona se ainda não houver linha da fonte `comix`, sempre como secundária
 *    (`is_primary=false`) no fim da lista; nunca sobrescreve o que o usuário escolheu.
 *    A capa só entra se o host do Comix não estiver bloqueado no momento (mesma regra
 *    do `validateComixHid`).
 * Retorna `true` quando o **rating** mudou (→ o caller recalcula a nota). Sinopse/capa
 * são efeitos colaterais de display e não exigem recalc. No-op se não há hid/detalhe.
 */
async function enrichComixDataForWork(workId: string): Promise<boolean> {
  const supabase = createAdminClient()
  const { data } = await supabase
    .from("work_external_ids")
    .select("external_id")
    .eq("work_id", workId)
    .eq("source", "comix")
    .eq("is_rejected", false)
    .maybeSingle()
  const hid = data?.external_id
  if (!hid) return false
  const detail = await fetchComixById(hid)
  if (!detail) return false

  let ratingChanged = false

  // 1. Rating/votos → platform_ratings (alimenta a bayesiana).
  const rating = detail.rating
  if (rating != null && rating >= 0 && rating <= 10) {
    const { error } = await supabase.from("platform_ratings").upsert(
      { work_id: workId, platform: "comix", rating, vote_count: detail.votes ?? 0 },
      { onConflict: "work_id,platform" },
    )
    if (error) console.error("[enrichComixDataForWork] rating upsert falhou:", error.message)
    else ratingChanged = true
  }

  // 2. Sinopse do Comix → work_synopses (não-destrutivo: só se ainda não houver fonte comix).
  //
  // LIMPA e checa duplicata pelo MESMO critério do resto do app (`@/lib/synopsis-text`).
  // Este caminho gravava o texto CRU e comparava só `source === "comix"`: como ele roda
  // em background, sem UI, era por aqui que entravam markdown, listas de links e
  // `**Original Novel:**` — 55% das linhas comix do catálogo — além de uma segunda
  // cópia da sinopse que o MangaUpdates já tinha trazido.
  const synopsis = cleanSynopsisText(detail.synopsis)
  if (synopsis) {
    const { data: synRows } = await supabase
      .from("work_synopses")
      .select("source, position, text")
      .eq("work_id", workId)
    const hasComix = (synRows ?? []).some((r) => r.source === "comix")
    const alreadyThere = (synRows ?? []).some((r) => isSameSynopsis(r.text, synopsis))
    if (!hasComix && !alreadyThere) {
      const nextPos = Math.max(-1, ...(synRows ?? []).map((r) => r.position ?? 0)) + 1
      const { error } = await supabase
        .from("work_synopses")
        .insert({ work_id: workId, source: "comix", text: synopsis, is_primary: false, position: nextPos })
      if (error) console.error("[enrichComixDataForWork] synopsis insert falhou:", error.message)
    }
  }

  // 3. Capa do Comix → work_covers (mesma regra; só se a capa não estiver bloqueada).
  const coverUrl = detail.coverUrl && !isBlockedCoverUrl(detail.coverUrl) ? detail.coverUrl : null
  if (coverUrl) {
    const { data: coverRows } = await supabase
      .from("work_covers")
      .select("source, position")
      .eq("work_id", workId)
    const hasComix = (coverRows ?? []).some((r) => r.source === "comix")
    // Capa arquivada na edição (migration 163) não volta por aqui. Este caminho é
    // o mais silencioso dos três que inserem capa: roda em background, sem UI.
    const { data: archivedRow } = await supabase
      .from("work_cover_archive")
      .select("url")
      .eq("work_id", workId)
      .eq("url", coverUrl)
      .maybeSingle()
    if (!hasComix && !archivedRow) {
      const nextPos = Math.max(-1, ...(coverRows ?? []).map((r) => r.position ?? 0)) + 1
      const { error } = await supabase
        .from("work_covers")
        .insert({ work_id: workId, source: "comix", url: coverUrl, is_primary: false, position: nextPos })
      if (error) console.error("[enrichComixDataForWork] cover insert falhou:", error.message)
    }
  }

  return ratingChanged
}

/** Parse pra inteiro positivo (ids numéricos: anilist/mal). `undefined` se inválido. */
function toPositiveInt(value: string | undefined | null): number | undefined {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/** Grava rating/sinopse/capa do Comix e MARCA a pendência se o rating mudou. Reusado
 *  pelo caminho sidecar e pelo Puppeteer (idempotente, não-destrutivo).
 *
 *  🔴 Marca; não recalcula. Isto chamava `recalculateScoresNow()` (force=true), que lê o
 *  catálogo inteiro e retreina o Ridge — e é chamado POR OBRA, pelo `after()` de
 *  `createWork`. Mesma correção do passo `recalculate_scores` da cascata: quem roda o
 *  recálculo depois são os donos que já existem (`finalizePendingBatch`,
 *  `maybeTriggerStaleRecalc`, botão "Recalcular notas").
 *
 *  ⚠️ `platform_ratings` e não `["*"]`: é o que o enrich de fato move no que o recalc lê
 *  (sinopse e capa não são entradas do cálculo). Declarar deixa o gate de materialidade
 *  decidir em vez de marcar por "não sei". */
async function enrichAndRecalcComix(workId: string): Promise<void> {
  const wrote = await enrichComixDataForWork(workId)
  if (wrote) {
    const { markRecalcPending } = await import("@/server/recalc/queue")
    await markRecalcPending("comixEnrich", { changed: ["platform_ratings"] })
  }
}

/**
 * Tenta resolver+persistir o hid da Comix via sidecar (rápido, sem spawnar Chrome).
 * Lê título + cross-IDs aceitos da obra e delega a `ensureComixHid` (gate ≥1 cross-ID
 * + persistência). Só quando `COMIX_RENDER_URL` está setado; senão `false` → o caller
 * cai no batch Puppeteer. Reusa o cache do resolve feito na avaliação de criação
 * (mesmos cross-IDs → cache hit). Fail-soft: qualquer erro → `false`.
 */
async function tryResolveComixViaSidecar(workId: string): Promise<boolean> {
  if (!isComixRenderConfigured()) return false
  try {
    const supabase = createAdminClient()
    const { data: work } = await supabase.from("works").select("title").eq("id", workId).single()
    if (!work?.title) return false
    const { data: extRows } = await supabase
      .from("work_external_ids")
      .select("source, external_id, is_rejected")
      .eq("work_id", workId)
    const accepted = Object.fromEntries(
      (extRows ?? [])
        .filter((r) => r.is_rejected !== true && r.external_id)
        .map((r) => [r.source as string, String(r.external_id)]),
    ) as Partial<Record<string, string>>
    const comixRejected = (extRows ?? []).some((r) => r.source === "comix" && r.is_rejected === true)
    const hid = await ensureComixHid({
      supabase,
      workId,
      title: work.title,
      alreadyKnownHid: accepted.comix ?? null,
      comixRejected,
      crossIds: {
        anilistId: toPositiveInt(accepted.anilist),
        malId: toPositiveInt(accepted.myanimelist),
        mangaUpdatesId: accepted.mangaupdates,
      },
    })
    return Boolean(hid)
  } catch (err) {
    console.error("[tryResolveComixViaSidecar] falha:", err instanceof Error ? err.message : err)
    return false
  }
}

// Orçamento da descoberta barata do hid (ver `quickResolveComixHidForWork`). O
// sidecar tem timeout PRÓPRIO de 25s × 2 tentativas (~50s): sem um teto aqui, as
// reviews ficariam reféns de um sidecar pendurado. 15s cobre com folga o caso
// típico (render de alguns segundos) e desiste antes de virar problema.
const QUICK_RESOLVE_BUDGET_MS = 15_000

/**
 * Descoberta BARATA do hid da Comix, pensada pra rodar ANTES da aquisição de
 * reviews. `acquireAndPersistWorkReviews` lê `work_external_ids` UMA vez, no
 * início — um hid que chega depois deixa a Comix fora do pool e, por tabela, fora
 * do resumo, do digest e das tags. Como a resolução mora numa `after()` paralela
 * (as callbacks de `after()` NÃO são uma fila — p-queue sem opções = concurrency
 * Infinity), "depois" era o caso de 100% das criações.
 *
 * O que esta função deliberadamente NÃO faz, e é por isso que ela cabe no caminho
 * crítico: nada de spawn de Chrome (~60s), nada de `ensureComixReady` (backoff de
 * até ~3min quando a Comix está fora) e nada do enrich de rating/sinopse/capa.
 * Só a via sidecar, limitada por `budgetMs`.
 *
 * Sem sidecar (prod hoje, sem `COMIX_RENDER_URL`), sem cross-ID, ou estourado o
 * orçamento ⇒ `false` na hora e o pipeline segue EXATAMENTE como antes — a
 * resolução completa continua acontecendo na task paralela. Nunca lança.
 */
export async function quickResolveComixHidForWork(
  workId: string,
  opts: { budgetMs?: number } = {},
): Promise<boolean> {
  if (!workId) return false
  // Já tem hid (vínculo manual, ou a avaliação de criação já resolveu): nada a fazer.
  if ((await getComixResolutionStatus(workId)).resolved) return true
  // Sem sidecar a descoberta cairia no batch Puppeteer — que é justamente o que
  // não pode entrar aqui. No-op imediato.
  if (!isComixRenderConfigured()) return false

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // A promise perdedora segue viva de propósito: se o hid chegar depois do
    // orçamento, ele ainda é persistido e vale pra próxima aquisição de reviews.
    // `tryResolveComixViaSidecar` nunca rejeita, então não há unhandled rejection.
    return await Promise.race([
      tryResolveComixViaSidecar(workId),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), opts.budgetMs ?? QUICK_RESOLVE_BUDGET_MS)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function resolveComixHidForWork(workId: string): Promise<void> {
  if (!workId) return
  // Já tem hid do Comix (ex.: vínculo manual)? Pula a descoberta (Puppeteer/Chrome)
  // e vai direto pro enrich resiliente (reaquece o FlareSolverr + retry).
  if ((await getComixResolutionStatus(workId)).resolved) {
    await resolveComixDataResilient(workId)
    return
  }
  // Sidecar-first: com COMIX_RENDER_URL setado, resolve+persiste o hid via sidecar
  // (rápido, sem Chrome; reusa o cache do resolve da avaliação de criação). Só cai
  // no batch Puppeteer abaixo se o sidecar não está configurado ou não casou (ex.:
  // obra sem cross-ID — o batch ainda tenta por título/alt-titles). Prod sem sidecar
  // preserva 100% o comportamento atual.
  if (await tryResolveComixViaSidecar(workId)) {
    await ensureComixReady()
    await enrichAndRecalcComix(workId)
    return
  }
  console.log(`[resolveComixHidForWork] disparado para work ${workId}`)
  try {
    const code = await runResolverScript(["--work", workId])
    // Código 3 = o script rodou CEGO (a busca da Comix não montou). Isso é uma falha
    // da fonte, não "a obra não está lá" — e sem reportar aqui ela ficaria invisível:
    // o gate só é alimentado pelo caminho de reviews/detalhe, então uma descoberta
    // permanentemente cega não movia nenhum indicador.
    if (code === 3) recordComixFailure("search_blind")
    if (code !== 0) return
    // Espera a Comix responder (bounded: canário + backoff) antes do enrich, pra ele não
    // falhar à toa numa indisponibilidade transitória logo após achar o hid. Não há sessão
    // do FlareSolverr para aquecer desde 06/10/2026 — cada chamada abre o próprio Chrome.
    await ensureComixReady()
    // Achou o hid → grava rating/sinopse/capa do Comix; recalcula só se o rating mudou
    // (pra a bayesiana e a Nota Prevista refletirem a fonte). A sinopse/capa entram como
    // fonte secundária e aparecem no próximo refresh da página (watcher).
    await enrichAndRecalcComix(workId)
  } catch (err) {
    console.error("[resolveComixHidForWork] falha:", err instanceof Error ? err.message : err)
  }
}

/**
 * Resolução "mop-up" pós-lote: dispara UM run do resolver SEM `--work`, que mira
 * todas as obras ainda sem comix id (após um lote, são exatamente as recém-criadas
 * — o resto do catálogo já está resolvido). Um único processo evita o conflito de
 * `userDataDir` do Chrome que N spawns `--work` concorrentes causariam.
 */
export async function resolveComixHidsPending(workIds?: string[]): Promise<void> {
  console.log("[resolveComixHidsPending] disparado (mop-up pós-lote)")
  try {
    // 🔴 Sidecar PRIMEIRO, obra por obra — a mesma via do `createWork`. Até 2026-11-12 o lote
    // só chamava o script de Chrome, que (1) está cego desde 08/2026 e (2) nem existe dentro de
    // `.next/standalone`, onde a 3000 roda: falhava com MODULE_NOT_FOUND em todo lote, sem
    // ninguém ver. O script fica só para o que o sidecar não resolveu (em dev, onde ele existe).
    const pending: string[] = []
    for (const id of workIds ?? []) {
      const hasHid = (await getComixResolutionStatus(id)).resolved || (await tryResolveComixViaSidecar(id))
      if (!hasHid) pending.push(id)
    }
    if (workIds) {
      console.log(
        `[resolveComixHidsPending] ${workIds.length} obras: ${workIds.length - pending.length} com hid, ${pending.length} sem`,
      )
    }
    // A falha do script não impede o enrich abaixo: ele só age em obra que já tem hid.
    if (!workIds || pending.length > 0) await runResolverScript([])
    // Enriquece rating/sinopse/capa do Comix das obras do lote (as recém-criadas são as
    // que o mop-up acabou de resolver) e recalcula só as que ganharam rating.
    // 🔴 UMA marcação depois do laço, nunca uma por obra. Aqui estava o pior caso do
    // projeto: `recalculateScoresNow()` DENTRO do `for`, ou seja um lote de N obras
    // disparava até N recálculos do catálogo inteiro — e este caminho é justamente o
    // mop-up pós-LOTE, chamado pelo `after()` de `createWorksBatch`. A pendência é um
    // flag em `formula_config`: N marcações já virariam UMA pendência, mas marcar N
    // vezes seria N idas ao banco para o mesmo efeito.
    let algumGravou = false
    for (const id of workIds ?? []) {
      if (await enrichComixDataForWork(id)) algumGravou = true
    }
    if (algumGravou) {
      const { markRecalcPending } = await import("@/server/recalc/queue")
      await markRecalcPending("comixHidsPending", { changed: ["platform_ratings"] })
    }
  } catch (err) {
    console.error("[resolveComixHidsPending] falha:", err instanceof Error ? err.message : err)
  }
}

// Backoff (ms) entre tentativas de ver a Comix de pé. ~6 tentativas cobrem ~3 min — o
// suficiente pra uma falha transitória da fonte ou do bypass passar sozinha.
const COMIX_WARM_BACKOFF_MS = [3_000, 8_000, 20_000, 45_000, 90_000]

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Garante que a Comix esteja utilizável. Se não estiver, roda o warm (o MESMO
 * canário do botão "Testar agora", que reaquece o FlareSolverr + a sessão "comix")
 * e re-tenta com backoff até `getComixStatus()` voltar a "ok" ou esgotar as
 * tentativas. Bounded (não trava pra sempre) e barato quando já está "ok".
 */
export async function ensureComixReady(
  opts?: { maxAttempts?: number },
): Promise<{ ok: boolean; attempts: number }> {
  const max = Math.max(1, opts?.maxAttempts ?? 6)
  for (let attempt = 1; attempt <= max; attempt++) {
    if (getComixStatus().state === "ok") return { ok: true, attempts: attempt }
    await checkComixHealth().catch(() => {}) // canário move o gate (recordComixOk/Failure)
    if (getComixStatus().state === "ok") return { ok: true, attempts: attempt }
    if (attempt < max) {
      await sleep(COMIX_WARM_BACKOFF_MS[Math.min(attempt - 1, COMIX_WARM_BACKOFF_MS.length - 1)])
    }
  }
  return { ok: getComixStatus().state === "ok", attempts: max }
}

/**
 * Enriquece os dados da Comix de uma obra que JÁ tem hid (capa/sinopse/rating),
 * reaquecendo a Comix antes se preciso e re-tentando (bounded). É o núcleo do
 * "salva já + background": a obra é salva na hora com o hid; isto roda em
 * `after()` e preenche os dados quando o FlareSolverr volta — sem retry manual.
 */
export async function resolveComixDataResilient(workId: string): Promise<void> {
  if (!workId) return
  try {
    const ready = await ensureComixReady()
    if (!ready.ok) {
      console.warn(
        `[resolveComixDataResilient] Comix indisponível após ${ready.attempts} tentativas — work ${workId} fica pendente`,
      )
      return
    }
    const wrote = await enrichComixDataForWork(workId)
    if (wrote) {
      // 🔴 Este roda na FASE 0 GRATUITA da cascata (`generate-all.ts` → antes do
      // checkpoint de custo). Forçar o recálculo aqui cobrava do catálogo inteiro
      // ANTES de o curador autorizar qualquer gasto.
      const { markRecalcPending } = await import("@/server/recalc/queue")
      await markRecalcPending("comixResilient", { changed: ["platform_ratings"] })
    }
  } catch (err) {
    console.error("[resolveComixDataResilient] falha:", err instanceof Error ? err.message : err)
  }
}

/**
 * Preenchimento manual do hid da Comix pra uma obra. Aceita hid cru ou URL,
 * VALIDA via fetchComixById (SSR token-free — não precisa de browser) e só
 * então persiste em work_external_ids. Retorna o título resolvido pra confirmar.
 */
interface ComixManualResult {
  ok: boolean
  hid?: string
  title?: string
  coverUrl?: string | null
  year?: number | null
  chapters?: number | null
  synopsis?: string | null
  error?: string
  /** hid aceito "otimista" (formato válido) porque a Comix está fora agora — os
   *  dados (título/capa/sinopse) ainda não foram resolvidos; virão no background. */
  pending?: boolean
}

/**
 * Valida um hid/URL da Comix via SSR token-free (sem gravar nada) e devolve o
 * detalhe resolvido. Usado tanto pela criação de obra (onde ainda não há workId)
 * quanto como base do setComixHidManually.
 */
export async function validateComixHid(hidOrUrl: string): Promise<ComixManualResult> {
  const hid = extractComixHid(hidOrUrl)
  if (!hid) return { ok: false, error: "Não consegui extrair um hid válido (cole o hid ou a URL da obra na Comix)." }

  const detail = await fetchComixById(hid)
  if (!detail || !detail.title) {
    // Não resolveu. É hid errado ou a Comix está fora?
    // O sinal é o da PRÓPRIA Comix (`comix-gate`), não o do FlareSolverr — que é
    // fallback legado. Enquanto `infraDown` também olhava o FS, com o FS parado
    // (a configuração normal hoje) ele era SEMPRE true: todo hid errado voltava
    // como "pending" e o usuário nunca via o erro. O ramo de erro estava morto.
    if (getComixStatus().state === "down") {
      return { ok: true, hid, pending: true }
    }
    return { ok: false, error: `O hid "${hid}" não resolve na Comix. Confira o hid/URL.` }
  }

  // Cover da comix (static.comix.to) é bloqueada por Cloudflare — devolve null
  // pra UI não tentar carregar uma imagem quebrada.
  const coverUrl = detail.coverUrl && !isBlockedCoverUrl(detail.coverUrl) ? detail.coverUrl : null
  return {
    ok: true,
    hid,
    title: detail.title,
    coverUrl,
    year: detail.year ?? null,
    chapters: detail.chapters ?? null,
    synopsis: detail.synopsis ?? null,
  }
}

// Hid canário pra o diagnóstico: obra antiga/estável e popular na Comix, que existe e tem
// comentários. Não depende de nenhuma obra do catálogo do usuário.
// 🔴 Era "003kd" ("Jinx") até 09/12/2026, quando a obra saiu da Comix (404 do próprio site,
// "No query results", nos três domínios). Hoje: "Kuroko's Basketball" — concluída, cadastro antigo
// (hid de 4 letras), 9 comentários medidos em 09/12. Se o canário der 404, troque-o aqui.
const COMIX_CANARY_HID = "21mk"

// Tipos NÃO exportados: arquivo "use server" só pode exportar funções async. O client
// deriva o shape via `Awaited<ReturnType<typeof checkComixHealth>>` (mesmo padrão de
// getComixResolverStatus em resolve-comix-panel).
interface ComixHealthCheck {
  ok: boolean
  /** Qual superfície (estável; o `label` é texto de tela). A dica de cada falha sai daqui. */
  key: "flaresolverr" | "detail" | "reviews" | "image"
  /** Nome curto da superfície testada (ex.: "FlareSolverr", "Detalhe (SSR)"). */
  label: string
  /** Detalhe legível do resultado (versão, título resolvido, status HTTP…). */
  detail: string
  /** Latência da chamada em ms (omitido p/ checks que não fazem rede pesada). */
  ms?: number
}

interface ComixHealthResult {
  checks: ComixHealthCheck[]
  checkedAt: string
}

/**
 * Diagnóstico da Comix SEM precisar testar numa obra: roda um canário (hid fixo) por
 * todas as superfícies que a app usa — detalhe (SSR), reviews (cadeia de threads) e
 * imagem (a capa do canário).
 *
 * O FlareSolverr entra só como linha INFORMATIVA: a Comix responde em texto puro
 * (o detector de Cloudflare dava falso positivo em `challenge-platform`, que é script
 * passivo), então ela NÃO depende dele. Cuidado com a generalização: isso vale pra Comix,
 * não pro resto — Mangago e AnimePlanet devolvem 403 `cf-mitigated` num fetch direto e
 * dependem do bypass. Quem responde por elas é `checkProtectedSourcesHealth`
 * (server/actions/source-health.ts), onde o FlareSolverr REPROVA. Antes, um FS fora
 * curto-circuitava o diagnóstico inteiro e reprovava detalhe/reviews sem testá-los —
 * o que dava "Comix fora" com a Comix funcionando, e travava `ensureComixReady`
 * (que usa este probe pra mover o gate) e, por tabela, a cascata do "Gerar tudo".
 */
export async function checkComixHealth(): Promise<ComixHealthResult> {
  const checks: ComixHealthCheck[] = []
  const checkedAt = new Date().toISOString()

  // 1. FlareSolverr — informativo. `ok: true` sempre: nesta tela a pergunta é "a Comix
  //    está de pé?", e a resposta não depende dele. Um FS fora não reprova o canário.
  const fs = await flareSolverrHealth()
  checks.push({
    ok: true,
    key: "flaresolverr",
    label: "FlareSolverr",
    detail: fs.ok
      ? `ativo · v${fs.version ?? "?"} · sessões: ${fs.sessions?.length ? fs.sessions.join(", ") : "nenhuma"}`
      : `fora — a Comix não depende dele, mas Mangago/AnimePlanet sim (${fs.error ?? "indisponível"})`,
  })

  // 2. Detalhe (SSR) — porta de entrada de tudo (reviews também começam por aqui).
  const t1 = Date.now()
  const detail = await fetchComixById(COMIX_CANARY_HID)
  checks.push({
    ok: !!detail?.title,
    key: "detail",
    label: "Detalhe (SSR)",
    detail: detail?.title
      ? `"${detail.title}"${detail.year ? ` (${detail.year})` : ""}`
      : `canário ${COMIX_CANARY_HID} não resolveu`,
    ms: Date.now() - t1,
  })

  // 3. Reviews (cadeia de threads) — endpoints /threads/* (CF-gated desde 2026-06-12).
  // Desde 2026-10-07 a falha REJEITA (antes virava "0", indistinguível de "sem comentários").
  const t2 = Date.now()
  try {
    const { reviews, empty } = await collectComixReviews(COMIX_CANARY_HID)
    checks.push({
      // O canário foi escolhido por TER comentários: qualquer zero aqui merece olhar, mesmo o legítimo.
      ok: reviews.length > 0,
      key: "reviews",
      label: "Reviews (threads)",
      detail:
        reviews.length > 0
          ? `${reviews.length} comentários do canário`
          : empty === "not_found"
            ? `0 — o canário ${COMIX_CANARY_HID} não existe mais na Comix (404): troque o canário`
            : empty === "no_comments"
              ? "0 — a Comix respondeu, mas o canário não tem comentário utilizável"
              : "0 — o lookup respondeu SEM thread: caso ainda não classificado (ver [comix] lookup_without_thread no log)",
      ms: Date.now() - t2,
    })
  } catch (err) {
    checks.push({
      ok: false,
      key: "reviews",
      label: "Reviews (threads)",
      detail:
        err instanceof ComixUnavailableError
          ? `falhou — ${err.reason}`
          : `falhou — ${err instanceof Error ? err.message : String(err)}`,
      ms: Date.now() - t2,
    })
  }

  // 4. Imagem — fora do FlareSolverr. Testa o cover do detalhe direto (desde ~11/2026 em
  // `<domínio do site>/images/…`; as capas antigas seguem em `static.comix.to`). 403 = CF bloqueou.
  const coverUrl = detail?.coverUrl ?? null
  if (!coverUrl) {
    checks.push({ ok: false, key: "image", label: "Imagem (CDN)", detail: "sem cover no detalhe pra testar" })
  } else {
    const t3 = Date.now()
    let ok = false
    let info = ""
    try {
      const res = await fetch(coverUrl, { cache: "no-store", signal: AbortSignal.timeout(8000) })
      void res.body?.cancel() // não baixa a imagem; só os headers interessam
      const ct = res.headers.get("content-type") ?? ""
      ok = res.ok && ct.startsWith("image/")
      info = ok ? `200 ${ct}` : `${res.status} (bloqueado — usa fallback cross-source)`
    } catch (err) {
      info = err instanceof Error ? err.message : String(err)
    }
    // Alimenta o bloqueio dinâmico de covers: o canário é o re-probe manual que
    // libera/re-bloqueia o host (ex.: static.comix.to) a partir do 200 real.
    recordCoverUrlResult(coverUrl, ok)
    checks.push({ ok, key: "image", label: "Imagem (CDN)", detail: info, ms: Date.now() - t3 })
  }

  return { checks, checkedAt }
}

export async function setComixHidManually(input: {
  workId: string
  hidOrUrl: string
}): Promise<ComixManualResult> {
  const gate = await ensureAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }
  const validated = await validateComixHid(input.hidOrUrl)
  if (!validated.ok || !validated.hid) return validated

  const supabase = createAdminClient()
  const { error } = await supabase
    .from("work_external_ids")
    .upsert(
      { work_id: input.workId, source: "comix", external_id: validated.hid, is_rejected: false },
      { onConflict: "work_id,source" },
    )
  if (error) return { ok: false, error: error.message }

  revalidatePath("/curation/settings")
  revalidatePath("/catalog")
  return validated
}

/**
 * Marca que a obra NÃO EXISTE no Comix — grava o marcador da migration 038
 * (`external_id=NULL, is_rejected=true`, "sem match válido"). A obra sai da lista
 * de pendentes e do contador/badge de Cobertura (ver `loadComixCoverage`), mas
 * fica listável em "Ignoradas" pra restaurar. O upsert por (work_id, source)
 * sobrescreveria um hid ativo com NULL, então há uma guarda no servidor: a UI só
 * oferece a ação em linha pendente, mas uma lista de pendentes numa aba antiga pode
 * estar defasada — o hid pode ter sido vinculado depois, inclusive em background
 * (resolve resiliente). Nesse caso a ação falha em vez de apagar o vínculo.
 */
export async function markComixAbsent(workId: string): Promise<{ ok: boolean; error?: string }> {
  // 🔴 DELEGA: o dono da declaração de ausência é `markSourceAbsent`, compartilhado com a
  // aba "Fontes" (que faz o mesmo para as outras 8 fontes). A guarda que impede o upsert
  // de sobrescrever um hid ativo com NULL vive lá — duas cópias dela divergiriam, e a
  // que perdesse a guarda apagaria vínculo válido em silêncio.
  return markSourceAbsent(workId, "comix")
}

/**
 * Desfaz o "não existe no Comix": apaga o marcador → a obra volta a ser pendente.
 * O filtro `external_id IS NULL AND is_rejected=true` garante que só o marcador de
 * ausência some, nunca um hid válido (defesa contra chamar na obra errada).
 */
export async function unmarkComixAbsent(workId: string): Promise<{ ok: boolean; error?: string }> {
  return unmarkSourceAbsent(workId, "comix")
}
