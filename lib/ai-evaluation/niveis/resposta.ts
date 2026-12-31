// Validação e interpretação da resposta dos Níveis.
//
// A validação é a do executor que validou a versão única (`teste-medium/executar-vu.ts`, `conferir`/`conferirNiveis`),
// portada com as MESMAS mensagens de problema, para que um registro novo se compare direto com os LEDGER dos testes.
// Duas conferências a mais, que o executor não fazia e que a interpretação precisa (nenhuma resposta dos testes as
// dispara; medido por scripts/niveis/conferir-offline.ts):
//   · a ferramenta chamada tem de ser `registrar_atributos`;
//   · `versao_normal` traz `baixa_confianca` booleano e `justificativa` (o executor só conferia o nível).
//
// A interpretação é a do extrator dos testes (`teste-medium/extrair-niveis-medium.py`):
//   · Opinião e Arte saem das LISTAS de ids (`elogio`, `critica`), pelas regras n_op/n_arte; quando a lista falta, vale o
//     nível escrito pela IA. O nível escrito pela IA fica guardado ao lado.
//   · Conteúdo Adulto com duas versões: `nivel` é o da versão adulta e `versao_normal` o da normal.
// Nada é completado: atributo ausente ou fora da lista torna a resposta inválida, e a obra fica sem Níveis.
//
// 🔴 Convenção das listas (decisão da curadora, 31/12/2026): os campos EXTRAS de um atributo (as listas de reviews e, na
// Protagonista Marcante, o nome) podem faltar sem recusar a resposta — vale o nível escrito pela IA. Era só da Arte (a
// "convenção da Arte" de dezembro); passou a valer para Protagonista Marcante e Opinião sobre a protagonista porque a
// omissão é o padrão da IA quando quase não há evidência sobre a protagonista ("Divide a condução", baixa confiança): 22
// das 26 recusas da 1ª passada nas 378 obras pagas foram isso, e recusar deixava a obra fora do ranking sem nada a
// corrigir. Nenhum campo é completado: o que falta fica faltando nos extras. O nome gravado da situação continua
// `valida_convencao_arte` (o CHECK da migration 233 só aceita essa palavra); quais listas faltaram está em `problemas`.

import { NIVEIS_ATRIBUTOS, niveisAtributo } from "@/lib/ai-evaluation/niveis/atributos"
import type { NiveisAtributo } from "@/lib/ai-evaluation/niveis/atributos"
import { NIVEIS_FERRAMENTA, NIVEIS_FERRAMENTA_NOME } from "@/lib/ai-evaluation/niveis/config"

/**
 * Problemas que a convenção das listas aceita: um campo extra faltando, ou uma lista extra que não é lista. DERIVADOS
 * dos extras de cada atributo (os da ferramenta congelada: Protagonista Marcante, Opinião sobre a protagonista e Arte),
 * nunca escritos à mão. Os da Arte são os mesmos de `CONV_OK` do extrator dos testes.
 */
export const NIVEIS_PROBLEMAS_DA_CONVENCAO_DAS_LISTAS: ReadonlySet<string> = new Set(
  NIVEIS_ATRIBUTOS.flatMap((a) => {
    const props = NIVEIS_FERRAMENTA.input_schema.properties[a.campo]?.properties ?? {}
    return a.extras.flatMap((e) => [`${a.campo}: faltou ${e}`, ...(props[e]?.type === "array" ? [`${a.campo}.${e}: não é lista`] : [])])
  }),
)

type Json = Record<string, unknown>
const ehObjeto = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x)

