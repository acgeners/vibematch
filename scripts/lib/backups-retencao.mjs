/**
 * Dono ÚNICO da política de retenção de `.backups/`.
 *
 * ## Por que existe
 *
 * Em 2026-08-10 o `.backups` estava em **1,9 GB**, dos quais 1,5 GB eram 23 diretórios
 * `push-curation-*` — quase todos de um único dia, a maioria ENSAIO no cloudsim. Disco cheio
 * já derrubou a VM do Docker aqui, e é o Docker que segura o Supabase local.
 *
 * 🔴 A causa não foi "faltou retenção no push-curation". Foi que **cada script inventava seu
 * próprio prefixo e sua própria política**, e cada retenção era escrita como um regex que só
 * enxerga a própria família:
 *
 *     backup-db.mjs          /^\d{4}-\d{2}-\d{2}T[\d-]+Z$/
 *     db-pull-to-local.mjs   /^pull-\d{4}-...T/
 *     db-push-new-works.mjs  /^new-works-\d{4}-...T/
 *
 * Nenhuma delas erra — todas são corretas e todas são cegas para as outras **por construção**.
 * Um prefixo novo nasce sem dono e ninguém percebe. Medido: de 7 scripts que gravavam ali, 3
 * nunca podavam nada, e havia 3 entradas órfãs de script nenhum (uma delas de **33 MB**).
 *
 * É a mesma armadilha que esta base já documenta em `LOW_BALANCE_USD` (2 cópias),
 * `STRONG_TAG_WEIGHT` (2 cópias) e dinheiro (6 arquivos, 8 funções). Aqui ela aparece em
 * disco em vez de em tela — e o sintoma demora meses, porque disco só dói quando acaba.
 *
 * ⚠️ **A âncora do CLAUDE.md enganava.** Ele dizia "depois de um backup bem-sucedido o script
 * mantém os 5 mais recentes", o que é verdade e leva à conclusão falsa de que `.backups` está
 * sob controle. Essa frase cobria 6 dos 40 diretórios.
 *
 * ## Como usar
 *
 *     import { podar } from "./lib/backups-retencao.mjs"
 *     podar("push-curation")   // poda a própria família e denuncia entradas sem dono
 *
 * Ao criar um script que grave em `.backups`, **declare a família aqui**. Não é burocracia: é
 * o que faz `entradasSemDono()` parar de gritar, e é o que o teste de arquitetura
 * (`tests/unit/orchestration/backups-retencao-tem-dono.test.ts`) exige.
 */
import fs from "node:fs"
import path from "node:path"
import { classificarBackup } from "./backup-integridade.mjs"

const ROOT = path.resolve(import.meta.dirname, "..", "..")
export const BASE = path.join(ROOT, ".backups")

/**
 * Toda família que pode existir em `.backups`, com quem a cria e quantas se guarda.
 *
 * 🔴 `casa` tem que ser MUTUAMENTE EXCLUSIVO. A armadilha concreta: um teste ingênuo de
 * prefixo para `push-` engoliria `push-curation-` e o staging de 96 MB seria podado pela
 * política de 3 do outro (ou, pior, contado como "os 3 mais recentes" do vizinho e mantido
 * para sempre). Por isso todo regex datado exige o dígito do ano LOGO depois do prefixo:
 * `push-curation-…` não casa com `/^push-\d{4}/`. Guardado por teste.
 *
 * `keep: null` = tem dono, mas não se poda automaticamente (diretório fixo, ou família que só se
 * apaga à mão).
 *
 * `copiaLocal` (obrigatório, booleano): a família entra na cópia SEMANAL dos dados só locais
 * (`copia-locais.mjs`, DMG criptografado no iCloud)? Sim para o "estado anterior" de correções na
 * nuvem — pequeno e a única forma de desfazer. Não para dump grande que tem outra cópia ou se
 * recria (os dumps do banco já vão em DMG próprio). Família nova sem o campo reprova no teste.
 *
 * Dois campos opcionais, hoje só na família `backup`:
 *   `classificar(dir)` — a pasta só CONTA e só pode ser apagada se `.completo`; o resto é preservado
 *   `exigeHabilitacao` — env que precisa valer "1" para apagar de verdade; sem ela, só simula
 *
 * 🔴 `exemplo` NÃO é dado morto: é o nome de diretório real que o teste de arquitetura usa
 * para provar duas coisas de uma vez — que `casa` reconhece a PRÓPRIA família e que nenhuma
 * outra o reconhece junto. Ele mora aqui, encostado no regex, porque já morou numa lista fixa
 * dentro do teste (escrita DUAS vezes, em funções vizinhas): família nova exigia lembrar de
 * dois lugares que nada ligava um ao outro, e a primeira a entrar depois disso (`normalizar-titulos`,
 * então em outra branch) entrou sem que ninguém lembrasse — a suíte ficou vermelha sem que
 * houvesse defeito nenhum na família. Ao declarar uma família, escreva aqui um nome que o
 * `casa` dela aceite.
 */
