import type { SourceLinkStatus } from "@/lib/external/link-status"
import type { PublicationStatus } from "@/types/domain"
import type { ExternalSearchResult } from "./types"
import { fetchHtmlWithCfFallback, isCloudflareChallenge, isCfBypassUnavailable } from "./flaresolverr"
import { recordComixOk, recordComixFailure } from "./comix-gate"
import type { ComixFailure } from "./comix-gate"
import { mangaUpdatesSlugToId } from "./mangaupdates-id"
import { COMIX_ORIGIN, comixWorkUrl, isComixDomainListPage } from "./comix-domain"

export { comixWorkUrl }

// O domínio tem dono (`comix-domain.ts`): o `comix.to` virou só a lista de domínios em 12/2026.
const COMIX_BASE = `${COMIX_ORIGIN}/api/v1`

// Teto de espera da NOSSA conexão com o FlareSolverr nas chamadas do comix. O
// default (5s) é curto pra um solve FRIO de Cloudflare: o comix passou a desafiar
// até a navegação SSR (/title/{hid}), e o solve medido leva ~11s. Aborto em 5s
// cortava antes do desafio terminar → null + circuit aberto, fazendo a atribuição
// manual de hid e o fetch de detalhe/reviews falharem mesmo com o hid certo.
// 25s dá folga sobre a variância do solve (maxTimeout interno do Chrome é 60s).
export const COMIX_CF_ABORT_MS = 25000

// SEM sessão nomeada no FlareSolverr (removida em 06/10/2026). Ela existia para amortizar o
// solve de Cloudflare entre as ~4 chamadas de uma review (desafio estrito desde ~2026-06-12).
// Medido em 06/10: NENHUMA página da Comix mostrou desafio — nem no FlareSolverr local nem no
// da Fly —, sem sessão a cadeia ficou ~0,6 s mais lenta (local) e a sessão prendia ~195 MB
// para sempre. Na máquina de 1 GB da Fly, sessão + uma página pesada deixava 24 MB livres e a
// página estourava. Cada chamada agora abre e fecha o próprio Chrome.
// ⚠️ GATILHO para voltar: se o diagnóstico da Comix voltar a mostrar desafio, sem sessão cada
// chamada paga o solve (~11 s local, ~24 s frio na Fly) e a cadeia de reviews estoura os 25 s
// — aí a sessão volta, e com ela os 2 GB.

// The Comix API only responds with full data when called as an XHR
// (same origin pattern). Without X-Requested-With the detail endpoint returns 404.
const HEADERS: Record<string, string> = {
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "X-Requested-With": "XMLHttpRequest",
  Referer: `${COMIX_ORIGIN}/`,
}

// Navegação de página (HTML SSR), não-XHR. A página /title/{hid} responde ao
// plain fetch com um <script> de hidratação que já contém o objeto completo da obra.
const HTML_HEADERS: Record<string, string> = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "User-Agent": HEADERS["User-Agent"],
  Referer: `${COMIX_ORIGIN}/`,
}

// Choke point ÚNICO de falhas do Comix: além de logar, reporta ao ComixGate
// (fonte única de saúde observada). Toda superfície de falha passa por aqui.
function logComixFailure(url: string, reason: ComixFailure, detail?: string) {
  console.error(`[comix] ${reason} url=${url}${detail ? ` detail=${detail}` : ""}`)
  recordComixFailure(reason)
}

/** Por que a Comix NÃO entregou o que a coleta de reviews pediu. */
export type ComixUnavailableReason =
  | "blocked" // desafio/bloqueio do Cloudflare que nenhuma camada atravessou
  | "bypass_unavailable" // a página exigia bypass e não havia nenhum de pé
  | "rate_limited" // HTTP 429
  | "server_error" // HTTP 5xx
  | "fetch_failed" // rede, ou status HTTP sem outra leitura
  | "invalid_response" // JSON inválido, payload sem o envelope, página 200 sem a obra
  | "domain_moved" // o domínio serve só a lista "Official Domains": trocar `COMIX_ORIGIN`

/**
 * A Comix não respondeu — e quem coleta reviews precisa saber disso. `fetchComixReviews` LANÇA
 * isto em vez de devolver `[]`: a coleta multi-fonte só distingue falha de "não tem" pela
 * REJEIÇÃO da promise, e um `[]` calado tirava a Comix de `failedSources` (sem 2ª passada) e
 * fazia o backfill e o canário afirmarem "0 reviews". Até 2026-10-07, rede, 429, 5xx, JSON
 * inválido, desafio sem bypass e página remodelada saíam todos como `[]`.
 */
export class ComixUnavailableError extends Error {
  constructor(
    readonly reason: ComixUnavailableReason,
    readonly url: string,
  ) {
    super(`comix ${reason}: ${url}`)
    this.name = "ComixUnavailableError"
  }
}

/** Desfecho de UMA página/endpoint da Comix: o valor validado, a ausência (404/410) ou a falha. */
type ComixFetchOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "not_found"; status: number }
  | { kind: "unavailable"; reason: ComixUnavailableReason }

/** O que falhou no fetch DIRETO — vira a causa reportada se o bypass também não entregar. */
interface ComixPlainFailure {
  reason: ComixUnavailableReason
  failure: ComixFailure
  detail: string
}

