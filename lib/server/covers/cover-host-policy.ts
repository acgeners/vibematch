import "server-only"

import { PROXIED_COVER_HOSTS } from "@/lib/image-proxy"

// Política CENTRAL de fetch de capa no servidor (allowlist + Referer/UA por host).
// Antes essa lógica vivia duplicada em app/api/image-proxy/route.ts; agora há uma
// fonte de verdade compartilhada pelo proxy de imagem (cards) e pelo pré-fetch da
// capa enviada ao modelo (avaliação IA).

/**
 * Hosts que o NAVEGADOR busca direto (fora de `PROXIED_COVER_HOSTS`), mas que o
 * servidor também precisa buscar: capa enviada ao modelo e medição de resolução.
 *
 * ⚠️ Tirar um host do proxy NÃO pode tirá-lo daqui sem decisão: esta allowlist é guarda
 * de SSRF, não política de proxy. `static.comix.to` saiu do proxy porque a Comix
 * bloqueia o IP do Fly; do Mac, de onde a avaliação de IA roda, o fetch funciona.
 */
const DIRECT_COVER_HOSTS_SERVER_MAY_FETCH = new Set(["static.comix.to"])

/** Allowlist de hosts de capa que o servidor pode buscar. */
export function isAllowedCoverHost(host: string): boolean {
  const h = host.toLowerCase()
  return PROXIED_COVER_HOSTS.has(h) || DIRECT_COVER_HOSTS_SERVER_MAY_FETCH.has(h)
}

// Referer por host: anime-planet exige o www; os demais CDNs liberam com a
// própria origem do alvo.
export function refererFor(host: string, origin: string): string {
  if (host === "cdn.anime-planet.com" || host === "www.anime-planet.com") {
    return "https://www.anime-planet.com/"
  }
  return `${origin}/`
}

// User-Agent por host. O CDN do MangaDex (uploads.mangadex.org) REJEITA com 400 o
// UA spoofado de Chrome — pede um UA descritivo (ou nenhum). Os demais CDNs
// (anime-planet/comick/mangaupdates) liberam com o UA de navegador.
const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

export function userAgentFor(host: string): string {
  if (host === "uploads.mangadex.org" || host === "mangadex.org") {
    return "SatorIA/1.0 (anime catalog; cover proxy)"
  }
  return BROWSER_UA
}