export const FAMILIAS = [
  {
    id: "backup",
    dono: "backup-db.mjs",
    oQueE: "backup lógico da nuvem: NDJSON de todas as tabelas + schema.sql.gz",
    casa: (n) => /^\d{4}-\d{2}-\d{2}T[\d-]+Z$/.test(n),
    exemplo: "2026-08-10T15-46-58-638Z",
    copiaLocal: false, // já vai para o iCloud em DMG próprio (backup-icloud.mjs), os 5 mais recentes
    keepPadrao: 5,
    env: "BACKUP_KEEP",
    // 🔴 O nome NÃO prova que a pasta é backup: a de 18/10 (interrompida, sem manifesto) tinha
    // nome de backup e contaria entre "os 5 mais recentes", empurrando uma cópia boa para a
    // exclusão. Só COMPLETO conta e só COMPLETO pode ser apagado.
    classificar: classificarBackup,
    // 🔴 Apagar backup completo exige BACKUP_PODAR=1. A cópia externa (iCloud) ainda é manual:
    // sem prova de que a semana chegou lá fora, a cópia local mais antiga pode ser a única.
    // Sem a env a poda só SIMULA e imprime o que apagaria. Custo: ~50 MB por semana em disco.
    exigeHabilitacao: "BACKUP_PODAR",
  },
  {
    id: "backup-parcial",
    dono: "backup-db.mjs",
    // Nunca podado: `.incompleto` é diagnóstico de uma falha e `.sem-schema` tem dado conferido.
    // Os dois ficam fora da contagem da família `backup` por construção (o sufixo não casa lá).
    oQueE: "backup interrompido (.incompleto, motivo em FALHA.json) ou só de dado (.sem-schema)",
    casa: (n) => /^\d{4}-\d{2}-\d{2}T[\d-]+Z\.(incompleto|sem-schema)$/.test(n),
    exemplo: "2026-10-18T07-00-02-555Z.incompleto",
    copiaLocal: false, // diagnóstico de falha (~30 MB); o completo da semana seguinte o substitui
    keepPadrao: null,
    env: null,
  },
  {
    id: "local-primary",
    dono: "db-local-backup.mjs",
    // 🔴 A única família cujo original NÃO é recriável. As outras são derivadas da nuvem
    // (`pull`, `backup`) ou de uma operação repetível; esta guarda o banco LOCAL enquanto ele
    // é a FONTE DA VERDADE temporária — o que ela protege não existe em outro lugar.
    // Por isso o teto é alto: 12 execuções, não 3.
    oQueE: "pg_dump do banco LOCAL enquanto LOCAL PRIMARY está ativo — schema + dado + os UUIDs do auth",
    casa: (n) => /^local-primary-\d{4}-\d{2}-\d{2}T/.test(n),
    exemplo: "local-primary-2026-08-22T21-30-00-000Z",
    // ~125 MB cada. O período LOCAL PRIMARY (23/08–22/09) voltou para a nuvem, que tem backup próprio;
    // levar estes toda semana dobraria o tamanho da cópia por um histórico que não muda.
    copiaLocal: false,
    keepPadrao: 12,
    env: "LOCAL_PRIMARY_KEEP",
  },
  {
    id: "pull",
    dono: "db-pull-to-local.mjs",
    // Guardamos mais destes do que o tamanho sugere: é o ÚNICO backup do projeto que inclui
    // schema, policies e functions — o NDJSON do backup-db.mjs não os tem.
    oQueE: "pg_dump da nuvem — único backup COM schema, policies e functions",
    casa: (n) => /^pull-\d{4}-\d{2}-\d{2}T/.test(n),
    exemplo: "pull-2026-07-30T00-31-49-679Z",
    copiaLocal: false, // ~120 MB cada; o schema entra no backup semanal do banco desde 10/08
    keepPadrao: 3,
    env: "PULL_KEEP",
  },
  {
    id: "backfill-tags",
    dono: "backfill-external-tags-map.ts",
    // 🔴 Escapou da varredura por ANOS porque o teste só reconhecia a string `".backups"`
    // fechada, e este script usa `".backups/backfill-tags"`. Diretório fixo com um JSON por
    // execução — ao contrário das famílias datadas, aqui a poda não remove nada; o valor de
    // declarar é o `podar()` parar de acusá-lo como órfão e o próximo leitor saber quem grava.
    oQueE: "mapa de tags externas → internas gerado pelo backfill (um JSON por execução)",
    casa: (n) => n === "backfill-tags",
    exemplo: "backfill-tags",
    copiaLocal: true, // pequeno, e o mapa é o registro do que o backfill gravou
    keepPadrao: 1,
    env: "BACKFILL_TAGS_KEEP",
  },
  {
    id: "fix-external-ids",
    dono: "fix-external-ids-compartilhados.ts",
    // Um diretório DATADO por execução, com o snapshot das linhas ANTES da correção.
    // Pequeno (poucos KB), mas é a única rede para desfazer: o banco não tem PITR.
    // ⚠️ Datado, e não um diretório fixo: `podar` ordena por stamp e corta o excedente —
    // uma entrada só nunca seria podada e a "retenção" seria decorativa.
    oQueE: "estado anterior das linhas corrigidas (ids externos trocados)",
    casa: (n) => /^fix-external-ids-\d{4}/.test(n),
    exemplo: "fix-external-ids-2026-08-14T00-15-58-115Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "FIX_IDS_KEEP",
  },
  {
    id: "capas-semanal",
    dono: "capas-semanal.ts",
    // Um diretório por rodada `--execute` da verificação semanal, com o relatório: o estado ANTES de
    // gravar (trocas, arquivamentos, restaurações) e as capas mortas da rodada. A rodada seguinte LÊ
    // estas mortas para confirmar o arquivamento (404 em duas rodadas com 5+ dias entre elas), então
    // o keep precisa cobrir mais de uma semana. Poucos KB cada.
    oQueE: "relatório da verificação semanal de capas (estado anterior + mortas da rodada)",
    casa: (n) => /^capas-semanal-\d{4}/.test(n),
    exemplo: "capas-semanal-2026-12-07T08-30-00-000Z",
    copiaLocal: true, // é a única forma de desfazer e o que confirma a rodada seguinte
    keepPadrao: 8,
    env: "CAPAS_SEMANAL_KEEP",
  },
  {
    id: "repick-cover",
    dono: "repick-dead-covers.ts",
    // Datado, como o `fix-external-ids`: um diretório por execução com o estado ANTERIOR
    // de `work_covers.is_primary`. Poucos KB, e é a única forma de desfazer — o banco não
    // tem PITR. Guardamos bastante porque só se descobre que a repescagem errou quando
    // alguém olha a capa, o que pode demorar.
    oQueE: "estado anterior de is_primary ao repescar capa morta",
    casa: (n) => /^repick-cover-\d{4}/.test(n),
    exemplo: "repick-cover-2026-08-15T03-11-22-333Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "REPICK_COVER_KEEP",
  },
  {
    id: "adult-content-razao",
    dono: "adult-content-retroactive-bounds.ts",
    // Datado, um diretório por execução com o par (antes, depois) de cada JUSTIFICATIVA
    // tocada. Alguns KB. É a única forma de desfazer — o banco não tem PITR —, e aqui o
    // texto original é irreconstruível: ele é a saída de um modelo que já não roda com
    // aquele prompt, e reavaliar produziria outra prosa, não a mesma.
    oQueE: "justificativa anterior das notas de adult_content que ganharam a razão do limite",
    casa: (n) => /^adult-content-razao-\d{4}/.test(n),
    exemplo: "adult-content-razao-2026-08-20T05-42-10-123Z",
    copiaLocal: true, // estado anterior, e o texto original é irreconstruível
    keepPadrao: 10,
    env: "ADULT_CONTENT_RAZAO_KEEP",
  },
  {
    id: "niveis-importacao",
    dono: "niveis-integracao/lib/importacao.ts",
    // Datado, um diretório por execução dos importadores dos Níveis (avaliações, reviews, vínculos): PLANO.json do
    // ensaio e, quando grava, ANTES.json (estado anterior de tudo que muda) e DEPOIS.json (ids gravados). Alguns MB.
    // É o que o `--desfazer` devolve — o banco não tem PITR — e o registro de quem autorizou cada gravação.
    oQueE: "plano, estado anterior e ids gravados de cada importação dos Níveis (avaliações, reviews, vínculos)",
    casa: (n) => /^niveis-importacao-\d{4}/.test(n),
    exemplo: "niveis-importacao-2026-12-30T21-10-00-000Z-avaliacoes-local",
    copiaLocal: true, // estado anterior: é o que o --desfazer devolve
    keepPadrao: 40,
    env: "NIVEIS_IMPORTACAO_KEEP",
  },
  {
    id: "vies-dona",
    dono: "recalcular-vies-da-dona.ts",
    // Datado, um diretório por --execute com as linhas de attribute_bias da conta principal ANTES da
    // gravação (~13 linhas, alguns KB). É o que o --restaurar devolve — o banco não tem PITR.
    oQueE: "attribute_bias da conta principal antes do recálculo pela régua da versão lida",
    casa: (n) => /^vies-dona-\d{4}/.test(n),
    exemplo: "vies-dona-2026-10-12T21-30-00-000Z",
    copiaLocal: true, // estado anterior: é o que o --restaurar devolve
    keepPadrao: 10,
    env: "VIES_DONA_KEEP",
  },
  {
    id: "normalizar-titulos",
    dono: "normalizar-titulos.ts",
    // Datado, um diretório por execução com o par (antes, depois) de cada obra tocada.
    // Alguns KB. É a única forma de desfazer — o banco não tem PITR —, e desfazer aqui é
    // caro de reconstruir de cabeça: ninguém lembra qual era a caixa original.
    oQueE: "título anterior das obras normalizadas (espaço nas pontas + caixa)",
    casa: (n) => /^normalizar-titulos-\d{4}/.test(n),
    exemplo: "normalizar-titulos-2026-08-17T03-11-22-333Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "NORMALIZAR_TITULOS_KEEP",
  },
  {
    id: "nota-das-categorias",
    dono: "lib/copia-notas.mjs",
    // Datado, um diretório por execução com as linhas anteriores de nota e previsão das obras tocadas.
    // Alguns KB. É a única forma de desfazer — o banco não tem PITR.
    oQueE: "notas, categorias e previsões anteriores das obras que os scripts de nota tocaram",
    casa: (n) => /^nota-das-categorias-\d{4}/.test(n),
    exemplo: "nota-das-categorias-2026-11-23T05-00-00-000Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "NOTA_DAS_CATEGORIAS_KEEP",
  },
  {
    id: "status-pela-traducao",
    dono: "status-pela-traducao.ts",
    // Datado, um diretório por execução com o status anterior de cada obra tocada. Alguns KB.
    // É a única forma de desfazer — o banco não tem PITR.
    oQueE: "status de publicação anterior das obras reclassificadas pela tradução",
    casa: (n) => /^status-pela-traducao-\d{4}/.test(n),
    exemplo: "status-pela-traducao-2026-11-16T05-00-00-000Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "STATUS_PELA_TRADUCAO_KEEP",
  },
  {
    id: "normalizar-titulos-alternativos",
    dono: "normalizar-titulos-alternativos.ts",
    // Datado, um diretório por execução com a lista ANTES e DEPOIS de cada obra tocada.
    // Alguns KB. É a única forma de desfazer — o banco não tem PITR —, e reconstruir de
    // cabeça é impossível: ninguém lembra em que ordem os aliases estavam.
    //
    // ⚠️ O prefixo é MAIOR que o da família `normalizar-titulos`, e as duas continuam
    // mutuamente exclusivas porque lá o dígito do ano vem logo depois do prefixo:
    // `normalizar-titulos-alternativos-…` tem um "a" naquela posição.
    oQueE: "lista anterior de títulos alternativos das obras normalizadas",
    casa: (n) => /^normalizar-titulos-alternativos-\d{4}/.test(n),
    exemplo: "normalizar-titulos-alternativos-2026-08-18T03-11-22-333Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "NORMALIZAR_ALT_TITULOS_KEEP",
  },
  {
    id: "classificacao-etaria",
    dono: "carregar-classificacao-etaria.ts",
    // Datado, um diretório por --execute com as linhas de work_age_rating que a carga sobrescreveu e
    // o adult_auto/adult_reason das obras cujo gate 18+ mudou (dezenas de KB). É o que desfaz a carga.
    oQueE: "classificação etária e gate 18+ antes da carga da auditoria",
    casa: (n) => /^classificacao-etaria-\d{4}/.test(n),
    exemplo: "classificacao-etaria-2026-11-15T20-11-22-333Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "CLASSIFICACAO_ETARIA_KEEP",
  },
  {
    id: "limpar-sufixo-mu",
    dono: "limpar-sufixo-legado-mangaupdates.mjs",
    // Datado, um diretório por execução com o texto ANTES e DEPOIS de cada review tocada
    // (~350 KB para as 563 de 2026-11). É a única forma de desfazer — o banco não tem PITR —, e
    // o texto original é da página antiga do MangaUpdates, que o site já não serve.
    oQueE: "texto anterior das reviews do MangaUpdates com o rodapé legado cortado",
    casa: (n) => /^limpar-sufixo-mu-\d{4}/.test(n),
    exemplo: "limpar-sufixo-mu-2026-11-05T20-11-22-333Z",
    copiaLocal: true, // estado anterior, e o site já não serve o texto antigo
    keepPadrao: 10,
    env: "LIMPAR_SUFIXO_MU_KEEP",
  },
  {
    id: "push-opening-structure",
    dono: "push-opening-structure.ts",
    oQueE: "estado anterior da nuvem ao resgatar estrutura de abertura do local",
    // ⚠️ O dígito logo após o prefixo é o que impede a família `push-evals` (/^push-\d{4}/)
    // de engolir estas entradas — e vice-versa. Famílias têm de ser mutuamente exclusivas.
    casa: (n) => /^push-opening-structure-\d{4}/.test(n),
    exemplo: "push-opening-structure-2026-08-14T01-00-49-104Z",
    copiaLocal: true, // estado anterior: a única forma de desfazer
    keepPadrao: 10,
    env: "PUSH_OPENING_KEEP",
  },
  {
    id: "push-curation",
    dono: "db-push-curation.mjs",
    oQueE: "STAGING do push de curadoria (~95 MB) — TSV do que foi lido, não é backup",
    casa: (n) => /^push-curation-\d{4}-\d{2}-\d{2}T/.test(n),
    exemplo: "push-curation-2026-08-10T17-37-07-121Z",
    copiaLocal: false, // staging de ~96 MB, não é backup
    keepPadrao: 2,
    env: "PUSH_STAGE_KEEP",
  },
  {
    id: "push-evals",
    dono: "db-push-evals.mjs",
    oQueE: "staging do push de avaliações de IA (~2 MB)",
    casa: (n) => /^push-\d{4}-\d{2}-\d{2}T/.test(n),
    exemplo: "push-2026-08-04T04-19-44-904Z",
    copiaLocal: false, // staging, não é backup
    keepPadrao: 3,
    env: "PUSH_EVALS_KEEP",
  },
  {
    id: "new-works",
    dono: "db-push-new-works.mjs",
    oQueE: "cofre auto-contido das obras novas (~1,3 MB) — grava inclusive em --dry-run",
    casa: (n) => /^new-works-\d{4}-\d{2}-\d{2}T/.test(n),
    exemplo: "new-works-2026-08-04T15-56-02-670Z",
    copiaLocal: true, // cofre das obras novas (~1,3 MB cada)
    keepPadrao: 5,
    env: "COFRE_KEEP",
  },
  {
    id: "synopsis-lab",
    dono: "synopsis-prompt-lab.ts",
    oQueE: "saídas do laboratório de prompt de sinopse (~44 KB)",
    casa: (n) => /^synopsis-lab-\d{4}-\d{2}-\d{2}T/.test(n),
    exemplo: "synopsis-lab-2026-07-30T05-38-06-927Z",
    copiaLocal: true, // saídas pagas do laboratório (~44 KB)
    keepPadrao: 3,
    env: "SYNOPSIS_LAB_KEEP",
  },
  {
    id: "fingerprints",
    dono: "db-table-fingerprint.mjs",
    oQueE: "snapshots de fingerprint por tabela — diretório FIXO, não versionado",
    casa: (n) => n === "fingerprints",
    exemplo: "fingerprints",
    copiaLocal: false, // snapshots de hash, recriáveis a qualquer momento
    keepPadrao: null,
    env: null,
  },
  {
    id: "custo-sem-preco",
    dono: "recalcular-custo-sem-preco.ts",
    // Datado, um diretório por execução com o estado anterior (custos zero e pricing_source) das linhas de
    // ai_api_calls que ganharam o custo recalculado pelos tokens. Poucos KB. É o que desfaz a gravação.
    oQueE: "estado anterior das chamadas de IA gravadas sem preço que tiveram o custo recalculado",
    casa: (n) => /^custo-sem-preco-\d{4}/.test(n),
    exemplo: "custo-sem-preco-2026-12-31T23-10-00-000Z",
    copiaLocal: true, // estado anterior de uma gravação na nuvem
    keepPadrao: 5,
    env: "CUSTO_SEM_PRECO_KEEP",
  },
]

