import { NextRequest, NextResponse } from "next/server"
import { PROXIED_COVER_HOSTS } from "@/lib/image-proxy"
import { recordCoverHostResult } from "@/lib/external/blocked-covers"
import { refererFor, userAgentFor } from "@/lib/server/covers/cover-host-policy"

/**
 * Cabeçalho das falhas que são do SITE DE ORIGEM da capa (a busca não chegou lá, ou ele respondeu
 * erro). O smoke de navegador do deploy (`scripts/lib/smoke-respostas.mjs`) separa por ele o 5xx
 * do site da capa — que não é defeito do app — do 5xx da própria rota ou da borda do Fly, que é.
 * Sem a marca, um 502 intermitente de um CDN de capa reprovava o deploy (visto em 11 e 22/11/2026).
 */
const MARCA = "x-image-proxy"

/** Por que a busca ao site de origem lançou: o código do erro de rede, quando o `fetch` o expõe. */
function motivoDaFalha(e: unknown): string {
  if (!(e instanceof Error)) return String(e)
  const causa = (e as Error & { cause?: { code?: string; message?: string } }).cause
  return [e.name, causa?.code ?? causa?.message].filter(Boolean).join(": ")
}

async function buscar(url: URL, host: string): Promise<Response> {
  return fetch(url, {
    headers: {
      Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
      Referer: refererFor(host, url.origin),
      "User-Agent": userAgentFor(host),
    },
    next: { revalidate: 60 * 60 * 24 * 7 },
  })
}

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url")
  if (!rawUrl) {
    return new NextResponse("Missing url", { status: 400 })
  }

  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return new NextResponse("Invalid url", { status: 400 })
  }

  const host = url.hostname.toLowerCase()
  if (!["https:", "http:"].includes(url.protocol) || !PROXIED_COVER_HOSTS.has(host)) {
    return new NextResponse("Unsupported image host", { status: 400 })
  }

  let upstream: Response
  try {
    // Uma 2ª tentativa só para erro de REDE (conexão recusada, reset, DNS): é o soluço que passa.
    // Resposta de erro do site não repete — ela é a resposta.
    upstream = await buscar(url, host).catch(() => buscar(url, host))
  } catch (e) {
    // Aprende a saúde dos CDNs dinâmicos (ex.: static.comix.to): erro → re-bloqueia.
    recordCoverHostResult(host, false)
    // Sem este log, um 502 daqui era indistinguível de um 502 da borda do Fly (`fly logs`).
    console.error(`[image-proxy] busca falhou host=${host} motivo=${motivoDaFalha(e)}`)
    return new NextResponse("Upstream fetch failed", { status: 502, headers: { [MARCA]: "busca-falhou" } })
  }

  if (!upstream.ok) {
    recordCoverHostResult(host, false)
    // 🔴 NÃO mexa no corpo da resposta de erro (nem `await upstream.body?.cancel()`). Com o cache
    // de `fetch` do Next (`next.revalidate`), o corpo é uma das pontas de um `tee`, e cancelar uma
    // ponta só termina quando a outra termina: em 04/12/2026 isso deixou a capa bloqueada do
    // Anime-Planet presa por mais de 70 s em produção, em vez de responder 403 na hora.
    // 4xx é o caso comum (Cloudflare recusando, capa removida) e não vai para o log; 5xx é o site
    // de origem com problema, e é raro o bastante para registrar.
    if (upstream.status >= 500) console.error(`[image-proxy] site de origem respondeu ${upstream.status} host=${host}`)
    return new NextResponse("Image unavailable", {
      status: upstream.status,
      headers: { [MARCA]: `origem-${upstream.status}` },
    })
  }

  const contentType = upstream.headers.get("content-type") ?? "image/jpeg"
  if (!contentType.startsWith("image/")) {
    recordCoverHostResult(host, false)
    return new NextResponse("Not an image", { status: 415 })
  }

  // 200 + imagem → host saudável: libera o CDN dinâmico pela janela de TTL.
  recordCoverHostResult(host, true)
  return new NextResponse(upstream.body, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
    },
  })
}