/** Loga UMA vez (no gate de saúde) e devolve o desfecho de falha. */
function comixUnavailable(url: string, f: ComixPlainFailure): { kind: "unavailable"; reason: ComixUnavailableReason } {
  logComixFailure(url, f.failure, f.detail)
  return { kind: "unavailable", reason: f.reason }
}

/**
 * O domínio respondeu com a lista "Official Domains" (`isComixDomainListPage`): `COMIX_ORIGIN`
 * está velho. NÃO é `not_found` — a lista vem com 404 em todo `/title/{hid}`, e tratá-la como
 * ausência marcaria como mortos todos os códigos da Comix — nem bloqueio que o bypass atravessa.
 */
function comixDomainMoved(url: string, status: number): { kind: "unavailable"; reason: ComixUnavailableReason } {
  return comixUnavailable(url, {
    reason: "domain_moved",
    failure: "domain_moved",
    detail: `status=${status} · o domínio serve só a lista "Official Domains"; troque COMIX_ORIGIN`,
  })
}

/** Status HTTP de uma resposta que NÃO é desafio do Cloudflare. 404/410 = a coisa pedida não existe. */
function classifyComixHttpStatus(status: number): "not_found" | ComixUnavailableReason {
  if (status === 404 || status === 410) return "not_found"
  if (status === 429) return "rate_limited"
  if (status >= 500) return "server_error"
  if (status === 403) return "blocked"
  return "fetch_failed"
}

/**
 * Decide o que fazer quando o fetch direto falhou e é preciso passar pelo bypass. Sem bypass, a
 * causa é a do fetch direto (um desafio vira `bypass_unavailable`); com bypass que não devolve
 * nada, também.
 */
async function comixViaBypass(
  url: string,
  headers: Record<string, string>,
  plain: ComixPlainFailure,
): Promise<{ kind: "html"; html: string } | { kind: "unavailable"; reason: ComixUnavailableReason }> {
  // Sem bypass (sidecar + FlareSolverr) não há como atravessar o CF; considera o
  // sidecar, não só o FlareSolverr (senão o circuito do FS vetava a camada primária).
  if (isCfBypassUnavailable()) {
    return plain.reason === "blocked"
      ? comixUnavailable(url, { reason: "bypass_unavailable", failure: "flaresolverr_unavailable", detail: `${plain.detail} · sem bypass` })
      : comixUnavailable(url, { ...plain, detail: `${plain.detail} · sem bypass` })
  }
  const fallback = await fetchHtmlWithCfFallback(url, headers, COMIX_CF_ABORT_MS)
  if (!fallback) return comixUnavailable(url, { ...plain, detail: `${plain.detail} · bypass sem resposta` })
  if (isCloudflareChallenge(fallback.html)) {
    return comixUnavailable(url, { reason: "blocked", failure: "cloudflare_challenge", detail: "o bypass devolveu o desafio" })
  }
  return { kind: "html", html: fallback.html }
}

// Circuit breaker de auth: desde ~2026-06 a API /api/v1/manga* do comix.to exige um
// token de assinatura `_=` gerado no client (anti-bot, chunk VM-ofuscado) e responde
// {"message":"Missing token."} sem ele. Isso afeta SÓ a busca (`/manga?keyword=`) e o
// detalhe-via-API (`/manga/{hid}`). O detalhe e as reviews foram migrados pro caminho
// TOKEN-FREE (SSR de /title/{hid} → objeto da obra + id interno; endpoints /threads/*
// não exigem token), então o circuito hoje cobre APENAS a busca: ao detectar
// "Missing token." abre o circuito e devolve [] na busca até o TTL reabrir (caso a API
// volte a ser pública), sem pagar solves de CF à toa.
const COMIX_AUTH_CIRCUIT_TTL_MS = 30 * 60_000
let comixAuthCircuitOpenUntil = 0
let comixAuthLogged = false

/** Resposta do origin indicando que a API exige token de auth (gateada). */
function isComixAuthError(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false
  const msg = (data as { message?: unknown }).message
  return typeof msg === "string" && /missing token/i.test(msg)
}

/**
 * Mesmo check, mas a partir do corpo bruto (string) de uma resposta não-ok.
 * O 403 atual do comix já entrega `{"message":"Missing token."}` em JSON no
 * fetch direto — detectar aqui evita pagar um solve de Cloudflare (~8-15s) só
 * pra receber o mesmo erro. Exige que o corpo realmente parseie como JSON com
 * `message` contendo "missing token" (não confia só no regex pra não dar falso
 * positivo com conteúdo legítimo).
 */
function bodyHasComixAuthError(body: string): boolean {
  if (!/missing token/i.test(body)) return false
  try {
    return isComixAuthError(JSON.parse(body))
  } catch {
    return false
  }
}

/** Abre o circuito de auth do Comix e loga uma única vez por processo. */
function tripComixAuthCircuit(url: string): void {
  comixAuthCircuitOpenUntil = Date.now() + COMIX_AUTH_CIRCUIT_TTL_MS
  if (comixAuthLogged) return
  logComixFailure(url, "api_auth_required", "API exige token (login) — pulando Comix até o TTL reabrir")
  comixAuthLogged = true
}

