/**
 * O que os três importadores dos Níveis (avaliações, reviews, vínculos) compartilham: alvo declarado e conferido,
 * autorização presa ao plano revisado, nenhuma chave paga no processo, pré-conferência do esquema e a pasta de
 * recuperação (gravada ANTES de qualquer escrita).
 *
 * ALVO: NUVEM só com `--alvo=nuvem` e as credenciais da nuvem passadas por `--env-file`; o padrão de trabalho é o
 * stack LOCAL separado dos Níveis (127.0.0.1:55421). O alvo é DECLARADO e conferido contra a URL efetiva nas duas
 * direções, pelo mesmo predicado do app (`isLocalSupabaseUrl`, lib/db-target.ts) — a régua do recalc:scores.
 *
 * Fluxo de toda gravação:
 *   1. ensaio (padrão): lê o alvo, monta o PLANO e imprime o hash dele. Nada é gravado no banco.
 *   2. gravação: `--gravar --plano=<hash do ensaio> --autorizacao="<frase de quem autorizou>"`. O plano é refeito
 *      contra o banco NO MOMENTO; se o hash mudou (o banco andou), recusa — executa-se exatamente o que foi revisto.
 *   3. a pasta `.backups/niveis-importacao-<stamp>-<tipo>-<alvo>/` recebe PLANO.json e ANTES.json (o estado anterior
 *      de tudo que vai mudar) antes da 1ª escrita, e DEPOIS.json no fim (os ids gravados). `--desfazer=<pasta>`
 *      devolve o estado anterior, pelo mesmo fluxo de ensaio + autorização.
 */
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { createClient } from "@supabase/supabase-js"
import type { SupabaseClient } from "@supabase/supabase-js"
import { isLocalSupabaseUrl } from "@/lib/db-target"
import { NIVEIS_PROMPT_VERSION } from "@/lib/ai-evaluation/niveis/publico"
import { LEVEL_SCORING_CONTRACT } from "@/lib/calculations/scoring-contract"
// O dono da retenção de `.backups` é ÚNICO — ver scripts/lib/backups-retencao.mjs (família `niveis-importacao`).
import { BASE as BACKUPS_BASE, podar } from "../../lib/backups-retencao.mjs"

export type Alvo = "local" | "nuvem"
export const LOCAL_NIVEIS_URL = "http://127.0.0.1:55421"
export const FAMILIA_RECUPERACAO = "niveis-importacao"
export const PROIBIDO = /LACRADO|NAO-ABRIR|PROTEGIDO|SELAD|RESERVAD/i

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export const arg = (argv: readonly string[], k: string): string | null => {
  const a = argv.find((x) => x.startsWith(`--${k}=`))
  return a ? a.slice(k.length + 3) : null
}

/**
 * As pastas de fora do repositório vêm do ambiente, sem padrão: o material da avaliação (respostas, evidências) mora
 * na pasta da auditoria da máquina da curadoria, e os backups lidos (`manifest.json`), no `.backups` do checkout dela.
 */
function pastaDoAmbiente(nome: string, oQueE: string, env: Record<string, string | undefined>): string {
  const p = env[nome]
  if (!p) throw new Error(`defina ${nome}=<${oQueE}>`)
  if (!fs.existsSync(p)) throw new Error(`${nome}: a pasta não existe (${p})`)
  return p
}
export const pastaDaAuditoria = (env: Record<string, string | undefined> = process.env) => pastaDoAmbiente("NIVEIS_AUDITORIA", "pasta Auditoria", env)
export const pastaDosBackups = (env: Record<string, string | undefined> = process.env) => pastaDoAmbiente("NIVEIS_BACKUPS", "pasta .backups do checkout com os backups lidos", env)

/**
 * O alvo declarado tem de bater com a URL efetiva, nos dois sentidos. Sem `--alvo` recusa: um padrão aqui decidiria
 * sozinho em que banco gravar, que é o defeito que o recalc:scores já pagou.
 */
