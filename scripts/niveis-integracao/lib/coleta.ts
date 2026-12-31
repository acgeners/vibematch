/**
 * A coleta da avaliação em níveis (evidências de 30/12/2026), lida UMA vez pelos dois importadores que dependem dela:
 * reviews e vínculos. As duas decisões ficam amarradas: review de uma fonte que só entrou na evidência por uma
 * ASSOCIAÇÃO NOVA (a obra não tinha vínculo nenhum com aquela fonte) só é gravada se a associação também for — senão
 * a obra ficaria com reviews de uma fonte sem vínculo, e o app as usaria nas próximas avaliações (ele só exclui a
 * fonte REJEITADA).
 */
import fs from "node:fs"
import path from "node:path"
import { PROIBIDO, arg, pastaDaAuditoria } from "./importacao"

/** As evidências de 30/12/2026, dentro da pasta da auditoria (`NIVEIS_AUDITORIA`). */
export const evidencias = () => path.join(pastaDaAuditoria(), "avaliador-niveis-2026-12-29", "evidencias-2026-12-30")

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ler = (p: string): Json => {
  if (PROIBIDO.test(p)) throw new Error(`caminho protegido recusado: ${p}`)
  return JSON.parse(fs.readFileSync(p, "utf8"))
}
const arquivos = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith(".json") && !PROIBIDO.test(f)).sort()

export function lerColetas(ev = evidencias()): Json[] {
  return arquivos(path.join(ev, "coleta")).map((f) => ler(path.join(ev, "coleta", f)))
}
export function lerVinculos(ev = evidencias()): Map<string, Json> {
  return new Map(arquivos(path.join(ev, "vinculos")).map((f) => { const d = ler(path.join(ev, "vinculos", f)); return [d.workId as string, d] }))
}
export function lerRevisados(ev = evidencias()): Json[] {
  return ler(path.join(ev, "VINCULOS-REVISADOS.json")).casos as Json[]
}

/** O formato de código que o conector do app usa para buscar a obra na fonte (medido no banco em 30/12/2026). */
const FORMATO: Record<string, RegExp> = {
  anilist: /^\d+$/,
  myanimelist: /^\d+$/,
  // `fetchKitsuMangaById` busca `/manga/{id}`: a API do Kitsu só acha pelo número.
  kitsu: /^\d+$/,
  mangadex: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  animeplanet: /^[a-z0-9-]+$/,
}
export function codigoNoFormatoDoApp(fonte: string, codigo: string): boolean {
  const re = FORMATO[fonte]
  return re ? re.test(codigo) : true
}

export type ClasseDaAssociacao = "duas_plataformas" | "uma_plataforma_destino_conferido" | "precisa_confirmacao"
export interface Associacao {
  workId: string
  titulo: string
  fonte: string
  codigo: string
  por: string[]
  forca: string
  classe: ClasseDaAssociacao
  motivo: string
}

/** As associações novas da coleta (código cruzado), classificadas pela prova que a evidência registra. */
export function associacoesNovas(vinculos: Map<string, Json>): Associacao[] {
  const out: Associacao[] = []
  for (const [workId, v] of vinculos) {
    for (const n of (v.novas ?? []) as Json[]) {
      const codigo = String(n.codigo)
      const por = (n.por ?? []) as string[]
      let classe: ClasseDaAssociacao
      let motivo: string
      if (!codigoNoFormatoDoApp(n.fonte, codigo)) {
        classe = "precisa_confirmacao"
        motivo = `código "${codigo}" fora do formato que o app usa para ${n.fonte} (não seria encontrado)`
      } else if (por.length >= 2) {
        classe = "duas_plataformas"
        motivo = `apontado por ${por.join(", ")}`
      } else {
        classe = "uma_plataforma_destino_conferido"
        motivo = `apontado só por ${por.join(", ")}; a página de destino confere com a obra (título, ano e capítulos)`
      }
      out.push({ workId, titulo: String(v.titulo ?? ""), fonte: n.fonte, codigo, por, forca: String(n.forca), classe, motivo })
    }
  }
  return out.sort((a, b) => a.workId.localeCompare(b.workId) || a.fonte.localeCompare(b.fonte))
}

/**
 * `--associacoes=` (OBRIGATÓRIA, e a mesma nos dois importadores): quais associações novas entram (nos vínculos E nas
 * reviews delas). nenhuma · duas-plataformas (as 3 confirmadas por 2+ plataformas) · conferidas (essas + as de uma
 * plataforma com o destino conferido; nunca as que precisam de confirmação). Decisão da curadora (D2, 30/12/2026):
 * `conferidas` (18); a do Kitsu em forma de endereço fica pendente. Sem padrão de propósito: esquecer a opção num dos
 * dois deixaria reviews de uma fonte sem o vínculo (ou o contrário).
 */
export function associacoesAceitas(argv: readonly string[], todas: readonly Associacao[]): { escolha: string; aceitas: Associacao[] } {
  const escolha = arg(argv, "associacoes")
  if (escolha == null) throw new Error("declare as associações: --associacoes=conferidas (decisão D2), duas-plataformas ou nenhuma — a mesma nos importadores de vínculos e de reviews")
  if (escolha === "nenhuma") return { escolha, aceitas: [] }
  if (escolha === "duas-plataformas") return { escolha, aceitas: todas.filter((a) => a.classe === "duas_plataformas") }
  if (escolha === "conferidas") return { escolha, aceitas: todas.filter((a) => a.classe !== "precisa_confirmacao") }
  throw new Error(`--associacoes=${escolha}: use nenhuma, duas-plataformas ou conferidas`)
}

/** Vínculos que a coleta provou errados E que a revisão de 30/12 CONFIRMOU (o que ela reverteu fica de fora). */
export function provadosConfirmados(vinculos: Map<string, Json>, revisados: readonly Json[]) {
  const provados: Array<{ workId: string; fonte: string; codigo: string; motivo: string }> = []
  for (const [workId, v] of vinculos) {
    for (const [fonte, x] of Object.entries(v.vinculos ?? {}) as Array<[string, Json]>) {
      if (typeof x.conclusao === "string" && x.conclusao.startsWith("provado errado")) provados.push({ workId, fonte, codigo: String(x.codigo), motivo: x.conclusao })
    }
  }
  return {
    provados,
    confirmados: provados.filter((p) =>
      revisados.some((c) => p.workId.startsWith(c.obra) && c.fonte === p.fonte && String(c.codigo) === p.codigo && String(c.decisao).startsWith("confirmado")),
    ),
  }
}