/** Quantas guardar nesta família, respeitando a env que o script dela sempre aceitou. */
export function keepDe(familia) {
  if (familia.keepPadrao == null) return null
  const bruto = familia.env ? process.env[familia.env] : undefined
  const n = Number(bruto ?? familia.keepPadrao)
  // Um `keep` de 0 apagaria o que acabou de ser gravado; NaN viraria "apague tudo" no slice.
  return Number.isFinite(n) ? Math.max(1, n) : familia.keepPadrao
}

function listar(base) {
  if (!fs.existsSync(base)) return []
  return fs.readdirSync(base)
}

/**
 * Entradas de `.backups` que não pertencem a nenhuma família declarada.
 *
 * 🔴 Esta é a defesa que pega o PRÓXIMO script, e não o que já conhecemos. Sem ela, corrigir o
 * `push-curation` teria sido só o conserto de um caso. Medido em 2026-08-10, ela já acusaria
 * três órfãos de comando ad-hoc que nunca tiveram dono: `2026-07-31-pre-mig169` (**33 MB**, que
 * escapa do regex do backup-db pelo sufixo), `orphan-fix-….json` e
 * `prediction-snapshots-locais-….tsv`.
 */
export function entradasSemDono(base = BASE) {
  return listar(base).filter((nome) => !FAMILIAS.some((f) => f.casa(nome)))
}

