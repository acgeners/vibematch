/**
 * Recalcula o custo das chamadas gravadas em `ai_api_calls` SEM preço conhecido (`pricing_source = unknown@<modelo>`),
 * a partir dos tokens que a própria linha guarda, quando o modelo já tem preço em `lib/ai/pricing-data.json`.
 *
 * ALVO: NUVEM — grava `cost_*_usd` e `pricing_source` em `ai_api_calls`. US$0, nenhuma chamada de modelo.
 *
 * Nasceu do CUS-01 (31/12/2026): o Opus 5.5 faltava na tabela e 30 avaliações em níveis feitas pelo app entraram
 * com custo zero. Os tokens estão em todas; o preço é o da janela vigente na data de cada chamada
 * (`priceForModel(modelo, created_at)`), o mesmo resolvedor do app.
 *
 * Uso (do checkout com `.env.local`):
 *   npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/recalcular-custo-sem-preco.ts
 *   ... --execute        # grava (o padrão é ensaio)
 *
 * Regras:
 * - só toca linha com `pricing_source` começando em `unknown@` e custo total zero;
 * - linha sem token nenhum fica como está (não há evidência do que custou);
 * - modelo que ainda não tem preço fica como está;
 * - antes de gravar, o estado anterior das linhas vai para `.backups/custo-sem-preco-<stamp>/linhas.json`.
 *
 * Desfazer: regravar as linhas do `linhas.json` (custos zero e `pricing_source` anterior).
 *
 * ⚠️ O saldo que o app exibe é "informado − soma do log desde o carimbo". Chamada anterior ao saldo informado não
 * muda o restante exibido; muda o histórico (gráficos e tabelas de `/curation/ai-usage`).
 */
import fs from "node:fs"
import path from "node:path"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAllRows } from "@/lib/supabase/paginate"
import { computeCostUsd } from "@/lib/ai/pricing"
import { exigeAlvoNuvem } from "@/scripts/lib/exige-alvo-nuvem"
import { criarFunil } from "./lib/funil.mjs"
import { podar } from "./lib/backups-retencao.mjs"

const EXECUTE = process.argv.includes("--execute")
const COMANDO = "npx tsx --tsconfig tsconfig.smoke.json --env-file=.env.local scripts/recalcular-custo-sem-preco.ts --execute"

function falhar(msg: string): never {
  console.error(`❌ ${msg}`)
  process.exit(1)
}

interface Linha {
  id: string
  created_at: string
  model_name: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_creation_tokens: number
  cost_input_usd: number
  cost_output_usd: number
  cost_cache_read_usd: number
  cost_cache_creation_usd: number
  cost_total_usd: number
  pricing_source: string | null
}

async function main() {
  if (EXECUTE) exigeAlvoNuvem(COMANDO)
  const sb = createAdminClient()

  const semPreco = await fetchAllRows<Linha>(
    () =>
      sb
        .from("ai_api_calls")
        .select(
          "id, created_at, model_name, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_input_usd, cost_output_usd, cost_cache_read_usd, cost_cache_creation_usd, cost_total_usd, pricing_source",
        )
        .like("pricing_source", "unknown@%"),
    { orderBy: ["id"], label: "ai_api_calls sem preço" },
  )
  const zeradas = semPreco.filter((l) => Number(l.cost_total_usd) === 0)
  const comToken = zeradas.filter((l) => l.input_tokens + l.output_tokens + l.cache_read_tokens + l.cache_creation_tokens > 0)
  const plano = comToken
    .map((l) => {
      const c = computeCostUsd(l.model_name, {
        inputTokens: l.input_tokens,
        outputTokens: l.output_tokens,
        cacheReadTokens: l.cache_read_tokens,
        cacheCreationTokens: l.cache_creation_tokens,
      }, new Date(l.created_at))
      return { linha: l, custo: c }
    })
    .filter((p) => !p.custo.pricingSource.startsWith("unknown@"))

  const funil = criarFunil("custo das chamadas gravadas sem preço")
  funil.passo("com pricing_source unknown@", semPreco.length)
  funil.passo("com custo total zero", zeradas.length)
  funil.passo("com tokens gravados", comToken.length)
  funil.passo("cujo modelo já tem preço", plano.length)

  if (plano.length === 0) {
    funil.nadaAFazer("nenhuma chamada sem preço tem o que recalcular.")
    return
  }
  funil.relatar()

  const porModelo = new Map<string, { n: number; usd: number }>()
  for (const p of plano) {
    const total = p.custo.costInputUsd + p.custo.costOutputUsd + p.custo.costCacheReadUsd + p.custo.costCacheCreationUsd
    const m = porModelo.get(p.linha.model_name) ?? { n: 0, usd: 0 }
    porModelo.set(p.linha.model_name, { n: m.n + 1, usd: m.usd + total })
  }
  for (const [m, v] of porModelo) console.log(`  ${m}: ${v.n} chamada(s), US$${v.usd.toFixed(4)} a registrar`)
  const datas = plano.map((p) => p.linha.created_at).sort()
  console.log(`  período: ${datas[0]} → ${datas[datas.length - 1]}`)

  if (!EXECUTE) {
    console.log(`\nensaio: nada foi gravado. Para gravar:\n  ${COMANDO}`)
    return
  }

  // ── Execução: cópia do estado anterior, depois grava linha a linha e confere pelo que o banco devolveu ──
  podar("custo-sem-preco")
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const pasta = path.join(".backups", `custo-sem-preco-${stamp}`)
  fs.mkdirSync(pasta, { recursive: true })
  fs.writeFileSync(path.join(pasta, "linhas.json"), JSON.stringify(plano.map((p) => p.linha), null, 2))
  console.log(`estado anterior: ${path.join(pasta, "linhas.json")}`)

  let gravadas = 0
  for (const p of plano) {
    const { data, error } = await sb
      .from("ai_api_calls")
      .update({
        cost_input_usd: p.custo.costInputUsd,
        cost_output_usd: p.custo.costOutputUsd,
        cost_cache_read_usd: p.custo.costCacheReadUsd,
        cost_cache_creation_usd: p.custo.costCacheCreationUsd,
        pricing_source: `${p.custo.pricingSource} (recalculado)`,
      })
      .eq("id", p.linha.id)
      .eq("cost_total_usd", 0)
      .select("id")
    if (error) falhar(`gravando ${p.linha.id}: ${error.message} (já gravadas: ${gravadas})`)
    gravadas += (data ?? []).length
  }
  if (gravadas !== plano.length) falhar(`planejei ${plano.length} linhas e o banco gravou ${gravadas}`)
  console.log(`✓ ${gravadas} linha(s) com o custo recalculado.`)
}

main().catch((e) => falhar(e instanceof Error ? e.message : String(e)))