export function decidirAlvo(argv: readonly string[], env: Record<string, string | undefined>): { alvo: Alvo; url: string; key: string } {
  const alvo = arg(argv, "alvo")
  if (alvo !== "local" && alvo !== "nuvem") throw new Error("declare o alvo: --alvo=local (stack dos Níveis, 127.0.0.1:55421) ou --alvo=nuvem")
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  const key = env.SUPABASE_SERVICE_ROLE_KEY ?? ""
  if (!url || !key) throw new Error("faltam NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (passe o arquivo por --env-file)")
  if (alvo === "local") {
    if (url !== LOCAL_NIVEIS_URL) throw new Error(`--alvo=local, mas a URL é ${url} (esperado ${LOCAL_NIVEIS_URL})`)
  } else {
    if (isLocalSupabaseUrl(url)) throw new Error(`--alvo=nuvem, mas a URL é local (${url})`)
    if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) throw new Error(`--alvo=nuvem, mas a URL não é de um projeto Supabase (${url})`)
  }
  return { alvo, url, key }
}

/** Chaves de serviços pagos saem do processo: a importação não chama IA, nem por acidente de import. */
export const CHAVES_PAGAS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CLAUDE_API_KEY"] as const
export function semChavesPagas(env: Record<string, string | undefined> = process.env): void {
  for (const k of CHAVES_PAGAS) delete env[k]
}

export function cliente(url: string, key: string): SupabaseClient {
  return createClient(url, key, { auth: { persistSession: false } })
}

/** JSON estável (chaves ordenadas), para o hash do plano não depender da ordem de montagem. */
export function jsonEstavel(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonEstavel).join(",")}]`
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Json).sort().map((k) => `${JSON.stringify(k)}:${jsonEstavel((v as Json)[k])}`).join(",")}}`
  }
  return JSON.stringify(v ?? null)
}
export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex")
export const hashDoPlano = (plano: unknown) => sha256(jsonEstavel(plano))

/**
 * Gravar exige o hash do plano revisto e uma autorização escrita. Devolve `false` no ensaio (nada é gravado).
 * A frase de autorização vai para o ANTES.json: é o registro de quem autorizou e por quê.
 */
export function exigirAutorizacao(argv: readonly string[], planoSha: string): { gravar: boolean; autorizacao: string | null } {
  if (!argv.includes("--gravar")) return { gravar: false, autorizacao: null }
  const plano = arg(argv, "plano")
  if (!plano) throw new Error(`--gravar exige --plano=<hash do ensaio>. O plano de agora é ${planoSha}`)
  if (plano !== planoSha) throw new Error(`o plano mudou desde o ensaio (revisto ${plano.slice(0, 12)}…, agora ${planoSha.slice(0, 12)}…): rode o ensaio de novo e revise`)
  const autorizacao = (arg(argv, "autorizacao") ?? "").trim()
  if (autorizacao.split(/\s+/).filter(Boolean).length < 5) throw new Error('--gravar exige --autorizacao="<quem autorizou, quando e para quê>" (5 palavras ou mais)')
  return { gravar: true, autorizacao }
}

/** A migration 233 aplicada no alvo: tabelas, colunas, função e as duas listas do contrato. Recusa antes de ler mais. */
export async function preConferirEsquema(sb: SupabaseClient): Promise<Json> {
  const falhas: string[] = []
  for (const [t, col] of [["attribute_level_evaluations", "id"], ["work_attribute_levels", "evaluation_id"], ["works", "adult_by_level"]] as const) {
    const r = await sb.from(t).select(col, { count: "exact", head: true })
    if (r.error) falhas.push(`${t}.${col}: ${r.error.message}`)
  }
  const f = await sb.rpc("work_review_growth_levels", { work_ids: [] })
  if (f.error) falhas.push(`work_review_growth_levels: ${f.error.message}`)
  const c = await sb.from("canonical_contract").select("enforce, scoring_contracts, level_prompt_versions").eq("id", 1).maybeSingle()
  if (c.error) falhas.push(`canonical_contract: ${c.error.message}`)
  const contrato = (c.data ?? null) as Json | null
  if (contrato && !(contrato.level_prompt_versions ?? []).includes(NIVEIS_PROMPT_VERSION)) falhas.push(`canonical_contract.level_prompt_versions sem ${NIVEIS_PROMPT_VERSION}`)
  if (contrato && !(contrato.scoring_contracts ?? []).includes(LEVEL_SCORING_CONTRACT)) falhas.push(`canonical_contract.scoring_contracts sem ${LEVEL_SCORING_CONTRACT}`)
  if (falhas.length) throw new Error(`a migration 233 não está aplicada (ou incompleta) no alvo:\n  · ${falhas.join("\n  · ")}`)
  return { migration233: "aplicada", enforce: contrato?.enforce ?? null, levelPromptVersions: contrato?.level_prompt_versions, scoringContracts: contrato?.scoring_contracts }
}

