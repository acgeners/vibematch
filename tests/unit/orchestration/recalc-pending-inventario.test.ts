import { describe, it, expect } from "vitest"
import { execSync } from "node:child_process"
import { resolve } from "node:path"

const ROOT = resolve(__dirname, "../../..")

/**
 * Teste de ARQUITETURA do gatilho do badge "Recalcular notas".
 *
 * `markRecalcPending` é chamado de ~30 lugares e o default é marcar. Isso é
 * correto (não marcar deixa nota velha na tela sem nada acusar), mas significa
 * que **um caller novo entra no badge sem ninguém decidir nada** — foi assim que
 * o badge passou a acender por salvar uma sinopse, por marcar "Lendo" e por ação
 * de leitor cujo estado o recalc global nem lê.
 *
 * Este teste ENUMERA os call sites a partir do source (não de uma lista escrita à
 * mão — ver [[project-testes-arquitetura-armadilhas]]) e compara com o inventário
 * abaixo. Ele falha quando um call site aparece, some ou muda de declaração. A
 * correção é sempre a mesma: decidir conscientemente se aquele caller mexe em
 * alguma entrada de `lib/calculations/recalc-inputs.ts` e atualizar o inventário.
 */

/** `true` = passa `{ changed }` e o gate pode PULAR; `false` = marca sempre. */
const INVENTARIO: Record<string, boolean> = {
  // ── Declaram materialidade (o gate pode pular) ──────────────────────────────
  updateWork: true, // o form da ficha mexe em muita coisa que não é feature
  updateWorkStatus: true, // status/capítulos/pós-leitura não movem número
  submitPostReadingAttributes: true, // entra só via attribute_bias, e só a do dono
  saveTagPreferences: true, // o recalc global lê as tags do DONO
  taste_profile_new_version: true, // idem, o perfil é lido por id explícito do dono

  // ── Desde a migration 231 a avaliação entra inteira (gatilho no banco) ─────────
  // `submitAiReview` (a revisão por critério) saiu: quem marca é quem dispara a avaliação e quem
  // a desfaz. Os dois SABEM que mexeram nas notas de atributo, e declaram.
  // As 6 entradas `calibration-*` saíram em 2026-08-16 com a aposentadoria da auditoria de
  // critérios.
  triggerAiEvaluation: true, // a avaliação concluída já aplicou as notas
  undoAiEvaluation: true, // as notas voltaram às da avaliação anterior

  // ── Marcam sempre: mexem direto em feature ou rótulo ────────────────────────
  "adult-content-bounds-clamp": false,
  "adult-content-retroactive-bounds": false,
  updateWorkExternalData: false, // ratings, votos, tags, capítulos, status
  applySynopsisPrediction: false, // SinopseScore
  applySynopsisPredictionBatch: false,
  setSynopsisQuality: false,
  infer_tags_ai_eval: false, // work_tags → os 3 sinais de fit
  infer_tags_ai_eval_batch: false,
  ai_inferred_tags_on_create: false,
  "reading-chapter-sync": false, // total_chapters → Cps.N
  "reading-status-sync": false, // publication_status → categórica Status
  saveQuickScore: false, // rótulo do Ridge
  clearUserRating: false,
  savePilotTaste: false,
  tasteLabels: false, // categorias completas + leitura liberada ⇒ a nota é a delas (22/11/2026)
  "external-list-import": false, // rótulos + obras novas
  createWork: false, // é assim que a obra nova ganha a 1ª Nota Prevista
  createWorksBatch: false,

  // ── Entrou em 2026-08-22 com o fix do E2 ───────────────────────────────────
  // A cascata "Gerar tudo" FORÇAVA `recalculateScoresNow()` — 1 recálculo do catálogo
  // inteiro POR OBRA, porque ela roda uma vez por obra e não há caller de lote. Agora ela
  // marca e defere, como `createWork` já fazia 11 linhas acima na mesma função.
  //
  // `true` (declara materialidade): a cascata SABE o que mexeu — as notas de atributo, via
  // `triggerAiEvaluation` no passo de avaliação (que já entra inteira, migration 231).
  // Declarar deixa o gate decidir em vez de marcar por "não sei"; e como o próprio
  // `triggerAiEvaluation` já marca, uma cascata que falhe ANTES deste passo não perde o
  // recálculo.
  generateAllWorkData: true,

  // ── Entrou em 2026-12-30 com a avaliação em níveis pelo app (preparada, DESLIGADA) ──
  // Uma avaliação nova em vigor troca os 15 níveis — entrada do cálculo (contrato n15). Não declara
  // materialidade: a lista de entradas (`recalc-inputs.ts`) ainda não tem os níveis, e "não sei" marca.
  evaluateWorkLevels: false,

  // ── Entraram em 2026-09-25 com a 2ª metade do fix do E2 ────────────────────
  // Os três forçavam `recalculateScoresNow()` no resolver do Comix. O do meio era o
  // pior caso do projeto: dentro de um `for` sobre o LOTE, ou seja até N recálculos
  // do catálogo por lote. Todos declaram `platform_ratings` — é o que o enrich move
  // dentro do que o recalc lê (sinopse e capa não são entradas do cálculo).
  comixEnrich: true, // após `enrichComixDataForWork`, por obra (after() de createWork)
  comixHidsPending: true, // UMA marcação depois do laço do mop-up pós-lote
  comixResilient: true, // fase 0 GRATUITA da cascata — antes do checkpoint de custo

  // ── Entrou com a fase 2 de mixed (2026-10-10) ──────────────────────────────
  // Desde 2026-10-12 ocultar/ver 18+ É a preferência que decide a versão PADRÃO das obras mixed (e
  // o adult_content que entra na previsão). Declara `mixed_edition_preference` — o gate pula quando
  // quem mudou não é o dono (o recalc per-user dele roda em after()). `setPreferredMixedEdition`
  // saiu junto com o controle da preferência de versão.
  setHideAdultContent: true,
  // A troca EXPLÍCITA da versão da avaliação (mig 216). Declara `read_edition`: muda a versão cujo
  // adult_content acompanha o rótulo no treino, sem mudar a nota. Só a dona chega aqui (a leitora
  // recalcula em after()).
  setEvaluationEdition: true,

  // ── Entrou com o controle "Edições da obra" (2026-10-12) ───────────────────
  // A curadoria declara o estado de edição e a nota de conteúdo adulto de cada edição de uma mixed.
  // Declara `edition_scores`: o estado decide SE a obra usa nota por edição, e a nota é a que entra
  // na previsão. Entrada de catálogo — vale seja quem for que mude.
  saveWorkEditionCuration: true,
  // Remover a decisão da curadoria marca só quando a obra entra ou sai de `mixed` — é o que a previsão lê.
  revertWorkEditionCuration: true,

  // ── Entrou com a inferência estrutural por versão (2026-10-15) ─────────────
  // O save que confirma o vínculo com o MangaUpdates grava o estado de edição (pode virar mixed). O
  // estado é entrada da previsão por versão E da inferência estrutural, que roda no recálculo — sem
  // marcar, a obra que vira mixed esperaria outra mudança qualquer. Declara `edition_scores`.
  recordMangaUpdatesEditionEvidence: true,

  // ── Entraram com o conserto das boas-vindas (2026-11-17) ───────────────────
  // Os gostos e vetos da tela 3 gravam `user_tag_preferences` direto (só os chips que mudaram),
  // então declaram materialidade como `saveTagPreferences`: o gate só marca para a dona.
  saveOnboardingTastes: true,
  // O swipe do deck grava o Interesse (♥), que é feature do Ridge — marca sempre, como
  // `setSynopsisQuality`. Só a dona chega aqui; os demais recalculam em after().
  deckSwipe: false,
  // "Desfazer última" do deck e "Remover" da tela de notas (2026-11-19): apagar a linha tira a nota
  // (rótulo) ou o ♥ (feature) — marca só quando havia um dos dois, como o swipe.
  removeOnboardingWork: false,

  // ── Entraram com a correção de nota pela curadoria (2026-12-05, migration 230) ─
  // Corrigir e retirar mudam a nota de um critério (feature do Ridge), seja quem for que mude.
  // Declaram `category_scores`, que é entrada de catálogo: o gate nunca pula.
  correctCriterionScore: true,
  retireCriterionCorrection: true,
}

