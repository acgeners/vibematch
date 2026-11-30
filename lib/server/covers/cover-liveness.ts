/**
 * "Esta capa carrega para quem abre o app?" — com QUATRO respostas.
 *
 * Mora aqui, e não dentro do `repick-dead-covers.ts`, porque aquele script roda `main()`
 * na importação: a régua ficava impossível de testar, e é justamente ela que decide se o
 * `--execute` sobrescreve a capa principal de uma obra.
 */
import { PROXIED_COVER_HOSTS } from "@/lib/image-proxy"

/**
 * | estado | quando | o que autoriza |
 * |---|---|---|
 * | `viva` | 200 com bytes de imagem | nada a fazer |
 * | `morta` | 404/410: o host disse que a capa não existe | trocar a principal; é o único que um dia pode justificar arquivar |
 * | `bloqueada` | o host respondeu e recusou (403, 429, Cloudflare, 200 com HTML) | trocar a principal; NUNCA arquivar — bloqueio muda de um dia pro outro |
 * | `indeterminada` | não houve resposta sobre a capa (rede, 5xx, erro do nosso proxy) | nada |
 *
 * 🔴 "não consegui perguntar" NÃO é "a capa morreu". Em 17/08/2026 uma rodada acusou 98
 * capas do MangaDex como mortas: o que tinha caído era o DNS da máquina. Com dois estados,
 * um `--execute` teria reescrito 98 capas primárias BOAS.
 *
 * 🔴 E "o site recusou" também não é "a capa morreu": a Comix ficou "morta" em 08/2026 e
 * voltou. Quem arquiva por 403 joga fora capa que volta.
 */
export type EstadoDaCapa = "viva" | "morta" | "bloqueada" | "indeterminada"

/** O app em produção: é pelo proxy DELE que o leitor recebe as capas dos hosts proxied. */
export const APP_DE_PRODUCAO = "https://satoria.fly.dev"

const TIMEOUT_MS = 15_000
const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
const ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"

/** As respostas 400 que o PRÓPRIO proxy dá (`app/api/image-proxy/route.ts`): não falam da capa. */
const ERROS_DO_PROXY = ["Missing url", "Invalid url", "Unsupported image host"]

export interface PedidoDeCapa {
  url: string
  headers: Record<string, string>
  viaProxy: boolean
}

/**
 * Como o navegador do leitor busca esta capa — e é assim que a sonda pergunta.
 *
 * 🔴 Host proxied ⇒ pelo `/api/image-proxy` do app em produção, nunca direto do Mac. Duas
 * diferenças tornavam a pergunta direta falsa (medido em 30/11/2026):
 * - **o IP**: a Comix servia o Mac e recusava o Fly. O leitor via a capa quebrada e a sonda
 *   a dava como viva;
 * - **os cabeçalhos**: o MangaDex recusa (403) o UA "Mozilla/5.0" que a sonda usava e serve o
 *   UA que o proxy manda. A sonda dava como mortas ~116 capas principais que carregam.
 * Perguntar ao proxy usa a política de cabeçalho dele por construção: uma 2ª cópia dela aqui
 * seria um 2º critério pro mesmo fato.
 *
 * Host direto ⇒ como um navegador: UA de Chrome e Referer do app.
 */
export function pedidoDeCapa(capa: string, app: string = APP_DE_PRODUCAO): PedidoDeCapa {
  let host = ""
  try {
    host = new URL(capa).hostname.toLowerCase()
  } catch {
    /* URL inválida: cai no pedido direto, que vai falhar e sair indeterminada */
  }
  if (PROXIED_COVER_HOSTS.has(host)) {
    return {
      url: `${app}/api/image-proxy?url=${encodeURIComponent(capa)}`,
      headers: { accept: ACCEPT },
      viaProxy: true,
    }
  }
  return {
    url: capa,
    headers: { "user-agent": CHROME_UA, referer: `${app}/`, accept: ACCEPT },
    viaProxy: false,
  }
}

/** Assinaturas de arquivo de imagem, em hex, no começo do corpo. */
function pareceImagem(hex: string): boolean {
  return (
    hex.startsWith("ffd8ff") || // JPEG
    hex.startsWith("89504e47") || // PNG
    hex.startsWith("474946") || // GIF
    (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250") || // RIFF…WEBP
    hex.slice(8, 16) === "66747970" // ftyp (AVIF/HEIC)
  )
}

const cache = new Map<string, Promise<EstadoDaCapa>>()

/** Só para testes: o cache é por processo e vazaria entre casos. */
export function limparCacheDeSondagem(): void {
  cache.clear()
}

/**
 * A capa carrega para o leitor?
 *
 * 🔴 Decide pela ASSINATURA do arquivo, nunca pelo `content-type`: a Tappytoon devolve
 * `image` (sem a barra) num JPEG perfeitamente válido. O header é o que o servidor ALEGA;
 * os bytes são o fato.
 *
 * ⚠️ `morta` exige que o host diga que a capa NÃO EXISTE (404/410). 200 com HTML é
 * `bloqueada`: pode ser página de erro, mas também é o desafio do Cloudflare, e as duas
 * coisas não se distinguem pelos bytes.
 */
export function sondarCapa(
  url: string,
  opcoes: { app?: string } = {},
): Promise<EstadoDaCapa> {
  const pedido = pedidoDeCapa(url, opcoes.app)
  const chave = pedido.url
  const emCache = cache.get(chave)
  if (emCache) return emCache
  const p = (async (): Promise<EstadoDaCapa> => {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        const ac = new AbortController()
        const t = setTimeout(() => ac.abort(), TIMEOUT_MS)
        // GET e não HEAD: vários CDNs de capa devolvem 403/405 a HEAD mesmo servindo a imagem.
        const r = await fetch(pedido.url, { signal: ac.signal, headers: pedido.headers })
        clearTimeout(t)
        if (!r.ok) {
          if (r.status >= 500) {
            // Erro do servidor (ou o nosso proxy sem conseguir chegar ao host): não é
            // veredito. A 2ª tentativa cobre o soluço; depois disso, indeterminada.
            await r.body?.cancel().catch(() => {})
            if (tentativa === 0) continue
            return "indeterminada"
          }
          if (r.status === 404 || r.status === 410) {
            await r.body?.cancel().catch(() => {})
            return "morta"
          }
          if (pedido.viaProxy && r.status === 400) {
            const texto = await r.text().catch(() => "")
            if (ERROS_DO_PROXY.some((m) => texto.startsWith(m))) return "indeterminada"
            return "bloqueada"
          }
          await r.body?.cancel().catch(() => {})
          return "bloqueada"
        }
        if (!r.body) return "bloqueada"
        const leitor = r.body.getReader()
        const { value } = await leitor.read()
        await leitor.cancel().catch(() => {})
        const hex = [...(value ?? new Uint8Array()).slice(0, 12)]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")
        return pareceImagem(hex) ? "viva" : "bloqueada"
      } catch {
        // Rede, não veredito. A 2ª tentativa cobre o soluço isolado; o que ela NÃO cobre é
        // o resolvedor cair de vez — e é esse caso que precisa sair daqui como
        // `indeterminada` em vez de virar uma acusação contra a capa.
        if (tentativa === 1) return "indeterminada"
      }
    }
    return "indeterminada"
  })()
  cache.set(chave, p)
  return p
}

/** A capa aparece para o leitor? (`morta` e `bloqueada` não aparecem.) */
export function naoCarrega(estado: EstadoDaCapa): boolean {
  return estado === "morta" || estado === "bloqueada"
}