/** Lê tudo de uma consulta em páginas de 1000, com ordem TOTAL (a régua do G-ORD). */
export async function lerTudo<T = Json>(montar: () => any, ordem: readonly string[]): Promise<T[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: T[] = []
  for (let de = 0; ; de += 1000) {
    let q = montar()
    for (const c of ordem) q = q.order(c, { ascending: true })
    const r = await q.range(de, de + 999)
    if (r.error) throw new Error(r.error.message)
    out.push(...(r.data as T[]))
    if (r.data.length < 1000) break
  }
  return out
}

/** Em blocos de `n` (o `.in()` do PostgREST tem teto de URL). */
export function blocos<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

/** Pasta de recuperação da família `niveis-importacao`. Poda antes (a régua de todos os escritores de staging). */
export function abrirPastaDeRecuperacao(tipo: string, alvo: Alvo, base: string = BACKUPS_BASE): string {
  podar("niveis-importacao", { base })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const pasta = path.join(base, `${FAMILIA_RECUPERACAO}-${stamp}-${tipo}-${alvo}`)
  if (PROIBIDO.test(pasta)) throw new Error(`pasta proibida: ${pasta}`)
  fs.mkdirSync(pasta, { recursive: true })
  return pasta
}
export function escreverJson(pasta: string, nome: string, conteudo: unknown): string {
  const p = path.join(pasta, nome)
  fs.writeFileSync(p, JSON.stringify(conteudo, null, 1))
  return p
}
export function lerJson(p: string): Json {
  if (PROIBIDO.test(p)) throw new Error(`caminho protegido recusado: ${p}`)
  return JSON.parse(fs.readFileSync(p, "utf8"))
}

/**
 * O registro do que JÁ foi gravado, regravado a cada passo (`completo: false` até o fim). Uma gravação interrompida no
 * meio deixa o DEPOIS.json com exatamente o que entrou, e o `--desfazer` desfaz só isso.
 */
export function registrarProgresso(pasta: string, depois: Json, completo: boolean): void {
  escreverJson(pasta, "DEPOIS.json", { ...depois, completo, registradoEm: new Date().toISOString() })
}

/** A pasta de `--desfazer` tem de ser desta família, do mesmo tipo e do mesmo alvo, com ANTES e DEPOIS. */
export function pastaParaDesfazer(argv: readonly string[], tipo: string, alvo: Alvo): { pasta: string; antes: Json; depois: Json } | null {
  const p = arg(argv, "desfazer")
  if (!p) return null
  const pasta = path.resolve(p)
  const nome = path.basename(pasta)
  if (!nome.startsWith(`${FAMILIA_RECUPERACAO}-`) || !nome.endsWith(`-${tipo}-${alvo}`)) {
    throw new Error(`--desfazer: ${nome} não é uma pasta de recuperação de ${tipo} no alvo ${alvo}`)
  }
  const antesP = path.join(pasta, "ANTES.json")
  const depoisP = path.join(pasta, "DEPOIS.json")
  if (!fs.existsSync(antesP)) throw new Error(`--desfazer: ${nome} sem ANTES.json`)
  // Sem DEPOIS.json a gravação parou antes da 1ª escrita: não há o que desfazer.
  if (!fs.existsSync(depoisP)) throw new Error(`--desfazer: ${nome} sem DEPOIS.json — a gravação não chegou a escrever nada`)
  return { pasta, antes: lerJson(antesP), depois: lerJson(depoisP) }
}
