/**
 * Partes PURAS de `scripts/incorporar-revisao-de-notas.ts`: o que a revisão das notas pessoais (a ferramenta local de
 * dezembro de 2026, exportação no formato 3) grava em cada obra, e o que vira conflito. Testadas sem banco
 * (`tests/unit/scripts/incorporar-revisao-de-notas.test.ts`).
 *
 * As regras são as do app, importadas, nunca reescritas: a nota é `computeTasteUserScore` (as 7 categorias e o Final,
 * quando avaliado), o Final passa por `endingAllowedOnSave` (só em obra que terminou de lançar e que a pessoa terminou
 * de ler; o já dado fica) e a nota só muda com a leitura liberada (`canRateReadingState`), como no escritor do estado.
 */
import { TASTE_SCORE_KEYS, computeTasteUserScore } from "@/server/queries/pilot-taste"
import type { TasteScoreKey } from "@/server/queries/pilot-taste"
import { endingAllowedOnSave, endingStatus } from "@/lib/ratings/ending-on-reread"
import { canRateReadingState } from "@/lib/reading-gate"

export const FORMATO_DA_EXPORTACAO = "satoria-revisao-notas/3"
export const REGRA_DA_NOTA = "media_das_7_e_do_final_quando_avaliado"
/** As estrelas que a tela grava (`savePilotTaste` recusa qualquer outra). */
export const ESTRELAS_VALIDAS = new Set<number>([2, 4, 6.5, 8, 10])
const FINAL: TasteScoreKey = "like_ending_score"

export type Estrelas = Record<TasteScoreKey, number | null>

/** O que o script lê de cada obra da exportação. */
export interface ObraExportada {
  id: string
  titulo: string
  /** A nota que a ferramenta leu no SatorIA (18/12), ao lado da qual a revisão foi feita. */
  nota_no_satoria: number | null
  decisao: "confirmada" | "nova_nota" | "sem_confianca" | null
  nota_revisada: number | null
  fonte_da_nota_revisada: "nota_atual" | "direta" | "categorias" | null
  categorias_revisadas: { estrelas: Estrelas; final_nao_se_aplica: boolean } | null
  /** A referência de 17/12: as estrelas que estavam no SatorIA quando a revisão começou. */
  categorias_originais: { estrelas: Estrelas; final_nao_se_aplica: boolean }
}

/** O estado de HOJE no SatorIA, lido pelo script. `estrelas: null` = a obra não tem linha de categorias. */
export interface EstadoAtual {
  estrelas: Estrelas | null
  finalNaoSeAplica: boolean
  nota: number | null
  statusPessoalId: number | null
  capitulosLidos: number | null
  capitulosTotal: number | null
  publicacaoId: number | null
}

export interface Mudanca {
  chave: TasteScoreKey | "final_nao_se_aplica"
  antes: number | boolean | null
  depois: number | boolean | null
}

export type Desfecho =
  | { tipo: "nada"; motivo: string }
  | { tipo: "fora"; motivo: string }
  | { tipo: "conflito"; motivo: string }
  | {
      tipo: "gravar"
      estrelas: Estrelas
      finalNaoSeAplica: boolean
      mudancas: Mudanca[]
      notaAntes: number | null
      /** A nota que vai valer: a das categorias revisadas, ou a direta decidida (categorias incompletas). */
      notaDepois: number | null
      /** `false`: a nota fica como está, porque a leitura não está liberada (o escritor do app também não a muda). */
      notaMuda: boolean
      origemDaNota: "categorias" | "direta"
    }

const VAZIAS = Object.fromEntries(TASTE_SCORE_KEYS.map((k) => [k, null])) as Estrelas
const num = (v: unknown): number | null => (v == null ? null : Number(v))
export const normalizarEstrelas = (e: Partial<Record<string, unknown>> | null | undefined): Estrelas =>
  Object.fromEntries(TASTE_SCORE_KEYS.map((k) => [k, num(e?.[k])])) as Estrelas