/** `conferirNiveis` + `conferir` do executor, sobre o `input` do tool_use. */
export function conferirEntradaDaFerramenta(input: unknown, opts: { duasVersoes: boolean }): string[] {
  const problemas: string[] = []
  const obj = ehObjeto(input) ? input : null
  if (typeof obj?.resumo !== "string" || !obj.resumo.trim()) problemas.push("resumo vazio")
  const props = NIVEIS_FERRAMENTA.input_schema.properties
  for (const [slug, def] of Object.entries(props)) {
    if (slug === "resumo") continue
    const a = obj?.[slug]
    if (!a || typeof a !== "object") {
      problemas.push(`${slug}: ausente`)
      continue
    }
    const at = a as Json
    const enumNivel = def.properties?.nivel?.enum ?? []
    if (!enumNivel.includes(at.nivel as string)) problemas.push(`${slug}: nível fora da lista (${String(at.nivel)})`)
    if (typeof at.baixa_confianca !== "boolean") problemas.push(`${slug}: baixa_confianca não é booleano`)
    if (typeof at.justificativa !== "string" || !at.justificativa.trim()) problemas.push(`${slug}: sem justificativa`)
    for (const campo of def.required ?? []) if (!(campo in at)) problemas.push(`${slug}: faltou ${campo}`)
    for (const [k, d] of Object.entries(def.properties ?? {})) {
      if (d.type !== "array" || !(k in at)) continue
      const v = at[k]
      if (!Array.isArray(v)) {
        problemas.push(`${slug}.${k}: não é lista`)
        continue
      }
      for (const x of v) {
        if (d.items?.pattern && !new RegExp(d.items.pattern).test(String(x))) problemas.push(`${slug}.${k}: id fora do padrão (${String(x)})`)
        if (d.items?.enum && !d.items.enum.includes(x as string)) problemas.push(`${slug}.${k}: valor fora da lista (${String(x)})`)
      }
    }
  }
  const ca = props.conteudo_adulto
  if (ca) {
    const vn = ehObjeto(obj?.conteudo_adulto) ? (obj!.conteudo_adulto as Json).versao_normal : undefined
    const enumVn = ca.properties?.versao_normal?.properties?.nivel?.enum ?? []
    if (opts.duasVersoes && !vn) problemas.push("conteudo_adulto: obra com duas versões sem versao_normal")
    if (opts.duasVersoes && vn && !enumVn.includes((vn as Json).nivel as string)) problemas.push("versao_normal: nível fora da lista")
    if (!opts.duasVersoes && vn) problemas.push("conteudo_adulto: versao_normal numa obra sem duas versões")
    // a mais que o executor: a interpretação guarda baixa confiança e justificativa da versão normal
    if (opts.duasVersoes && ehObjeto(vn)) {
      if (typeof vn.baixa_confianca !== "boolean") problemas.push("versao_normal: baixa_confianca não é booleano")
      if (typeof vn.justificativa !== "string" || !vn.justificativa.trim()) problemas.push("versao_normal: sem justificativa")
    }
  }
  return problemas
}

/** A mensagem devolvida pela API (só os campos usados). */
export interface MensagemDaApi {
  content: Array<{ type: string; name?: string; input?: unknown }>
  stop_reason?: string | null
  stop_details?: { category?: string } | null
  model?: string
  usage?: Record<string, number | null | undefined>
}

export type ResultadoDoPedido =
  | { tipo: "succeeded"; mensagem: MensagemDaApi }
  | { tipo: "errored" | "canceled" | "expired"; erro?: unknown }

export interface ConferenciaDaResposta {
  /** Todos os problemas, com as mensagens do executor dos testes. */
  problemas: string[]
  /** `valida` = sem problema; `valida_convencao_arte` = só listas extras faltando (Protagonista, Opinião ou Arte; vale o nível da IA). */
  situacao: "valida" | "valida_convencao_arte" | "invalida"
  /** O `input` do tool_use (nunca alterado), ou null. */
  entrada: Json | null
}

/** Confere um resultado do lote (ou de uma chamada direta) inteiro: resultado, tool_use, corte e recusa. */
export function conferirResultado(resultado: ResultadoDoPedido, opts: { duasVersoes: boolean }): ConferenciaDaResposta {
  if (resultado.tipo !== "succeeded") {
    const erro = "erro" in resultado ? JSON.stringify(resultado.erro ?? "").slice(0, 300) : ""
    return { problemas: [`lote:${resultado.tipo} ${erro}`], situacao: "invalida", entrada: null }
  }
  const msg = resultado.mensagem
  const tus = (msg.content ?? []).filter((x) => x.type === "tool_use")
  const problemas: string[] = []
  const entrada = ehObjeto(tus[0]?.input) ? (tus[0].input as Json) : null
  if (!tus.length) problemas.push("sem tool_use")
  else problemas.push(...conferirEntradaDaFerramenta(tus[0].input, opts))
  if (tus.length > 1) problemas.push(`ferramenta chamada ${tus.length} vezes`)
  if (tus.length && tus[0].name !== NIVEIS_FERRAMENTA_NOME) problemas.push(`ferramenta errada (${String(tus[0].name)})`)
  if (msg.stop_reason === "max_tokens") problemas.push("cortada em max_tokens")
  if (msg.stop_reason === "refusal") problemas.push(`recusa (${msg.stop_details?.category ?? "?"})`)
  return { problemas, situacao: situacaoDe(problemas), entrada }
}

export function situacaoDe(problemas: readonly string[]): ConferenciaDaResposta["situacao"] {
  if (!problemas.length) return "valida"
  return problemas.every((p) => NIVEIS_PROBLEMAS_DA_CONVENCAO_DAS_LISTAS.has(p)) ? "valida_convencao_arte" : "invalida"
}

// ── Interpretação ──────────────────────────────────────────────────────────────────────────────────────────

/** Opinião pelas listas (n_op do extrator). */
export function opiniaoPelasListas(elogios: number, criticas: number): "Criticada" | "Sem consenso" | "Elogiada" {
  if (criticas >= 2 && criticas > elogios) return "Criticada"
  if (elogios >= 2 && elogios > criticas) return "Elogiada"
  return "Sem consenso"
}

