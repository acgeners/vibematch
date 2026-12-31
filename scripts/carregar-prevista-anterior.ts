/**
 * Carrega a Nota Prevista ANTERIOR à troca para os níveis em `pre_levels_expected` (migration 235), a
 * partir do backup completo de 31/12/2026 00:41 UTC — o último calculado pelo modelo antigo.
 *
 * ALVO: NUVEM — grava em `pre_levels_expected`. US$0, nenhuma chamada de modelo.
 *
 * Uso (do checkout com `.env.local`; o `.backups/` é o do checkout):
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/carregar-prevista-anterior.ts
 *   ... --execute                        # grava (o padrão é ensaio)
 *   ... --backup=.backups/<stamp>        # outro backup (o padrão é o de 31/12/2026 00:41)
 *
 * Regras:
 * - a linha do DONO sai de `calculated_scores`; a das demais contas, de `user_calculated_scores`;
 * - só entra linha com Nota Prevista e de obra que ainda existe no banco;
 * - linha já gravada não é sobrescrita (a tabela é uma foto: recarregar não muda o que já está lá);
 * - o dono do backup tem de ser o dono do banco (senão a nota de uma conta iria para outra).
 *
 * Desfazer: `delete from pre_levels_expected` (a tabela nasceu vazia e só este script grava nela).
 */
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/paginate"
import { exigeAlvoNuvem } from "@/scripts/lib/exige-alvo-nuvem"
import { criarFunil } from "./lib/funil.mjs"

const EXECUTE = process.argv.includes("--execute")
const BACKUP = process.argv.find((a) => a.startsWith("--backup="))?.slice("--backup=".length) ?? ".backups/2026-12-31T00-39-57-810Z"
const COMANDO = "npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/carregar-prevista-anterior.ts --execute"
const CHUNK = 500

function falhar(msg: string): never {
  console.error(`❌ ${msg}`)
  process.exit(1)
}

type Linha = Record<string, unknown>

function lerNdjson(arquivo: string): Linha[] {
  const caminho = path.resolve(BACKUP, arquivo)
  if (!fs.existsSync(caminho)) falhar(`não achei ${caminho}`)
  return zlib
    .gunzipSync(fs.readFileSync(caminho))
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Linha)
}

/** O dono = a 1ª linha de `user_settings` por `created_at` (a mesma régua de `getOwnerUserId`). */
function donoDoBackup(linhas: Linha[]): string | null {
  const ordenadas = [...linhas].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  return (ordenadas[0]?.current_user_id as string | undefined) ?? null
}

interface Gravar {
  user_id: string
  work_id: string
  expected_score: number
  expected_edition: string | null
  expected_by_edition: unknown
  scoring_contract: string | null
  captured_at: string
}

