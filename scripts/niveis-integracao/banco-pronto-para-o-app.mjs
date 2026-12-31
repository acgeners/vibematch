#!/usr/bin/env node
/**
 * Pré-checagem do deploy: o banco da NUVEM já está preparado para o código dos atributos em níveis? SÓ LÊ (três
 * consultas pequenas), sem dependência nenhuma (fetch puro, roda do worktree recém-criado pelo deploy.sh).
 *
 *   node --env-file=<arquivo com as credenciais da nuvem> scripts/niveis-integracao/banco-pronto-para-o-app.mjs
 *
 * Recusa (saída 1) se faltar qualquer um:
 *   · migration 233 — `canonical_contract.level_prompt_versions` com `niveis-b1` e o contrato `n15-niveis-b1-v1`;
 *   · migration 234 — o texto da Prioridade em `ui_labels` sem o ajuste pelo Veredito;
 *   · as avaliações importadas — pelo menos `MIN_EM_VIGOR` avaliações de níveis em vigor.
 *
 * Existe porque o merge e o deploy são passos separados: o código novo lê tabelas que só existem depois da 233 e
 * mostraria TODAS as obras como "avaliação pendente" se subisse antes da importação. Ele roda dentro do `deploy.sh`,
 * antes do `flyctl deploy`; quem digita o comando não precisa lembrar.
 */
import fs from "node:fs"
import { fileURLToPath } from "node:url"

export const MIN_EM_VIGOR = 343

/** As falhas encontradas (lista vazia = pronto). `fetch` injetável para o teste. */
export async function conferirBanco({ url, key, fetchImpl = fetch }) {
  if (!url || !key) return { falhas: ["faltam NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (passe o arquivo da nuvem por --env-file)"], emVigor: null }
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) return { falhas: [`a URL não é a de um projeto Supabase na nuvem (${url})`], emVigor: null }
  const falhas = []
  const rest = (p, extra = {}) => fetchImpl(`${url.replace(/\/$/, "")}/rest/v1/${p}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, ...extra } })

  const c = await rest("canonical_contract?id=eq.1&select=scoring_contracts,level_prompt_versions")
  if (!c.ok) falhas.push(`migration 233: canonical_contract.level_prompt_versions não existe (${c.status})`)
  else {
    const [linha] = await c.json()
    if (!(linha?.level_prompt_versions ?? []).includes("niveis-b1")) falhas.push("migration 233: level_prompt_versions sem niveis-b1")
    if (!(linha?.scoring_contracts ?? []).includes("n15-niveis-b1-v1")) falhas.push("migration 233: scoring_contracts sem n15-niveis-b1-v1")
  }

  const u = await rest("ui_labels?field=eq.decision&select=tooltip_full")
  const decisao = u.ok ? ((await u.json())[0]?.tooltip_full ?? "") : ""
  if (!/Durante a troca para os atributos em níveis/.test(decisao)) falhas.push("migration 234: o texto da Prioridade ainda diz que o Veredito a ajusta")

  let emVigor = null
  const a = await rest("attribute_level_evaluations?select=id&is_current=eq.true", { Prefer: "count=exact", Range: "0-0" })
  if (!a.ok) falhas.push(`attribute_level_evaluations não responde (${a.status}) — a 233 está aplicada?`)
  else {
    emVigor = Number((a.headers.get("content-range") ?? "").split("/")[1])
    if (!Number.isFinite(emVigor) || emVigor < MIN_EM_VIGOR) falhas.push(`avaliações em vigor: ${emVigor} (mínimo ${MIN_EM_VIGOR}) — importe antes de publicar`)
  }
  return { falhas, emVigor }
}

// Só roda sozinho quando é chamado direto (realpath: no macOS o /var dos temporários é symlink).
const chamadoDireto = (() => {
  try {
    return fs.realpathSync(process.argv[1] ?? "") === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()
if (chamadoDireto) {
  const { falhas, emVigor } = await conferirBanco({ url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", key: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "" })
  if (falhas.length) {
    console.error(`❌ o banco da nuvem ainda não está pronto para o código dos níveis:\n  · ${falhas.join("\n  · ")}`)
    process.exit(1)
  }
  console.log(`✅ banco pronto para os níveis: 233 e 234 aplicadas, ${emVigor} avaliações em vigor.`)
}
