/**
 * NÍVEIS · as travas do piloto (troca/PROXIMA-FASE.md, 27/12/2026) e a escolha do próximo sublote sob o teto rígido.
 *
 * As travas são as MESMAS de antes (limites e tipos conhecidos inalterados); o que mudou em 30/12/2026, com aprovação da
 * curadora, é QUANDO elas são conferidas: depois de cada sublote concluído e antes de qualquer envio novo, não só no fim.
 * Duas regras de leitura parcial:
 *   · pedido EXPIRADO ou CANCELADO não é resposta do modelo: fica fora das travas (e fora do reenvio automático);
 *   · "inválidas > 15%" só vale a partir de 20 obras concluídas — com menos, uma inválida já passaria do limite.
 *
 * 🔴 30/12/2026, decisão da curadora (registro em DECISAO-TRAVA-DUAS-VERSOES-2026-12-30.md da auditoria): a trava
 * "duas versões sem versao_normal > 5%" deixou de ser conferida no meio e no fim da 1ª passada. Ela é conferida UMA vez,
 * no fim do piloto, DEPOIS do reenvio único das inválidas, contando só as obras que o reenvio não recuperou
 * (`duasVersoesDepoisDoReenvio`). O limite (5%) e a contagem da 1ª passada não mudaram. Motivo: o piloto tem 11 obras com
 * duas versões, então uma omissão já passa do limite, e o reenvio único que o plano prevê nunca chegava a rodar.
 */
import { situacaoDe } from "./resposta"

export const NIVEIS_TRAVAS = { invalidasMax: 0.15, custoPorObraMax: 0.08, duasVersoesSemNormalMax: 0.05 } as const
/** A partir de quantas obras concluídas a trava de inválidas passa a valer na conferência parcial. */
export const NIVEIS_TRAVA_INVALIDAS_A_PARTIR_DE = 20
/** Sublotes de até 10 obras (aprovado em 30/12/2026); vários podem estar em andamento ao mesmo tempo. */
export const NIVEIS_TAMANHO_DO_SUBLOTE = 10

/** Tipos de problema já vistos nos testes pagos. Qualquer outro dispara a trava "tipo de problema novo". */
export const NIVEIS_TIPOS_CONHECIDOS: readonly RegExp[] = [
  /: ausente$/, /: nível fora da lista/, /: baixa_confianca não é booleano$/, /: sem justificativa$/, /: faltou /, /: não é lista$/, /: id fora do padrão/, /: valor fora da lista/,
  /^resumo vazio$/, /^sem tool_use$/, /^cortada em max_tokens$/, /^conteudo_adulto: obra com duas versões sem versao_normal$/, /^versao_normal: nível fora da lista$/, /^ferramenta chamada \d+ vezes$/, /^lote:/,
]

export const NIVEIS_PROBLEMA_SEM_NORMAL = "conteudo_adulto: obra com duas versões sem versao_normal"

export interface ItemDaTrava {
  resultado: string
  problemas: string[]
  custoUsd: number
  duasVersoes: boolean
}

/** Resultado do lote que NÃO é resposta do modelo (não entra nas travas nem no reenvio automático). */
export const naoProcessado = (resultado: string) => resultado === "expired" || resultado === "canceled"

/**
 * Motivos para PARAR (lista vazia = pode seguir). `parcial`: conferência no meio da parte, depois de um sublote.
 * Sem item processado, a conferência final acusa (a parte não produziu nada); a parcial não.
 */
export function travasDoPiloto(itens: readonly ItemDaTrava[], opts: { parcial: boolean; duasVersoesDepoisDoReenvio?: boolean }): string[] {
  const xs = itens.filter((x) => !naoProcessado(x.resultado))
  const n = xs.length
  if (!n) return opts.parcial ? [] : ["parte anterior sem itens"]
  const motivos: string[] = []
  const inv = xs.filter((x) => situacaoDe(x.problemas) === "invalida").length
  if ((!opts.parcial || n >= NIVEIS_TRAVA_INVALIDAS_A_PARTIR_DE) && inv / n > NIVEIS_TRAVAS.invalidasMax) motivos.push(`inválidas ${inv}/${n} > ${NIVEIS_TRAVAS.invalidasMax * 100}%`)
  const custo = xs.reduce((s, x) => s + x.custoUsd, 0) / n
  if (custo > NIVEIS_TRAVAS.custoPorObraMax) motivos.push(`custo por obra US$${custo.toFixed(4)} > US$${NIVEIS_TRAVAS.custoPorObraMax}`)
  const duas = xs.filter((x) => x.duasVersoes)
  const semNormal = duas.filter((x) => x.problemas.includes(NIVEIS_PROBLEMA_SEM_NORMAL)).length
  if (!opts.duasVersoesDepoisDoReenvio && duas.length && semNormal / duas.length > NIVEIS_TRAVAS.duasVersoesSemNormalMax) motivos.push(`duas versões sem versao_normal ${semNormal}/${duas.length} > ${NIVEIS_TRAVAS.duasVersoesSemNormalMax * 100}%`)
  const novos = [...new Set(xs.flatMap((x) => x.problemas).filter((p) => !NIVEIS_TIPOS_CONHECIDOS.some((re) => re.test(p))))]
  if (novos.length) motivos.push(`tipo de problema novo (${novos.length})`)
  return motivos
}

/**
 * Quantos dos próximos pedidos podem sair AGORA num sublote novo: o gasto real já medido + os máximos garantidos de TODOS os
 * sublotes em andamento + os máximos do novo ≤ teto, com no máximo `tamanhoMax` pedidos. 0 = esperar (ou parar, se nada
 * estiver em andamento).
 */