/**
 * Contextos que JÁ NÃO PODEM voltar a marcar sem uma decisão explícita.
 * `setReadingStatusForWorks` grava `personal_status_id` + `chapters_read`, e
 * nenhuma das duas é feature nem rótulo: 100% dos disparos eram inócuos.
 */
const REMOVIDOS = ["setReadingStatusForWorks"]

interface CallSite {
  context: string
  declara: boolean
}

function callSites(): CallSite[] {
  const raw = execSync(
    `grep -rnoE 'markRecalcPending\\(\\s*"[^"]+"\\s*(,|\\))' --include='*.ts' --include='*.tsx' . ` +
      `--exclude-dir=node_modules --exclude-dir=.next --exclude-dir=tests || true`,
    { cwd: ROOT, encoding: "utf8" },
  )
  return raw
    .split("\n")
    .filter(Boolean)
    .filter((line) => !line.includes("server/recalc/queue.ts"))
    .map((line) => {
      const m = line.match(/markRecalcPending\(\s*"([^"]+)"\s*(,|\))/)
      if (!m) throw new Error(`linha inesperada: ${line}`)
      return { context: m[1], declara: m[2] === "," }
    })
}

describe("inventário dos gatilhos de recálculo pendente", () => {
  const sites = callSites()

  it("não apareceu nem sumiu call site sem alguém decidir", () => {
    const encontrados = [...new Set(sites.map((s) => s.context))].sort()
    expect(encontrados).toEqual(Object.keys(INVENTARIO).sort())
  })

  it("cada call site declara materialidade exatamente como o inventário diz", () => {
    for (const site of sites) {
      expect(
        { context: site.context, declara: site.declara },
        `o call site "${site.context}" mudou de declaração — decida e atualize o inventário`,
      ).toEqual({ context: site.context, declara: INVENTARIO[site.context] })
    }
  })

  it("os contextos removidos não voltaram", () => {
    const encontrados = new Set(sites.map((s) => s.context))
    for (const removido of REMOVIDOS) expect(encontrados.has(removido)).toBe(false)
  })
})
