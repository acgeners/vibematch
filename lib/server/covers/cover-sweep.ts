/**
 * As DECISÕES da verificação semanal de capas (`scripts/capas-semanal.ts`), sem rede nem banco.
 *
 * Moram aqui, separadas do script, pelo mesmo motivo do `cover-liveness.ts`: o script roda `main()`
 * na importação, e são estas regras que decidem se uma capa sai do catálogo. Elas precisam de teste.
 *
 * | situação | o que acontece |
 * |---|---|
 * | a capa EXIBIDA não carrega (`morta` ou `bloqueada`) e há outra que carrega | a melhor das que carregam vira a principal |
 * | uma capa está `morta` (404/410) nesta rodada E na rodada anterior | sai de `work_covers` para `work_cover_archive`, marcada `automatico` |
 * | uma capa arquivada AUTOMATICAMENTE voltou a carregar | volta para `work_covers` |
 * | nenhuma capa da obra carrega | entra na lista de obras sem capa (curadoria: capa nova) |
 *
 * 🔴 `bloqueada` NUNCA arquiva: é o site recusando (Cloudflare, IP do Fly), e isso muda de um dia
 * para o outro — a Comix "morreu" em 08/2026 e voltou. Só troca qual capa é a principal.
 *
 * 🔴 `indeterminada` não decide nada e QUEBRA a sequência de `morta`: "não consegui perguntar" não
 * é "o link morreu" (em 17/08/2026, um DNS local fora do ar fez 98 capas boas parecerem mortas).
 *
 * 🔴 Capa arquivada pela CURADORIA nunca é tocada: só a marcada `automatico` volta sozinha.
 */
import { pickCoverUrls } from "@/lib/work-derived"
import { naoCarrega } from "./cover-liveness"
import type { EstadoDaCapa } from "./cover-liveness"

/**
 * Intervalo mínimo entre as duas rodadas que confirmam uma capa morta. O agente roda semanal; 5 dias
 * deixa folga para o Mac que acordou atrasado sem deixar duas execuções manuais no mesmo dia
 * contarem como "duas rodadas".
 */
export const DIAS_ENTRE_RODADAS = 5

/**
 * Acima desta fração de capas `morta` entre as sondadas, NADA é arquivado na rodada e o relatório
 * avisa.
 *
 * Morte em massa não é o comportamento de links: capa morre uma a uma, espalhada pelas fontes. O
 * caso que esta trava pega é sistêmico — a rota do proxy de imagens sumir num deploy, por exemplo,
 * faria TODA capa proxied responder 404 e parecer morta. Medido no ensaio de 03/12/2026: **74 de
 * 5.144 capas sondadas (1,4%)** estavam mortas de verdade, acumuladas ao longo de meses; uma quebra
 * do proxy passaria de 50%. 5% separa os dois com folga.
 *
 * ⚠️ Não é teto ABSOLUTO de propósito: um teto de 25 (a 1ª versão) travaria para sempre o acúmulo
 * legítimo de 74, que nunca cairia abaixo dele.
 */
export const FRACAO_MAXIMA_DE_MORTAS = 0.05

/** A rodada é suspeita demais para arquivar: morte em massa é a régua errando, não os links. */
export function arquivamentoSuspenso(mortas: number, sondadas: number): boolean {
  if (sondadas <= 0) return true
  return mortas / sondadas > FRACAO_MAXIMA_DE_MORTAS
}

export interface CapaDaObra {
  id: string
  url: string
  source: string
  isPrimary: boolean
  position: number
}

export interface CapaArquivada {
  workId: string
  url: string
  source: string | null
}

export interface CapaMorta {
  workId: string
  url: string
}

/** O que uma rodada anterior deixou registrado e esta rodada precisa ler. */
export interface RodadaRegistrada {
  geradoEm: string
  mortas: CapaMorta[]
}

/**
 * As capas da obra na ordem da tela. A ordem sai do `pickCoverUrls`, o mesmo dono que a UI usa:
 * reescrever "principal primeiro, depois `position`" aqui seria um 2º critério para o mesmo fato,
 * e a verificação repescaria por uma régua enquanto a tela mostra por outra.
 */
export function naOrdemDaTela(capas: CapaDaObra[]): CapaDaObra[] {
  const porUrl = new Map(capas.map((c) => [c.url, c]))
  return pickCoverUrls(capas.map((c) => ({ url: c.url, is_primary: c.isPrimary, position: c.position })))
    .map((u) => porUrl.get(u))
    .filter((c): c is CapaDaObra => c != null)
}

/**
 * A rodada que confirma esta: a mais recente com pelo menos `DIAS_ENTRE_RODADAS` de idade.
 * Rodada mais nova que isso não confirma nada (seria a mesma semana perguntada duas vezes).
 */