function familiaPorId(familiaId) {
  const familia = FAMILIAS.find((f) => f.id === familiaId)
  if (!familia) throw new Error(`família desconhecida em .backups: "${familiaId}" — declare em FAMILIAS`)
  return familia
}

/** Entradas de uma família, da mais recente para a mais antiga (stamp ISO ordena por nome). */
export function listarFamilia(familiaId, base = BASE) {
  const familia = familiaPorId(familiaId)
  return listar(base).filter((n) => familia.casa(n)).sort().reverse()
}

/**
 * O plano da poda, SEM tocar em nada: o que fica, o que sairia e o que é preservado por não ser
 * válido. Família com `classificar`: só as válidas contam para o `keep` e só elas podem sair —
 * pasta inválida nunca desloca uma válida nem é apagada aqui.
 */
export function planejarPoda(familiaId, { base = BASE } = {}) {
  const familia = familiaPorId(familiaId)
  const keep = keepDe(familia)
  const nomes = listarFamilia(familiaId, base)
  if (keep == null) return { keep, manter: nomes, apagar: [], preservados: [] }
  if (!familia.classificar) return { keep, manter: nomes.slice(0, keep), apagar: nomes.slice(keep), preservados: [] }

  const validos = []
  const preservados = []
  for (const nome of nomes) {
    const c = familia.classificar(path.join(base, nome))
    if (c.completo) validos.push(nome)
    else preservados.push({ nome, estado: c.estado, motivo: c.motivo })
  }
  return { keep, manter: validos.slice(0, keep), apagar: validos.slice(keep), preservados }
}