function diferencas(antes: Estrelas, naAntes: boolean, depois: Estrelas, naDepois: boolean): Mudanca[] {
  const m: Mudanca[] = TASTE_SCORE_KEYS.filter((k) => antes[k] !== depois[k]).map((k) => ({ chave: k, antes: antes[k], depois: depois[k] }))
  if (naAntes !== naDepois) m.push({ chave: "final_nao_se_aplica", antes: naAntes, depois: naDepois })
  return m
}

/** O desfecho de UMA obra. A ordem das regras é a ordem das proteções do plano (PLANO-INCORPORACAO.md). */
export function planejarObra(obra: ObraExportada, hoje: EstadoAtual): Desfecho {
  const ref = normalizarEstrelas(obra.categorias_originais.estrelas)
  const refNa = !!obra.categorias_originais.final_nao_se_aplica
  const atuais = hoje.estrelas ?? VAZIAS

  // 1. Mudança dos dois lados: o SatorIA não pode ter mudado desde a referência da revisão.
  const mexidas = diferencas(ref, refNa, atuais, hoje.finalNaoSeAplica)
  if (mexidas.length > 0) {
    return { tipo: "conflito", motivo: `categorias mudaram no SatorIA depois de 17/12 (${mexidas.map((m) => `${m.chave} ${m.antes} → ${m.depois}`).join(", ")})` }
  }
  if (hoje.nota !== obra.nota_no_satoria) {
    return { tipo: "conflito", motivo: `nota mudou no SatorIA depois da leitura de 18/12 (${obra.nota_no_satoria ?? "sem nota"} → ${hoje.nota ?? "sem nota"})` }
  }

  // 2. A decisão da nota geral.
  if (obra.decisao === "sem_confianca") return { tipo: "fora", motivo: "não consigo avaliar com confiança: nada gravado, fora da referência" }

  const rev = obra.categorias_revisadas ? normalizarEstrelas(obra.categorias_revisadas.estrelas) : ref
  const revNa = obra.categorias_revisadas ? !!obra.categorias_revisadas.final_nao_se_aplica : refNa
  const invalidas = TASTE_SCORE_KEYS.filter((k) => rev[k] != null && !ESTRELAS_VALIDAS.has(rev[k] as number))
  if (invalidas.length > 0) return { tipo: "conflito", motivo: `estrela fora da escala em ${invalidas.join(", ")}` }

  const pelasCategorias = computeTasteUserScore(rev)
  const direta = obra.decisao === "nova_nota" && obra.fonte_da_nota_revisada === "direta" ? obra.nota_revisada : null
  if (direta != null && pelasCategorias != null) {
    return { tipo: "conflito", motivo: `nota direta ${direta} com as 7 categorias completas (${pelasCategorias}): no SatorIA as categorias valem mais` }
  }

  // 3. O Final pela regra do app, com os status de HOJE (o servidor confere o mesmo).
  const status = endingStatus(hoje.publicacaoId, hoje.statusPessoalId)
  const permitido = endingAllowedOnSave({ ...status, stored: atuais[FINAL], incoming: rev[FINAL] })
  if (permitido !== rev[FINAL]) {
    return { tipo: "conflito", motivo: `Final ${rev[FINAL]} fora da regra (${status.released ? "a obra não está lida até o fim" : "a obra não terminou de lançar"}); no SatorIA está ${atuais[FINAL] ?? "vazio"}` }
  }

  const mudancas = diferencas(atuais, hoje.finalNaoSeAplica, rev, revNa)
  if (direta == null && pelasCategorias == null && mudancas.length > 0) {
    return { tipo: "conflito", motivo: "categorias revisadas incompletas: a nota não sairia delas" }
  }
  if (mudancas.length === 0 && direta == null) return { tipo: "nada", motivo: "estrelas iguais às do SatorIA" }

  const notaDepois = direta ?? pelasCategorias
  const liberada = canRateReadingState({ personalStatus: hoje.statusPessoalId, chaptersRead: hoje.capitulosLidos, totalChapters: hoje.capitulosTotal })
  return {
    tipo: "gravar",
    estrelas: rev,
    finalNaoSeAplica: revNa,
    mudancas,
    notaAntes: hoje.nota,
    notaDepois,
    notaMuda: liberada && notaDepois !== hoje.nota,
    origemDaNota: direta != null ? "direta" : "categorias",
  }
}