async function main() {
  if (EXECUTE) exigeAlvoNuvem(COMANDO)
  const manifesto = JSON.parse(fs.readFileSync(path.resolve(BACKUP, "manifest.json"), "utf8")) as { status?: string; takenAt?: string }
  if (manifesto.status !== "completo" || !manifesto.takenAt) falhar(`o backup ${BACKUP} não é um backup completo (manifesto sem status "completo" ou sem takenAt)`)
  const capturedAt = manifesto.takenAt

  const sb = createAdminClient()
  console.log(`alvo: ${process.env.NEXT_PUBLIC_SUPABASE_URL}`)
  console.log(EXECUTE ? "modo: EXECUTE (grava)" : "modo: ensaio (nada é gravado)")
  console.log(`backup: ${BACKUP} (tirado em ${capturedAt})\n`)

  // ── O dono tem de ser o mesmo nos dois lados ─────────────────────────────────────────────
  const { data: donoBanco, error: eDono } = await sb
    .from("user_settings")
    .select("current_user_id")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle()
  if (eDono) falhar(`user_settings: ${eDono.message}`)
  const dono = (donoBanco?.current_user_id as string | undefined) ?? null
  const donoBkp = donoDoBackup(lerNdjson("user_settings.ndjson.gz"))
  if (!dono || !donoBkp) falhar("não consegui identificar o dono (banco ou backup)")
  if (dono !== donoBkp) falhar("o dono do backup não é o dono do banco: a nota de uma conta iria para outra")

  // ── O que o backup tem ───────────────────────────────────────────────────────────────────
  const candidatas: Gravar[] = []
  const porLinha = (r: Linha, userId: string) => {
    candidatas.push({
      user_id: userId,
      work_id: r.work_id as string,
      expected_score: Number(r.expected_score),
      expected_edition: (r.expected_edition as string | null) ?? null,
      expected_by_edition: r.expected_by_edition ?? null,
      scoring_contract: (r.scoring_contract as string | null) ?? null,
      captured_at: capturedAt,
    })
  }
  const doDono = lerNdjson("calculated_scores.ndjson.gz")
  const dasContas = lerNdjson("user_calculated_scores.ndjson.gz")
  const lidas = doDono.length + dasContas.length
  for (const r of doDono) if (r.expected_score != null) porLinha(r, dono)
  // A linha do dono em `user_calculated_scores` NÃO é a que o app mostra para ele (o leitor do dono lê
  // `calculated_scores`): entraria em dobro, com outro número. Só as das demais contas.
  for (const r of dasContas) if (r.expected_score != null && r.user_id && r.user_id !== dono) porLinha(r, r.user_id as string)
  const doDonoEmUcs = dasContas.filter((r) => r.user_id === dono).length

  // ── Contra o banco: obra que ainda existe, e o que já está gravado ───────────────────────
  const obras = new Set(
    (await fetchAllRows<{ id: string }>(() => sb.from("works").select("id"), { orderBy: ["id"], label: "works" })).map((w) => w.id),
  )
  const existentes = candidatas.filter((c) => obras.has(c.work_id))
  let jaGravadasLista: Array<{ user_id: string; work_id: string }> = []
  try {
    jaGravadasLista = await fetchAllRows<{ user_id: string; work_id: string }>(
      () => sb.from("pre_levels_expected").select("user_id, work_id"),
      { orderBy: ["user_id", "work_id"], label: "pre_levels_expected" },
    )
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // Tabela ainda não criada: o ensaio segue (mostra o plano); gravar exige a migration 235.
    if (EXECUTE || !/pre_levels_expected/.test(msg) || !/(schema cache|does not exist)/i.test(msg)) throw e
    console.log("⚠️ a tabela pre_levels_expected ainda não existe neste banco: aplique a migration 235 antes de gravar.\n")
  }
  const jaGravadas = new Set(jaGravadasLista.map((r) => `${r.user_id}:${r.work_id}`))
  const gravar = existentes.filter((c) => !jaGravadas.has(`${c.user_id}:${c.work_id}`))

  const funil = criarFunil("Nota Prevista anterior, em linhas (pessoa × obra)")
  funil.passo("no backup (dono + demais contas)", lidas)
  funil.passo("com Nota Prevista", candidatas.length)
  funil.passo("de obra que ainda existe", existentes.length)
  funil.passo("ainda não gravadas", gravar.length)
  const contas = new Set(gravar.map((g) => g.user_id))
  console.log(`contas: ${contas.size} (dono: ${gravar.filter((g) => g.user_id === dono).length} linhas, de calculated_scores; ${doDonoEmUcs} linhas do dono em user_calculated_scores ignoradas)`)
  const chaves = new Set(gravar.map((g) => `${g.user_id}:${g.work_id}`))
  if (chaves.size !== gravar.length) falhar(`há (pessoa, obra) repetidos no plano: ${gravar.length} linhas para ${chaves.size} chaves`)

  if (gravar.length === 0) {
    funil.nadaAFazer("a Nota Prevista anterior já está carregada — nada a gravar.")
    return
  }
  funil.relatar()

  if (!EXECUTE) {
    console.log(`\nensaio: nada foi gravado. Para gravar:\n  ${COMANDO}`)
    return
  }

  // ── Execução: grava e confere pelo que o banco devolveu ─────────────────────────────────
  let gravadas = 0
  for (let i = 0; i < gravar.length; i += CHUNK) {
    const lote = gravar.slice(i, i + CHUNK)
    const { data, error } = await sb
      .from("pre_levels_expected")
      .upsert(lote, { onConflict: "user_id,work_id", ignoreDuplicates: true })
      .select("work_id")
    if (error) falhar(`gravando pre_levels_expected: ${error.message} (já gravadas: ${gravadas})`)
    gravadas += (data ?? []).length
  }
  if (gravadas !== gravar.length) falhar(`enviei ${gravar.length} linhas e o banco gravou ${gravadas}`)
  console.log(`✓ ${gravadas} linha(s) gravada(s) em pre_levels_expected.`)
}

main().catch((e) => falhar(e instanceof Error ? e.message : String(e)))