// comix.to fica atrás do Cloudflare Challenge — fetch direto retorna 403/HTML.
// Mesmo padrão de comick.ts: tenta fetch normal, e se falhar com challenge,
// faz fallback via FlareSolverr (headless Chrome) extraindo JSON do <pre>.
async function fetchComixJson(path: string): Promise<unknown | null> {
  const url = `${COMIX_BASE}${path}`

  // Circuito de auth aberto: a API exigiu token recentemente — pula tudo, inclusive
  // o solve de Cloudflare (que voltaria só "Missing token."). Comix fica indisponível
  // até o TTL reabrir.
  if (Date.now() < comixAuthCircuitOpenUntil) return null

  // comix.to é sempre CF-protegido. Só pula quando NÃO há nenhuma camada de bypass
  // (nem sidecar, nem FlareSolverr) — aí o fetch direto voltaria só o desafio.
  // ⚠️ Antes checava `isFlareSolverrEnabled() && isFlareSolverrCircuitOpen()`, o que
  // vetava a Comix inteira quando o circuito do FlareSolverr abria (container fora) —
  // mesmo com o sidecar (a camada PRIMÁRIA) saudável. Era o mesmo buraco já corrigido
  // em mangago/animeplanet: em dev o Docker fica desligado por padrão e o circuito
  // vive aberto, então a Comix sumia da busca sem erro. `isCfBypassUnavailable()`
  // considera o sidecar (ver flaresolverr.ts).
  if (isCfBypassUnavailable()) return null

  let directBodyLooksLikeChallenge = false
  try {
    const res = await fetch(url, { headers: HEADERS, cache: "no-store" })
    if (res.ok) {
      const contentType = res.headers.get("content-type") ?? ""
      if (contentType.includes("json")) {
        try {
          const data = await res.json()
          // API gateada (login) → abre o circuito e desiste do Comix.
          if (isComixAuthError(data)) {
            tripComixAuthCircuit(url)
            return null
          }
          recordComixOk()
          return data
        } catch (err) {
          logComixFailure(url, "json_parse_error", err instanceof Error ? err.message : String(err))
        }
      } else {
        const body = await res.text()
        if (isComixDomainListPage(body)) {
          comixDomainMoved(url, res.status)
          return null
        }
        directBodyLooksLikeChallenge = isCloudflareChallenge(body)
      }
    } else {
      const body = await res.text().catch(() => "")
      if (isComixDomainListPage(body)) {
        comixDomainMoved(url, res.status)
        return null
      }
      // API gateada (login): o 403 já traz "Missing token." em JSON no corpo
      // direto → abre o circuito aqui e desiste, SEM cair no fallback de
      // Cloudflare (que só devolveria o mesmo erro pagando o solve).
      if (bodyHasComixAuthError(body)) {
        tripComixAuthCircuit(url)
        return null
      }
      directBodyLooksLikeChallenge = isCloudflareChallenge(body)
      if (!directBodyLooksLikeChallenge) {
        logComixFailure(url, "http_error", `status=${res.status}`)
      }
    }
  } catch (err) {
    logComixFailure(url, "network_error", err instanceof Error ? err.message : String(err))
  }

  // Sem nenhuma camada de bypass, o fallback só voltaria o desafio — registra e sai.
  // (Antes checava só `!isFlareSolverrEnabled()`, ignorando o sidecar: com o sidecar
  // configurado e o FlareSolverr fora, pulava a única camada que passaria.)
  if (isCfBypassUnavailable()) {
    if (directBodyLooksLikeChallenge) logComixFailure(url, "flaresolverr_unavailable")
    return null
  }

  const fallback = await fetchHtmlWithCfFallback(url, HEADERS, COMIX_CF_ABORT_MS)
  if (!fallback) {
    logComixFailure(url, "cloudflare_challenge", "flaresolverr returned no response")
    return null
  }
  const preMatch = fallback.html.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i)
  const raw = (preMatch?.[1] ?? fallback.html).trim()
  try {
    const data = JSON.parse(raw)
    // API gateada (login): atravessou o CF mas o origin pediu token → abre o
    // circuito pra não pagar mais solves só pra receber "Missing token.".
    if (isComixAuthError(data)) {
      tripComixAuthCircuit(url)
      return null
    }
    recordComixOk()
    return data
  } catch (err) {
    logComixFailure(url, "json_parse_error", `after-flaresolverr: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * Busca o HTML SSR de uma página do comix (TOKEN-FREE). `/title/{hid}` responde ao
 * plain fetch com um <script> de hidratação contendo o objeto completo da obra (incl.
 * o `id` interno usado pelos threads). Cai pro FlareSolverr só se o Cloudflare desafiar.
 *
 * `isValid` é o sinal POSITIVO: só aceitamos o plain fetch quando o conteúdo esperado
 * está mesmo lá. Um 200 sem o payload (desafio silencioso, página remodelada) cai pro
 * fallback em vez de virar um `null` mudo — não confiamos só na ausência de marcador
 * de challenge pra dizer que a resposta presta. 🔴 O que o BYPASS devolve passa pela MESMA
 * validação: até 2026-10-07 ele era aceito cru (e marcava o gate como "ok"), e a página
 * remodelada que o fetch direto tinha recusado voltava pelo fallback como sucesso.
 *
 * 404/410 = a obra não existe mais na Comix (`not_found`, ausência — decisão de 2026-10-07),
 * não a Comix fora do ar: não conta como falha no gate.
 */
async function fetchComixHtmlOutcome(url: string, isValid: (html: string) => boolean): Promise<ComixFetchOutcome<string>> {
  let plain: ComixPlainFailure
  try {
    const res = await fetch(url, { headers: HTML_HEADERS, cache: "no-store" })
    const body = await res.text()
    if (isComixDomainListPage(body)) return comixDomainMoved(url, res.status)
    if (res.ok) {
      if (!isCloudflareChallenge(body) && isValid(body)) {
        recordComixOk()
        return { kind: "ok", value: body }
      }
      plain = isCloudflareChallenge(body)
        ? { reason: "blocked", failure: "cloudflare_challenge", detail: "desafio no fetch direto" }
        : { reason: "invalid_response", failure: "invalid_response", detail: "página 200 sem o objeto da obra" }
    } else if (!isCloudflareChallenge(body)) {
      // Erro real (404 etc.) que não é challenge — FlareSolverr não ajudaria.
      const kind = classifyComixHttpStatus(res.status)
      if (kind === "not_found") {
        console.warn(`[comix] not_found status=${res.status} url=${url}`)
        return { kind: "not_found", status: res.status }
      }
      return comixUnavailable(url, { reason: kind, failure: "http_error", detail: `status=${res.status}` })
    } else {
      plain = { reason: "blocked", failure: "cloudflare_challenge", detail: `desafio status=${res.status}` }
    }
  } catch (err) {
    plain = { reason: "fetch_failed", failure: "network_error", detail: err instanceof Error ? err.message : String(err) }
  }

  const via = await comixViaBypass(url, HTML_HEADERS, plain)
  if (via.kind === "unavailable") return via
  if (!isValid(via.html)) {
    return comixUnavailable(url, { reason: "invalid_response", failure: "invalid_response", detail: "o bypass devolveu página sem o objeto da obra" })
  }
  recordComixOk()
  return { kind: "ok", value: via.html }
}

/**
 * Detalhe cru da obra (objeto do <script> de hidratação). Fonte única do SSR: o
 * `fetchComixById` monta o `ComixDetail` daqui e o `fetchComixReviews` tira daqui o
 * `id` interno numérico exigido pelo `threads/lookup`. A extração é o próprio
 * validador da página (ver `fetchComixHtmlOutcome`).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchComixDetailOutcome(hid: string): Promise<ComixFetchOutcome<any>> {
  const page = await fetchComixHtmlOutcome(comixWorkUrl(hid), (body) => extractComixDetailFromHtml(body, hid) !== null)
  if (page.kind !== "ok") return page
  return { kind: "ok", value: extractComixDetailFromHtml(page.value, hid) }
}

/** O envelope que a API de threads devolve (`{ status, result }`, medido em 2026-10-07). */
interface ComixEnvelope {
  result: unknown
}

/** JSON parseável E com a chave `result` — um corpo de erro (`{"message": …}`) não é envelope. */
function parseComixEnvelope(text: string): ComixEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) && "result" in parsed
      ? (parsed as ComixEnvelope)
      : null
  } catch {
    return null
  }
}

/**
 * GET de um endpoint /api/v1 TOKEN-FREE (threads de comentário de nível-obra). Esses
 * endpoints não exigem o token de assinatura `_=` (só /manga* exige), então resolvem
 * por plain fetch; FlareSolverr só como fallback de CF. NÃO consulta o circuito de
 * auth (que cobre apenas a busca gateada).
 *
 * 🔴 Só é sucesso o que vier no ENVELOPE `{ result }`. Até 2026-10-07 qualquer JSON servia: um
 * 429 que caía no FlareSolverr voltava com o corpo do erro (`{"message":"Too Many Attempts."}`),
 * era aceito, marcava o gate como "ok" e virava "0 comentários".
 *
 * Só desafio e 403 vão ao bypass (ele pode atravessar um bloqueio por IP). 429 e 5xx REJEITAM na
 * hora: o bypass não resolve limite de taxa nem erro de servidor — refaria o fetch direto contra
 * uma fonte que acabou de pedir calma —, e quem retenta agora é a 2ª passada da coleta.
 */
async function fetchComixThreadJsonOutcome(path: string): Promise<ComixFetchOutcome<ComixEnvelope>> {
  const url = `${COMIX_BASE}${path}`
  let plain: ComixPlainFailure
  try {
    const res = await fetch(url, { headers: HEADERS, cache: "no-store" })
    const body = await res.text()
    if (isComixDomainListPage(body)) return comixDomainMoved(url, res.status)
    if (res.ok) {
      const envelope = parseComixEnvelope(body)
      if (envelope) {
        recordComixOk()
        return { kind: "ok", value: envelope }
      }
      plain = isCloudflareChallenge(body)
        ? { reason: "blocked", failure: "cloudflare_challenge", detail: "desafio no fetch direto" }
        : { reason: "invalid_response", failure: "json_parse_error", detail: "200 sem o envelope { result }" }
    } else if (isCloudflareChallenge(body)) {
      plain = { reason: "blocked", failure: "cloudflare_challenge", detail: `desafio status=${res.status}` }
    } else {
      const kind = classifyComixHttpStatus(res.status)
      if (kind === "not_found") return { kind: "not_found", status: res.status }
      if (kind !== "blocked") return comixUnavailable(url, { reason: kind, failure: "http_error", detail: `status=${res.status}` })
      plain = { reason: "blocked", failure: "http_error", detail: `status=${res.status}` }
    }
  } catch (err) {
    plain = { reason: "fetch_failed", failure: "network_error", detail: err instanceof Error ? err.message : String(err) }
  }

  const via = await comixViaBypass(url, HEADERS, plain)
  if (via.kind === "unavailable") return via
  const preMatch = via.html.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i)
  const envelope = parseComixEnvelope((preMatch?.[1] ?? via.html).trim())
  if (!envelope) {
    // Um 403 atravessado pelo bypass pode voltar como o CORPO do erro: a causa é a original.
    const original = plain.failure === "http_error" ? plain : null
    return comixUnavailable(
      url,
      original ?? { reason: "invalid_response", failure: "json_parse_error", detail: "o bypass devolveu algo que não é o envelope { result }" },
    )
  }
  recordComixOk()
  return { kind: "ok", value: envelope }
}

/**
 * Extrai o objeto completo da obra do <script> de hidratação SSR da página
 * /title/{hid} (React Query cache key ["manga","detail",hid]). Substitui o endpoint
 * /manga/{hid}, que passou a exigir token de assinatura. Mesmo shape do antigo
 * `result` (id/hid/title/synopsis/ratedAvg/links/genres/…).
 *
 * IMPORTANTE: casa pelo `hid` PEDIDO. A página às vezes prefetcha o detalhe de OUTRAS
 * obras (carrosséis de recomendação/trending) no mesmo cache de hidratação; pegar o
 * "primeiro manga-detail" retornava a obra ERRADA (detalhe e reviews). Só faz fallback
 * pro único candidato quando a página traz exatamente um (sem ambiguidade).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractComixDetailFromHtml(html: string, hid: string): any | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const candidates: { keyHid: unknown; value: any }[] = []
  const scripts = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) ?? []
  for (const block of scripts) {
    const inner = block.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "").trim()
    if (!inner.startsWith("{") || !inner.includes('"queries"')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(inner)
    } catch {
      continue
    }
    const queries = (parsed as { queries?: unknown }).queries
    if (!queries || typeof queries !== "object") continue
    for (const [key, value] of Object.entries(queries as Record<string, unknown>)) {
      let arr: unknown
      try {
        arr = JSON.parse(key)
      } catch {
        continue
      }
      if (
        Array.isArray(arr) &&
        arr[0] === "manga" &&
        arr[1] === "detail" &&
        value &&
        typeof value === "object" &&
        (value as { hid?: unknown }).hid
      ) {
        candidates.push({ keyHid: arr[2], value })
      }
    }
  }
  // Match exato pelo hid pedido (no payload ou na chave do cache).
  const exact = candidates.find((c) => c.value.hid === hid || c.keyHid === hid)
  if (exact) return exact.value
  // Sem match exato mas a página traz só um detalhe → é o da obra pedida.
  if (candidates.length === 1) return candidates[0].value
  return null
}

export interface ComixDetail {
  hid: string
  title: string
  alternativeTitles: string[]
  synopsis?: string
  coverUrl?: string
  year?: number
  chapters?: number
  publicationStatus?: PublicationStatus
  rating?: number
  votes?: number
  tags: string[]
  /** Data (relativa, pré-formatada pela comix, ex.: "8mos ago") do último capítulo. */
  lastChapterAt?: string
  /**
   * Cross-source IDs exposed by comix.to (anilist, mangaupdates, myanimelist, mangadex).
   * `mu` sai em DECIMAL — o formato de `work_external_ids` e da API do MangaUpdates —, e não
   * o código da URL (ver `mangaUpdatesSlugToId`).
   */
  links?: { anilist?: string; mu?: string; mal?: string; md?: string }
}

function mapStatus(status: unknown): PublicationStatus {
  if (typeof status !== "string") return "Unknown"
  switch (status.toLowerCase()) {
    case "finished":
      return "Completed"
    case "ongoing":
    case "publishing":
      return "Ongoing"
    case "on_hiatus":
    case "hiatus":
      return "Hiatus"
    case "cancelled":
    case "discontinued":
      return "Cancelled"
    default:
      return "Unknown"
  }
}

/**
 * Contagem de capítulos do Comix = o ÚLTIMO capítulo postado (`latestChapter`).
 *
 * `finalChapter` fica de fora de propósito: é cadastro (o capítulo final declarado da obra) e
 * pode estar à frente do que existe para ler. Até 2026-11-09 ele vencia o `latestChapter`, e a
 * `/reading` (que chama este número de "lançados" e calcula o que falta ler a partir dele) podia
 * mostrar capítulos que nem o Comix nem o Mangago têm. Dono único: a busca e o detalhe usam isto.
 */
export function comixChapterCount(item: { latestChapter?: unknown } | null | undefined): number | undefined {
  const latest = item?.latestChapter
  return typeof latest === "number" && Number.isFinite(latest) && latest > 0 ? latest : undefined
}

/** Domínio contra o qual a capa RELATIVA da Comix é resolvida: o do site (`comix-domain.ts`). */
const COMIX_SITE_ORIGIN = COMIX_ORIGIN

/**
 * A URL da capa a partir do `poster` da Comix, sempre ABSOLUTA.
 *
 * 🔴 Até ~11/2026 o `poster` vinha absoluto (`https://static.comix.to/…`); desde então vem como
 * caminho (`/images/covers/…`), servido pelo domínio do site (o mesmo caminho em `static.comix.to`
 * dá 404). As capas já gravadas em `comix.to/images/…` seguem carregando (medido em 09/12).
 * Repassado cru, o caminho virava capa gravada em `work_covers` que o navegador buscava no domínio
 * do APP (5 obras entre 12 e 14/11) e derrubava a checagem de imagem do canário
 * ("Failed to parse URL"). URL absoluta passa intacta.
 */
export function comixCoverUrl(poster: unknown): string | undefined {
  if (!poster || typeof poster !== "object") return undefined
  const p = poster as { large?: unknown; medium?: unknown }
  const raw = [p.large, p.medium].find((v): v is string => typeof v === "string" && v.trim() !== "")
  if (!raw) return undefined
  try {
    const url = new URL(raw.trim(), COMIX_SITE_ORIGIN)
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined
  } catch {
    return undefined
  }
}

const coverFromPoster = comixCoverUrl

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tagsFromItem(item: any): string[] {
  const out: string[] = []
  for (const field of ["tags", "genres", "demographics"]) {
    const arr = item?.[field]
    if (!Array.isArray(arr)) continue
    for (const entry of arr) {
      const name = typeof entry === "string" ? entry : (entry?.name ?? entry?.label ?? entry?.tag ?? null)
      if (typeof name === "string" && name.trim()) out.push(name.trim())
    }
  }
  return Array.from(new Set(out))
}

function extractIdFromUrl(value: unknown, regex: RegExp): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined
  const m = value.match(regex)
  return m?.[1]
}

// A conversão do código do MangaUpdates mora em `./mangaupdates-id` (o MangaDex usa a mesma).
// Sem ela, o casamento por MangaUpdates da Comix NUNCA batia — e nas obras novas é o único elo:
// a Comix ainda não traz AniList nem MAL delas. As 3 obras criadas sem a Comix em 12/11 estavam
// todas em 1º lugar na busca, com o link do MangaUpdates certo, e caíram por isso.
export { mangaUpdatesSlugToId }

export function linksFromItem(links: unknown): ComixDetail["links"] {
  if (!links || typeof links !== "object") return undefined
  const l = links as Record<string, unknown>
  // comix.to surfaces full URLs (e.g. "https://anilist.co/manga/121439/"). Extract just the ID.
  const out: NonNullable<ComixDetail["links"]> = {
    anilist: extractIdFromUrl(l.al, /anilist\.co\/manga\/(\d+)/i),
    mal: extractIdFromUrl(l.mal, /myanimelist\.net\/manga\/(\d+)/i),
    mu: mangaUpdatesSlugToId(extractIdFromUrl(l.mu, /mangaupdates\.com\/series\/([a-z0-9]+)/i)),
    md: extractIdFromUrl(l.md, /mangadex\.org\/title\/([0-9a-f-]+)/i),
  }
  const cleaned: NonNullable<ComixDetail["links"]> = {}
  for (const [k, v] of Object.entries(out)) {
    if (v) (cleaned as Record<string, string>)[k] = v
  }
  return Object.keys(cleaned).length ? cleaned : undefined
}

export async function searchComix(query: string): Promise<ExternalSearchResult[]> {
  const data = await fetchComixJson(`/manga?keyword=${encodeURIComponent(query)}&limit=8`)
  if (!data) return []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items: any[] = (data as any)?.result?.items ?? []
  return items
    .filter((item) => item?.hid && item?.title)
    .map((item): ExternalSearchResult => {
      const links = linksFromItem(item.links)
      const crossIds: Partial<Record<import("./types").ExternalSourceId, string>> = {}
      if (links?.anilist) crossIds.anilist = links.anilist
      if (links?.mal) crossIds.myanimelist = links.mal
      if (links?.mu) crossIds.mangaupdates = links.mu
      if (links?.md) crossIds.mangadex = links.md
      return {
        id: `comix:${item.hid}`,
        source: "comix",
        title: item.title,
        alternativeTitles: Array.isArray(item.altTitles)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          ? item.altTitles.map((t: any) => (typeof t === "string" ? t : t?.title)).filter(Boolean)
          : undefined,
        synopsis: typeof item.synopsis === "string" ? item.synopsis : undefined,
        coverUrl: coverFromPoster(item.poster),
        year: typeof item.year === "number" ? item.year : undefined,
        chapters: comixChapterCount(item),
        publicationStatus: mapStatus(item.status),
        score: typeof item.ratedAvg === "number" ? item.ratedAvg : undefined,
        votes: typeof item.ratedCount === "number" ? item.ratedCount : undefined,
        genres: tagsFromItem(item),
        crossIds: Object.keys(crossIds).length > 0 ? crossIds : undefined,
        lastChapterAt:
          typeof item.chapterUpdatedAtFormatted === "string" ? item.chapterUpdatedAtFormatted : undefined,
      }
    })
}

export async function fetchComixById(hid: string): Promise<ComixDetail | null> {
  // Token-free: o objeto completo da obra vem no <script> de hidratação SSR da página
  // /title/{hid}. O antigo endpoint /manga/{hid} passou a exigir token de assinatura.
  // Contrato do detalhe INALTERADO: qualquer desfecho que não seja a obra vira `null` (o
  // hydrate, o resolvedor e o canário dependem disso). Quem precisa separar 404 de "fora do ar"
  // usa `fetchComixByIdOutcome`.
  return (await fetchComixByIdOutcome(hid)).detail
}

/**
 * O detalhe da obra E o que a Comix disse sobre o código: `not_found` (404/410, a página não existe
 * mais), `ok` (existe) ou `null` (não deu para saber — Cloudflare, timeout, rede). É o que alimenta a
 * marca de código morto (`recordSourceLinkStatus`, migration 222). `null` nunca vira marca: uma Comix
 * fora do ar não prova nada sobre o código.
 */
export async function fetchComixByIdOutcome(
  hid: string,
): Promise<{
  detail: ComixDetail | null
  linkStatus: SourceLinkStatus | null
  /** Por que a página não veio, quando ela não veio por FALHA (nunca para o 404). */
  unavailable?: ComixUnavailableReason
}> {
  const page = await fetchComixDetailOutcome(hid)
  if (page.kind === "not_found") return { detail: null, linkStatus: "not_found" }
  if (page.kind === "unavailable") return { detail: null, linkStatus: null, unavailable: page.reason }
  const r = page.value
  if (!r || typeof r !== "object") return { detail: null, linkStatus: null }
  return { detail: comixDetailFromItem(r, hid), linkStatus: "ok" }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function comixDetailFromItem(r: any, hid: string): ComixDetail {
  return {
    hid: r.hid ?? hid,
    title: r.title ?? "",
    alternativeTitles: Array.isArray(r.altTitles)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? r.altTitles.map((t: any) => (typeof t === "string" ? t : t?.title)).filter(Boolean)
      : [],
    synopsis: typeof r.synopsis === "string" ? r.synopsis : undefined,
    coverUrl: coverFromPoster(r.poster),
    year: typeof r.year === "number" ? r.year : undefined,
    chapters: comixChapterCount(r),
    publicationStatus: mapStatus(r.status),
    rating: typeof r.ratedAvg === "number" ? r.ratedAvg : undefined,
    votes: typeof r.ratedCount === "number" ? r.ratedCount : undefined,
    tags: tagsFromItem(r),
    lastChapterAt: typeof r.chapterUpdatedAtFormatted === "string" ? r.chapterUpdatedAtFormatted : undefined,
    links: linksFromItem(r.links),
  }
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/gi, " ")
}

function stripHtmlToText(value: string): string {
  return decodeHtmlEntities(
    value
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim()
}

/**
 * Comentários do thread de NÍVEL-OBRA (a aba de comentários da página inicial da
 * obra no comix.to, não atrelada a capítulo). A comix não tem "reviews" formais;
 * esses comentários funcionam como mini-reviews ("10/10 peak", "dropped at ch20…").
 *
 * Cadeia (TOKEN-FREE — desde que /manga* foi gateado atrás do token `_=`):
 *  1. SSR de /title/{hid} → id interno numérico (page_identifier = "manga{id}").
 *     O id numérico é obrigatório: usar o hid literal ("manga{hid}") resolve thread
 *     errada. Vem do <script> de hidratação via `extractComixDetailFromHtml`.
 *  2. GET /threads/lookup?page_identifier=…&page_url=/title/{hid} → threadId
 *     (ambos os params são obrigatórios; o feed global /comments NÃO filtra por obra)
 *  3. GET /threads/{threadId}/comments (paginado por cursor) → items[].contentHtml
 * Threads via `fetchComixThreadJson` (plain fetch token-free, FlareSolverr só fallback CF).
 */
/**
 * Achata os textos de uma lista de comentários do Comix + suas RESPOSTAS, que
 * vêm ANINHADAS inline no mesmo payload (`item.replies[]`, recursivo — sem fetch
 * extra). Muitas vezes o comentário de topo é fraco mas uma resposta traz o
 * insight. Aplica os mesmos filtros (visível, não banido) e trunca em 900 chars.
 * Limita profundidade e total pra não estourar em threads virais (respostas
 * profundas ficam de fora do payload de qualquer forma — vêm por cursor próprio).
 */
function collectComixCommentTexts(
  items: unknown[],
  out: string[],
  opts: { maxDepth: number; cap: number },
  depth = 0,
): void {
  for (const item of items) {
    if (out.length >= opts.cap) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const it = item as any
    if (it?.isBanned || it?.isShadowBanned) continue
    if (typeof it?.status === "string" && it.status !== "visible") continue
    if (typeof it?.contentHtml === "string") {
      // Trunca em 900 chars como as outras fontes pra não inflar tokens.
      const text = stripHtmlToText(it.contentHtml).slice(0, 900)
      if (text) out.push(text)
    }
    if (depth < opts.maxDepth && Array.isArray(it?.replies) && it.replies.length > 0) {
      collectComixCommentTexts(it.replies, out, opts, depth + 1)
    }
  }
}

/**
 * Por que a coleta da Comix veio VAZIA — sempre preenchido quando `reviews` é `[]`, e `null`
 * quando trouxe algo. É o que permite ao canário dizer QUAL zero é, sem reabrir a ambiguidade.
 */
export type ComixEmptyReason =
  | "not_found" // o detalhe da obra deu 404/410: o vínculo aceito não existe mais na Comix
  | "no_comments" // a Comix RESPONDEU: `commentCount: 0`, ou a 1ª página veio com `items` sem comentário utilizável
  | "lookup_without_thread" // 🟡 PROVISÓRIO — ver `collectComixReviews`

export interface ComixReviewsCollected {
  reviews: string[]
  empty: ComixEmptyReason | null
}

/**
 * Comentários de nível-obra da Comix, com o desfecho. Três saídas, nunca duas:
 *   reviews       a Comix respondeu e trouxe texto
 *   `[]` + motivo a Comix RESPONDEU e não há o que colher (ver `ComixEmptyReason`)
 *   rejeição      `ComixUnavailableError` — a Comix NÃO respondeu (rede, 429, 5xx, JSON inválido,
 *                 desafio sem bypass, bypass sem resposta, página 200 sem a obra)
 *
 * PARCIAL: se a 1ª página de comentários veio e a 2ª falha, devolve o que a 1ª trouxe — mesma
 * política de sempre, e de propósito fora do escopo da correção de 2026-10-07.
 */
export async function collectComixReviews(hid: string): Promise<ComixReviewsCollected> {
  // Token-free: o id interno vem do SSR da página; os endpoints /threads/* não exigem
  // o token de assinatura `_=` (só /manga* exige).
  const workUrl = comixWorkUrl(hid)
  const detail = await fetchComixDetailOutcome(hid)
  if (detail.kind === "not_found") return { reviews: [], empty: "not_found" }
  if (detail.kind === "unavailable") throw new ComixUnavailableError(detail.reason, workUrl)
  const internalId = detail.value?.id
  if (typeof internalId !== "number") {
    logComixFailure(workUrl, "invalid_response", "detalhe sem o id interno numérico")
    throw new ComixUnavailableError("invalid_response", workUrl)
  }

  const lookupPath = `/threads/lookup?page_identifier=manga${internalId}&page_url=${encodeURIComponent(`/title/${hid}`)}`
  const lookup = await fetchComixThreadJsonOutcome(lookupPath)
  if (lookup.kind === "unavailable") throw new ComixUnavailableError(lookup.reason, `${COMIX_BASE}${lookupPath}`)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const thread = lookup.kind === "ok" ? (lookup.value.result as any)?.thread : undefined
  if (typeof thread?.id !== "number" || thread.id <= 0) {
    // 🟡 PROVISÓRIO — compatibilidade, NÃO classificação. O lookup respondeu (envelope válido, ou
    // 404) mas não há `result.thread` utilizável. NÃO se sabe se isso é "obra nunca comentada"
    // (zero) ou outra coisa: a sonda de 2026-10-07 só achou obras COM thread (`commentCount` 2 e
    // 1). Até a primeira ocorrência real, este ramo mantém o comportamento antigo (`[]`) e se
    // ANUNCIA com uma marca própria — não um warning genérico — para que o formato apareça no log
    // sem sonda dedicada. Ao ver `lookup_without_thread` em produção, classifique-o e apague isto.
    console.warn(
      `[comix] lookup_without_thread hid=${hid} status=${lookup.kind === "ok" ? 200 : lookup.status} ` +
        `result=${lookup.kind === "ok" ? JSON.stringify(lookup.value.result)?.slice(0, 300) : "—"} ` +
        "— caso ainda NÃO classificado; devolvendo [] por compatibilidade",
    )
    return { reviews: [], empty: "lookup_without_thread" }
  }
  // A própria resposta diz quantos comentários há — zero aqui é prova, não ausência de dado.
  if (thread.commentCount === 0) return { reviews: [], empty: "no_comments" }

  const texts: string[] = []
  const CAP = 60 // topo + respostas aninhadas; o seletor a jusante corta por fonte
  let cursor: string | undefined
  // 2 páginas (~44 comentários de topo) + as respostas aninhadas de cada um.
  for (let page = 0; page < 2; page++) {
    const path = `/threads/${thread.id}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`
    const out = await fetchComixThreadJsonOutcome(path)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = out.kind === "ok" ? (out.value.result as any) : undefined
    if (!Array.isArray(result?.items)) {
      if (page > 0) break // PARCIAL: fica com o que a 1ª página trouxe
      if (out.kind === "unavailable") throw new ComixUnavailableError(out.reason, `${COMIX_BASE}${path}`)
      // A thread que o lookup acabou de dar não respondeu como thread (404, ou envelope sem `items`).
      logComixFailure(`${COMIX_BASE}${path}`, "invalid_response", out.kind === "not_found" ? `status=${out.status}` : "envelope sem result.items")
      throw new ComixUnavailableError("invalid_response", `${COMIX_BASE}${path}`)
    }
    const items: unknown[] = result.items
    collectComixCommentTexts(items, texts, { maxDepth: 3, cap: CAP })
    cursor = typeof result?.cursor === "string" && result.cursor ? result.cursor : undefined
    if (!cursor || items.length === 0 || texts.length >= CAP) break
  }
  return { reviews: texts, empty: texts.length > 0 ? null : "no_comments" }
}

/** Comentários de nível-obra da Comix. Rejeita com `ComixUnavailableError` quando a fonte falha. */
export async function fetchComixReviews(hid: string): Promise<string[]> {
  return (await collectComixReviews(hid)).reviews
}