/**
 * Poda uma família e denuncia o que não tem dono.
 *
 * ⚠️ Chame ANTES de gravar o diretório novo, não depois. Cada execução deixa staging, e um
 * ensaio interrompido deixa igual — podar só no caminho de sucesso deixa de fora justamente as
 * execuções que mais acontecem enquanto se ajusta o script. (Exceção: `backup-db.mjs` poda no
 * FIM de propósito, porque lá o novo backup precisa ter passado na conferência antes de a gente
 * descartar um antigo que estava bom.)
 */
export function podar(familiaId, { base = BASE, log = console.log } = {}) {
  const familia = familiaPorId(familiaId)
  const plano = planejarPoda(familiaId, { base })
  const habilitado = !familia.exigeHabilitacao || process.env[familia.exigeHabilitacao] === "1"
  const apagados = habilitado ? plano.apagar : []
  const simulados = habilitado ? [] : plano.apagar

  for (const nome of apagados) fs.rmSync(path.join(base, nome), { recursive: true, force: true })
  if (apagados.length) {
    log(`🧹 retenção (${familia.id}): apagados ${apagados.length}, mantidos ${plano.keep}` +
      (familia.env ? ` — ajuste com ${familia.env}=<n>` : ""))
  }
  if (familia.exigeHabilitacao && plano.keep != null) {
    log(`🧹 retenção (${familia.id}) — ${habilitado ? "" : "SIMULAÇÃO, nada foi apagado: "}` +
      `${plano.manter.length} válido(s) mantido(s) (limite ${plano.keep}, ${familia.env})` +
      (simulados.length ? `, ${simulados.length} seriam apagados com ${familia.exigeHabilitacao}=1` : ""))
    for (const n of plano.manter) log(`     mantém  ${n}`)
    for (const n of simulados) log(`     apagaria ${n}`)
  }
  for (const p of plano.preservados) {
    log(`⚠️  ${familia.id}: ${p.nome} NÃO conta como backup (${p.estado}: ${p.motivo}) — preservado`)
  }

  const orfaos = entradasSemDono(base)
  if (orfaos.length) {
    log(`⚠️  ${orfaos.length} entrada(s) em .backups sem dono — nenhuma retenção as cobre:`)
    for (const o of orfaos.slice(0, 5)) log(`     ${o}`)
    if (orfaos.length > 5) log(`     … e mais ${orfaos.length - 5}`)
    log(`     Declare a família em scripts/lib/backups-retencao.mjs ou apague à mão.`)
  }
  return { apagados, simulados, manter: plano.manter, preservados: plano.preservados, orfaos }
}
