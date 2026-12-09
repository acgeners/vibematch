/**
 * Extrai o hid da Comix de um input livre — aceita o hid cru ("003kd"),
 * o segmento com slug ("003kd-jinx") ou uma URL completa
 * (https://comix.li/title/003kd-jinx, de qualquer domínio da Comix). Retorna null se não der pra extrair
 * um hid plausível. Util PURO (sem deps de server) pra ser usado tanto no
 * client (inputs manuais) quanto no server (validação/persistência).
 */
export function extractComixHid(input: string): string | null {
  const s = (input ?? "").trim()
  if (!s) return null

  // URL da Comix (com ou sem protocolo), de QUALQUER domínio: o site muda de endereço (o
  // comix.to virou só a lista de domínios em 12/2026) e a pessoa cola o que abriu no navegador.
  // Só `comix.<tld>`: outra fonte com /title/ (MangaDex) daria um "hid" falso.
  const urlMatch = s.match(/(?:^|[/.])comix\.[a-z]{2,}\/title\/([0-9a-z]+)/i)
  if (urlMatch) return urlMatch[1].toLowerCase()

  // Caso geral: último segmento de path, hid = parte antes do 1º "-".
  const segment = s.split(/[/?#]/)[0] ?? s
  const hid = segment.split("-")[0].trim()
  return /^[0-9a-z]{3,}$/i.test(hid) ? hid.toLowerCase() : null
}