export function proximoSublote(a: { maximosDosProximos: readonly number[]; gastoRealUsd: number; reservadoEmAndamentoUsd: number; tetoUsd: number; tamanhoMax: number }): number {
  let soma = a.gastoRealUsd + a.reservadoEmAndamentoUsd
  let n = 0
  for (const m of a.maximosDosProximos) {
    if (n >= a.tamanhoMax || soma + m > a.tetoUsd) break
    soma += m
    n += 1
  }
  return n
}

/** Item com a obra (para casar a 1ª passada com o reenvio, cujo customId leva "-re"). */
export interface ItemComObra extends ItemDaTrava {
  workId: string
}

/**
 * A resposta do REENVIO recuperou a versão normal? Só conta como recuperada uma resposta concluída, com a ferramenta chamada,
 * Conteúdo Adulto presente e nenhum problema na versão normal. Uma resposta sem ferramenta, cortada ou com erro de lote não
 * tem como trazer o campo: não recupera.
 */
export function reenvioTrouxeVersaoNormal(x: ItemDaTrava): boolean {
  if (x.resultado !== "succeeded") return false
  return !x.problemas.some((p) => p === NIVEIS_PROBLEMA_SEM_NORMAL || p === "sem tool_use" || p === "conteudo_adulto: ausente" || p === "cortada em max_tokens" || p.startsWith("versao_normal:") || p.startsWith("lote:") || p.startsWith("ferramenta errada") || p.startsWith("recusa"))
}

export interface ResultadoDuasVersoes {
  obras: number
  /** 1ª passada: a mesma contagem da trava de antes (problema "sem versao_normal"). */
  antes: number
  recuperadas: number
  /** Sem versao_normal na 1ª passada e sem recuperação no reenvio (não reenviada, ou o reenvio também não trouxe). */
  depois: number
  naoReenviadas: number
  motivo: string | null
}

/**
 * A trava das duas versões, no fim do piloto, depois do reenvio único (decisão de 30/12/2026): limite de 5% sobre as obras com
 * duas versões processadas, contando só as que continuam sem versao_normal. Expirado/cancelado não entra (como nas outras).
 */
export function duasVersoesDepoisDoReenvio(piloto: readonly ItemComObra[], reenvio: readonly ItemComObra[]): ResultadoDuasVersoes {
  const duas = piloto.filter((x) => !naoProcessado(x.resultado) && x.duasVersoes)
  const falharam = duas.filter((x) => x.problemas.includes(NIVEIS_PROBLEMA_SEM_NORMAL))
  let recuperadas = 0
  let naoReenviadas = 0
  for (const f of falharam) {
    const re = reenvio.filter((r) => r.workId === f.workId && !naoProcessado(r.resultado))
    if (!re.length) naoReenviadas += 1
    else if (re.some(reenvioTrouxeVersaoNormal)) recuperadas += 1
  }
  const depois = falharam.length - recuperadas
  const limite = NIVEIS_TRAVAS.duasVersoesSemNormalMax
  const motivo = duas.length && depois / duas.length > limite ? `duas versões sem versao_normal depois do reenvio único ${depois}/${duas.length} > ${limite * 100}%` : null
  return { obras: duas.length, antes: falharam.length, recuperadas, depois, naoReenviadas, motivo }
}

/** Taxas de falha antes e depois do reenvio único (registro do piloto; não são travas novas). */
export function taxasAntesEDepoisDoReenvio(piloto: readonly ItemComObra[], reenvio: readonly ItemComObra[]) {
  const xs = piloto.filter((x) => !naoProcessado(x.resultado))
  const invalidasAntes = xs.filter((x) => situacaoDe(x.problemas) === "invalida")
  const recuperada = (x: ItemComObra) => reenvio.some((r) => r.workId === x.workId && !naoProcessado(r.resultado) && situacaoDe(r.problemas) !== "invalida")
  const invalidasDepois = invalidasAntes.filter((x) => !recuperada(x))
  const dv = duasVersoesDepoisDoReenvio(piloto, reenvio)
  const pct = (a: number, b: number) => (b ? +((100 * a) / b).toFixed(1) : 0)
  return {
    obras: xs.length,
    invalidas: { antes: invalidasAntes.length, depois: invalidasDepois.length, antesPct: pct(invalidasAntes.length, xs.length), depoisPct: pct(invalidasDepois.length, xs.length), reenviadas: invalidasAntes.filter((x) => reenvio.some((r) => r.workId === x.workId)).length },
    semVersaoNormal: { obrasComDuasVersoes: dv.obras, antes: dv.antes, depois: dv.depois, antesPct: pct(dv.antes, dv.obras), depoisPct: pct(dv.depois, dv.obras), recuperadas: dv.recuperadas, naoReenviadas: dv.naoReenviadas },
  }
}

/** Partes do catálogo restante (as 786): cada uma exige autorização própria. */
export const NIVEIS_PARTES_DO_CATALOGO: readonly string[] = ["p2", "p3", "p4"]

/**
 * A projeção da fase inteira (gasto + 1,2 × plano ≤ teto da fase, hoje US$62, valor pendente de revisão) é TRAVA só no início
 * das etapas do catálogo restante: p2 em diante, e o reenvio delas. No piloto e no reenvio único dele ela é calculada,
 * mostrada e registrada, mas não interrompe: o piloto tem o próprio teto rígido (US$8). Decisão da curadora, 30/12/2026
 * (DECISAO-ORCAMENTO-PILOTO-E-FASE-2026-12-30.md).
 */
export function projecaoDaFaseETrava(parte: string, partesJaExistentes: readonly string[]): boolean {
  if (NIVEIS_PARTES_DO_CATALOGO.includes(parte)) return true
  if (parte === "reenvio") return partesJaExistentes.some((d) => NIVEIS_PARTES_DO_CATALOGO.includes(d))
  return false
}
