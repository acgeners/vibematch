import { titleSimilarityDetailed } from "./title-match"

/**
 * O código da Comix vinculado a uma obra abre ESTA obra? — a régua de `scripts/conferir-links-comix.ts`.
 *
 * 🔴 Quem decide é o CÓDIGO, não o título nem o enredo. A página da Comix traz os códigos de
 * AniList, MAL, MangaUpdates e MangaDex da obra que ela é, e nós temos os nossos. Medido em
 * 04/12/2026 nos 1.102 vínculos: 6 abriam outra obra. Um deles tinha título IDÊNTICO ao nosso
 * ("Special Service", um mangá de 1985 com o mesmo nome), e dois pareciam "a mesma obra com
 * outro nome em inglês" pela premissa e pelo número de capítulos — os códigos desmentiram os três.
 *
 * ⚠️ MangaDex sozinho não condena: ele tem entradas duplicadas da mesma obra. Dos 17 vínculos
 * certos em que algum código divergia, 8 divergiam SÓ no MangaDex.
 *
 * ⚠️ 9 páginas não trazem código nenhum: nelas só o título serve, e título diferente pode ser só
 * outro nome em inglês — por isso o veredito ali é "conferir", nunca "outra obra".
 */

/** As chaves da página (`ComixDetail.links`) e a fonte nossa que cada uma corresponde. */
export const CODIGOS_DA_PAGINA = {
  anilist: "anilist",
  mal: "myanimelist",
  mu: "mangaupdates",
  md: "mangadex",
} as const

export type CodigosDaPagina = Partial<Record<keyof typeof CODIGOS_DA_PAGINA, string>>
export type FonteComparavel = (typeof CODIGOS_DA_PAGINA)[keyof typeof CODIGOS_DA_PAGINA]

/** Mesmo limiar de aceite da busca entre fontes (`lib/external/index.ts`). */
export const TITULO_BATE = 0.72

export type VereditoDoVinculo =
  /** algum código bate e nenhum diverge */
  | "confirmado"
  /** algum código bate e outro diverge: o vínculo está certo, um código NOSSO pode estar errado */
  | "codigo_divergente"
  /** nenhum código bate e um código forte (não-MangaDex) diverge, ou o título também diverge */
  | "outra_obra"
  /** nenhum código comparável, título bate */
  | "titulo_confere"
  /** nenhum código comparável, título não bate: pode ser outro nome, conferir à mão */
  | "titulo_divergente"

export interface ConferenciaDoVinculo {
  veredito: VereditoDoVinculo
  bate: FonteComparavel[]
  diverge: Array<{ fonte: FonteComparavel; nosso: string; daPagina: string }>
  notaTitulo: number
}

const semApostrofo = (t: string) => t.replace(/['’‘`]/g, "")

/** Maior semelhança entre qualquer título nosso e qualquer título da página, nos dois sentidos. */
export function notaDeTitulo(nossos: string[], daPagina: string[]): number {
  let melhor = 0
  for (const a of nossos.filter(Boolean).map(semApostrofo)) {
    for (const b of daPagina.filter(Boolean).map(semApostrofo)) {
      melhor = Math.max(melhor, titleSimilarityDetailed(a, b).score, titleSimilarityDetailed(b, a).score)
    }
  }
  return melhor
}

export function conferirVinculo(input: {
  nossosCodigos: Partial<Record<string, string>>
  codigosDaPagina: CodigosDaPagina | undefined
  nossosTitulos: string[]
  titulosDaPagina: string[]
}): ConferenciaDoVinculo {
  const bate: FonteComparavel[] = []
  const diverge: ConferenciaDoVinculo["diverge"] = []
  for (const [chave, fonte] of Object.entries(CODIGOS_DA_PAGINA) as Array<[keyof CodigosDaPagina, FonteComparavel]>) {
    const daPagina = input.codigosDaPagina?.[chave]
    const nosso = input.nossosCodigos[fonte]
    if (!daPagina || !nosso) continue
    if (daPagina.toLowerCase() === nosso.toLowerCase()) bate.push(fonte)
    else diverge.push({ fonte, nosso, daPagina })
  }
  const notaTitulo = notaDeTitulo(input.nossosTitulos, input.titulosDaPagina)
  const tituloBate = notaTitulo >= TITULO_BATE

  let veredito: VereditoDoVinculo
  if (bate.length > 0) veredito = diverge.length > 0 ? "codigo_divergente" : "confirmado"
  else if (diverge.length > 0) {
    const forte = diverge.some((d) => d.fonte !== "mangadex")
    veredito = forte || !tituloBate ? "outra_obra" : "codigo_divergente"
  } else veredito = tituloBate ? "titulo_confere" : "titulo_divergente"

  return { veredito, bate, diverge, notaTitulo }
}

/** Códigos ligados a mais de uma obra: cada página da fonte é UMA obra. */
export function codigosRepetidos(linhas: Array<{ workId: string; codigo: string }>): Map<string, string[]> {
  const porCodigo = new Map<string, Set<string>>()
  for (const { workId, codigo } of linhas) {
    const obras = porCodigo.get(codigo) ?? new Set<string>()
    obras.add(workId)
    porCodigo.set(codigo, obras)
  }
  const repetidos = new Map<string, string[]>()
  for (const [codigo, obras] of porCodigo) if (obras.size > 1) repetidos.set(codigo, [...obras])
  return repetidos
}