export function rodadaQueConfirma(rodadas: RodadaRegistrada[], agora: Date): RodadaRegistrada | null {
  const limite = agora.getTime() - DIAS_ENTRE_RODADAS * 24 * 60 * 60 * 1000
  const elegiveis = rodadas
    .filter((r) => {
      const t = Date.parse(r.geradoEm)
      return Number.isFinite(t) && t <= limite
    })
    .sort((a, b) => Date.parse(b.geradoEm) - Date.parse(a.geradoEm))
  return elegiveis[0] ?? null
}

const chave = (workId: string, url: string) => `${workId} ${url}`

/**
 * Pontuação para escolher a nova principal entre as capas que carregam.
 *
 * `scoreCover` é o dono da régua de qualidade (resolução ordena; compressão e proporção só
 * penalizam). Sem medida, −1: perde de qualquer capa medível. Cache do Google Imagens, −2: essas
 * URLs EXPIRAM, então promovê-la recriaria o defeito. Não é preferência de fonte (a ordem por fonte
 * foi medida e reprovada em 07/2026): `tbn` não é fonte, é proxy temporário de uma.
 */
export function pontuacaoParaEscolha(url: string, scoreMedido: number | null): number {
  if (scoreMedido != null) return scoreMedido
  let host = ""
  try {
    host = new URL(url).hostname
  } catch {
    /* URL inválida: sem medida */
  }
  return /(^|\.)encrypted-tbn\d*\.gstatic\.com$/.test(host) ? -2 : -1
}

/** A melhor candidata. No empate fica a primeira (a ordem da tela). */
export function melhorCandidata<T extends { pontuacao: number }>(candidatas: T[]): T | null {
  if (candidatas.length === 0) return null
  return candidatas.reduce((a, b) => (b.pontuacao > a.pontuacao ? b : a))
}

export interface SituacaoDaObra {
  /** Capa exibida hoje (a 1ª na ordem da tela). */
  exibida: CapaDaObra
  /** A exibida não carrega para o leitor. */
  exibidaNaoCarrega: boolean
  /** Capas que carregam, sem a exibida, na ordem da tela. */
  alternativasVivas: CapaDaObra[]
  /** Alguma capa ficou sem resposta: pode haver saída que a rede escondeu. */
  algumaIndeterminada: boolean
}

/** Como está a obra nesta rodada. `null` para obra sem capa cadastrada. */
export function situacaoDaObra(
  capas: CapaDaObra[],
  estado: (url: string) => EstadoDaCapa,
): SituacaoDaObra | null {
  const ordem = naOrdemDaTela(capas)
  if (ordem.length === 0) return null
  const [exibida, ...resto] = ordem
  return {
    exibida,
    exibidaNaoCarrega: naoCarrega(estado(exibida.url)),
    alternativasVivas: resto.filter((c) => estado(c.url) === "viva"),
    algumaIndeterminada: ordem.some((c) => estado(c.url) === "indeterminada"),
  }
}

/**
 * Nenhuma capa da obra carrega E todas responderam. Com alguma indeterminada, a obra NÃO entra:
 * anunciar "precisa de capa nova" quando a rede só não respondeu mandaria alguém caçar capa à toa.
 */
export function semCapaQueCarrega(s: SituacaoDaObra): boolean {
  return s.exibidaNaoCarrega && s.alternativasVivas.length === 0 && !s.algumaIndeterminada
}

/** As capas `morta` desta rodada — o que a rodada seguinte vai ler para confirmar. */
export function mortasDaRodada(
  porObra: Map<string, CapaDaObra[]>,
  estado: (url: string) => EstadoDaCapa,
): CapaMorta[] {
  const out: CapaMorta[] = []
  for (const [workId, capas] of porObra) {
    for (const c of capas) if (estado(c.url) === "morta") out.push({ workId, url: c.url })
  }
  return out
}

/**
 * Capas a arquivar: `morta` agora E `morta` na rodada que confirma. Sem rodada que confirma,
 * nenhuma — a primeira rodada só registra.
 */
export function capasAArquivar(args: {
  porObra: Map<string, CapaDaObra[]>
  estado: (url: string) => EstadoDaCapa
  confirmacao: RodadaRegistrada | null
}): Array<CapaDaObra & { workId: string }> {
  if (!args.confirmacao) return []
  const antes = new Set(args.confirmacao.mortas.map((m) => chave(m.workId, m.url)))
  const out: Array<CapaDaObra & { workId: string }> = []
  for (const [workId, capas] of args.porObra) {
    for (const c of capas) {
      if (args.estado(c.url) === "morta" && antes.has(chave(workId, c.url))) out.push({ ...c, workId })
    }
  }
  return out
}

/** Arquivadas AUTOMATICAMENTE que voltaram a carregar. Só `viva` volta: bloqueio não prova nada. */
export function capasARestaurar(
  arquivadasAuto: CapaArquivada[],
  estado: (url: string) => EstadoDaCapa,
): CapaArquivada[] {
  return arquivadasAuto.filter((a) => estado(a.url) === "viva")
}