export interface Argumentos {
  arquivo: string
  plano: string | null
  modo: "ensaio" | "copiar" | "executar"
}

const OPCOES_SEM_VALOR = new Set(["execute", "copiar"])
const OPCOES_COM_VALOR = new Set(["arquivo", "plano"])

/**
 * A linha de comando, lida sem tolerância: gravar exige a opção EXATA. `--execute` e `--copiar` só sem valor
 * (`--execute=false` gravava, porque bastava a chave existir); `--arquivo=` e `--plano=` só com valor; chave
 * desconhecida (`--executar`, `—execute`) ou repetida é recusada em vez de cair no ensaio calada; e `--execute` com
 * `--copiar` é contradição (`--copiar` para depois da cópia). Sem opção de modo, ensaio.
 */
export function lerArgumentos(argv: string[]): { ok: true; args: Argumentos } | { ok: false; erro: string } {
  const recusa = (erro: string) => ({ ok: false as const, erro })
  const vistas = new Map<string, string | undefined>()
  for (const a of argv) {
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(a)
    if (!m) return recusa(`argumento não reconhecido: ${a}`)
    const [, chave, valor] = m
    if (!OPCOES_SEM_VALOR.has(chave) && !OPCOES_COM_VALOR.has(chave)) return recusa(`opção desconhecida: --${chave}`)
    if (vistas.has(chave)) return recusa(`--${chave} repetido`)
    if (OPCOES_SEM_VALOR.has(chave) && valor !== undefined) return recusa(`--${chave} não aceita valor (recebido ${a}): use só --${chave}`)
    if (OPCOES_COM_VALOR.has(chave) && !valor) return recusa(`--${chave} precisa de valor: --${chave}=<caminho>`)
    vistas.set(chave, valor)
  }
  if (vistas.has("execute") && vistas.has("copiar")) return recusa("--execute e --copiar juntos: --copiar grava só a cópia e para; escolha um")
  const arquivo = vistas.get("arquivo")
  if (!arquivo) return recusa("faltou --arquivo=<exportação da ferramenta, formato 3>")
  const modo = vistas.has("execute") ? "executar" : vistas.has("copiar") ? "copiar" : "ensaio"
  return { ok: true, args: { arquivo, plano: vistas.get("plano") ?? null, modo } }
}

/**
 * A última mensagem do `--execute`, depois de gravar e conferir. Falhar ao marcar o recálculo não desfaz a
 * incorporação: sai com 3 e diz que falta SÓ o recálculo, para ninguém repetir o que já está gravado.
 */
export function fechamentoDaExecucao(obras: number, notas: number, erroDoRecalculo: string | null): { codigo: 0 | 3; texto: string } {
  const feito = `${obras} obras incorporadas e conferidas (${notas} notas mudaram)`
  if (erroDoRecalculo == null) return { codigo: 0, texto: `✓ ${feito}; recálculo marcado.` }
  return {
    codigo: 3,
    texto: [
      `🔴 ${feito}, mas o recálculo NÃO foi marcado: touch_recalc_pending falhou (${erroDoRecalculo}).`,
      "   As notas já estão gravadas e conferidas: não repita a incorporação.",
      "   Falta só o recálculo: rode `npm run recalc:scores:cloud` (US$0).",
    ].join("\n"),
  }
}

/** Confere a exportação antes de qualquer leitura do banco. Devolve os problemas; vazio = pode seguir. */
export function conferirExportacao(j: { formato?: unknown; regras?: { regra?: unknown }; obras?: unknown }): string[] {
  const erros: string[] = []
  if (j.formato !== FORMATO_DA_EXPORTACAO) erros.push(`formato ${String(j.formato)} (esperado ${FORMATO_DA_EXPORTACAO})`)
  if (j.regras?.regra !== REGRA_DA_NOTA) erros.push(`regra da nota ${String(j.regras?.regra)} (esperada ${REGRA_DA_NOTA})`)
  if (!Array.isArray(j.obras) || j.obras.length === 0) erros.push("sem obras")
  else {
    const ids = (j.obras as { id?: unknown }[]).map((o) => o.id)
    if (new Set(ids).size !== ids.length) erros.push("obra repetida")
  }
  return erros
}