/** Arte pelas listas (n_arte do extrator; a mesma tabela do sistema, seção 15). */
export function artePelasListas(elogios: number, criticas: number): "Fraca" | "Ok" | "Boa" | "Muito boa" {
  if (criticas >= 2 && criticas > elogios) return "Fraca"
  if (elogios >= 2 && criticas <= elogios / 2) return "Muito boa"
  return elogios >= 2 ? "Boa" : "Ok"
}

export interface NivelInterpretado {
  campo: string
  nivel: string
  /** Posição do nível na tabela (0 = o primeiro). Só nos ordenados; nas categorias, null. */
  ordem: number | null
  baixaConfianca: boolean
  justificativa: string
  /** Opinião e Arte: de onde veio `nivel`. Nos outros, sempre "ia". */
  origem: "ia" | "listas" | "ia_sem_lista"
  /** O nível que a IA escreveu (difere de `nivel` só quando as listas decidem). */
  nivelDaIa: string
  /** Campos extras da ferramenta (listas de ids, protagonista, motivos), sem alteração. */
  extras: Json
}

export interface NiveisInterpretados {
  resumo: string
  atributos: Record<string, NivelInterpretado>
  /** Só em obra com duas versões: o Conteúdo Adulto da versão normal. */
  conteudoAdultoVersaoNormal: { nivel: string; ordem: number; baixaConfianca: boolean; justificativa: string } | null
  /** Atributos marcados com baixa confiança (o aviso de incerteza vai por atributo). */
  comBaixaConfianca: string[]
}

const ordemNo = (a: NiveisAtributo, nivel: string): number | null => (a.tipo === "ordenado" ? a.niveis.indexOf(nivel) : null)

/**
 * Interpreta uma resposta JÁ conferida como válida. Lança se receber uma inválida: interpretar uma resposta com problema
 * seria completar o que faltou, que é exatamente o que esta régua proíbe.
 */
export function interpretarNiveis(conf: ConferenciaDaResposta, opts: { duasVersoes: boolean }): NiveisInterpretados {
  if (conf.situacao === "invalida" || !conf.entrada) throw new Error(`resposta inválida não se interpreta: ${conf.problemas.join("; ")}`)
  const r = conf.entrada
  const atributos: Record<string, NivelInterpretado> = {}
  for (const a of NIVEIS_ATRIBUTOS) {
    const x = r[a.campo] as Json
    const nivelDaIa = String(x.nivel)
    let nivel = nivelDaIa
    let origem: NivelInterpretado["origem"] = "ia"
    if (a.campo === "opiniao_protagonista" || a.campo === "arte") {
      if (Array.isArray(x.elogio) && Array.isArray(x.critica)) {
        const el = new Set(x.elogio).size
        const cr = new Set(x.critica).size
        nivel = a.campo === "arte" ? artePelasListas(el, cr) : opiniaoPelasListas(el, cr)
        origem = "listas"
      } else origem = "ia_sem_lista"
    }
    if (!a.niveis.includes(nivel)) throw new Error(`${a.campo}: nível fora da lista depois da interpretação (${nivel})`)
    const extras: Json = {}
    for (const k of Object.keys(x)) if (!["nivel", "baixa_confianca", "justificativa", "versao_normal"].includes(k)) extras[k] = x[k]
    atributos[a.campo] = {
      campo: a.campo,
      nivel,
      ordem: ordemNo(a, nivel),
      baixaConfianca: x.baixa_confianca === true,
      justificativa: String(x.justificativa),
      origem,
      nivelDaIa,
      extras,
    }
  }
  let normal: NiveisInterpretados["conteudoAdultoVersaoNormal"] = null
  if (opts.duasVersoes) {
    const vn = (r.conteudo_adulto as Json).versao_normal as Json
    const ca = niveisAtributo("conteudo_adulto")
    normal = { nivel: String(vn.nivel), ordem: ca.niveis.indexOf(String(vn.nivel)), baixaConfianca: vn.baixa_confianca === true, justificativa: String(vn.justificativa) }
  }
  return {
    resumo: String(r.resumo),
    atributos,
    conteudoAdultoVersaoNormal: normal,
    comBaixaConfianca: Object.values(atributos).filter((a) => a.baixaConfianca).map((a) => a.campo),
  }
}

/**
 * Dono único do "nível → número" (plano da versão única, §1): os ordenados viram 0–10 em degraus iguais
 * (posição ÷ (nº de níveis − 1) × 10); as categorias não têm número.
 */
export function nivelEmDegraus(campo: string, nivel: string): number | null {
  const a = niveisAtributo(campo)
  if (a.tipo === "categoria") return null
  const i = a.niveis.indexOf(nivel)
  if (i < 0) throw new Error(`${campo}: nível fora da lista (${nivel})`)
  return (i / (a.niveis.length - 1)) * 10
}
