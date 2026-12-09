/**
 * O domínio da Comix tem DONO: este arquivo. PURO (sem deps de servidor), para servir também
 * aos componentes de cliente.
 *
 * 🔴 Em 12/2026 o `comix.to` deixou de servir o site: a página inicial e TODO caminho
 * (`/title/{hid}`, `/api/v1/*`) passaram a devolver a página "Official Domains" (404 nos caminhos),
 * com a lista dos domínios que funcionam. O hid, o id interno e a API são os mesmos nos espelhos
 * (medido em 09/12: `rdx28` e `/threads/lookup` iguais em `.li`, `.st` e `.ws`). Até então o
 * domínio estava escrito à mão em ~25 arquivos.
 *
 * Trocar de domínio de novo = mudar `COMIX_ORIGIN` aqui e o default do sidecar
 * (`services/comix-render/src/config.ts`, pacote separado; um teste confere que os dois batem).
 */

/** Onde o site da Comix funciona hoje: API, página da obra, capas e links de leitura. */
export const COMIX_ORIGIN = "https://comix.li"

/** O host de `COMIX_ORIGIN` (o que o circuito do sidecar e a allowlist dele enxergam). */
export const COMIX_HOST = new URL(COMIX_ORIGIN).hostname

/**
 * Os domínios oficiais listados pela própria Comix (página "Official Domains", 09/12/2026). Todos
 * servem o mesmo site; `comix.to` segue na lista porque links e capas gravados apontam para ele.
 * ⚠️ `static.comix.to` NÃO é domínio do site: é o CDN antigo de capas, com caminhos próprios.
 */
export const COMIX_OFFICIAL_HOSTS: readonly string[] = ["comix.li", "comix.st", "comix.ws", "comix.to"]

/** URL canônica da obra na Comix. Só o hid já resolve (sem precisar do slug). */
export function comixWorkUrl(hid: string): string {
  return `${COMIX_ORIGIN}/title/${hid}`
}

/**
 * Troca o domínio de uma URL do SITE da Comix pelo de hoje; qualquer outra URL passa intacta.
 *
 * Existe para o que ficou GRAVADO com o domínio antigo — `works.latest_chapter_url` tinha 420
 * links `https://comix.to/title/…` em 09/12 — sem reescrever o banco: o mesmo caminho funciona no
 * domínio novo, e a próxima mudança de domínio é corrigida sozinha.
 */
export function withCurrentComixOrigin(url: string): string
export function withCurrentComixOrigin(url: string | null | undefined): string | null | undefined
export function withCurrentComixOrigin(url: string | null | undefined): string | null | undefined {
  if (!url) return url
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  const host = parsed.hostname.toLowerCase()
  if (!COMIX_OFFICIAL_HOSTS.includes(host) || host === COMIX_HOST) return url
  return `${COMIX_ORIGIN}${parsed.pathname}${parsed.search}${parsed.hash}`
}

/**
 * A resposta é a página "Official Domains" — o que um domínio aposentado da Comix serve no lugar
 * de tudo — e não uma página do site?
 *
 * 🔴 Ela vem com 404 em `/title/{hid}`, e 404 ali quer dizer "a obra não existe mais" (marca o
 * código como morto, migration 222). Sem esta checagem, a mudança de domínio marcaria como mortos
 * TODOS os vínculos da Comix na primeira checagem de capítulos. O 404 de verdade do site é outra
 * página ("No query results for model …", medido em 09/12), sem estes textos.
 */
export function isComixDomainListPage(body: string): boolean {
  return /wherever it moves/i.test(body) && /official domains/i.test(body)
}
