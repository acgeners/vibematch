// Hosts de capa que bloqueiam hotlink no browser (referer/hotlink protection),
// mas respondem 200 a um fetch de servidor. Roteamos essas imagens pelo
// /api/image-proxy (servidor busca e serve same-origin) pra carregarem nos cards.
// myanimelist e anilist carregam direto no browser — ficam de fora pra evitar
// proxy desnecessário.
//
// 🔴 Proxy só serve se o FLY consegue buscar a capa. `static.comix.to` saiu daqui
// em 30/11/2026: a Comix bloqueia o IP do Fly (403 pelo proxy de produção) e serve
// a mesma capa ao navegador do leitor (Chromium com a origem do app, 6 de 6).
// Passando pelo proxy, ela quebrava em produção e funcionava no Mac.
export const PROXIED_COVER_HOSTS = new Set([
  "cdn.anime-planet.com",
  "www.anime-planet.com",
  "meo.comick.pictures",
  "uploads.mangadex.org",
  "mangadex.org",
  "media.kitsu.app",
  "cdn.mangaupdates.com",
])

export function getCoverImageSrc(url: string | null | undefined): string {
  if (!url) return ""
  try {
    const parsed = new URL(url)
    if (PROXIED_COVER_HOSTS.has(parsed.hostname.toLowerCase())) {
      return `/api/image-proxy?url=${encodeURIComponent(url)}`
    }
  } catch {
    return url
  }
  return url
}
