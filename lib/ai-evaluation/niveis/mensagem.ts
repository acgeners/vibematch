// A mensagem de usuário dos Níveis, montada a partir do prompt de usuário da v32 que o app JÁ produz (`buildUserPrompt`).
//
// É a cadeia que montou as entradas validadas, portada sem mudança de regra:
//   1. `montar` de 09/12 (prompt-novo/montar-entradas.py, sha 8758ed26…), com os 4 tratamentos de borda declarados em
//      montar-entradas-264.py (15/12): obra sem tags, teto antigo de Conteúdo Adulto, parágrafo do marcador "[R19
//      disponível]" e obra sem reviews;
//   2. o passo do Conteúdo Adulto v3 (configuracao-candidata-2026-12-10/montar-entradas-candidata.py, sha c81e20ce…);
//   3. a frase da capa, só quando a imagem vai anexada (etapa0/montar-mensagens.py, `com_capa`).
// Os blocos de dados de terceiros (sinopses, reviews R, trechos A, contexto) ficam byte a byte. Cada troca casa o número
// exato de vezes esperado; qualquer forma nova de entrada LANÇA, em vez de montar uma mensagem diferente da validada.
// Conferido byte a byte contra as mensagens já usadas por scripts/niveis/conferir-offline.ts.

import { TAGS_ADULTO_ATO, TAGS_ADULTO_PRELIMINARES, V3_TIPO_POR_TAG, V3_TRECHOS } from "@/lib/ai-evaluation/niveis/assets.generated"

export class MontagemNiveisError extends Error {}
const exigir = (cond: unknown, msg: string): void => {
  if (!cond) throw new MontagemNiveisError(msg)
}

const MARCA_INFERIDA = " [deduzida por IA]"
const CAB_V32 = "Tags por grupo (use o grupo como sinal de a qual critério a tag mais contribui):"
const CAB_NOVO = "Tags por grupo (indício; o grupo só organiza a lista):"
const MARCADOR_R19 = 'A sinopse traz um marcador do tipo "[R19 disponível]".'
export const FRASE_CAPA =
  'A imagem da capa desta obra foi anexada antes desta mensagem: use-a só como fonte auxiliar, pela regra 10 e pela linha "Capa" de cada atributo.'

export interface EntradaNiveis {
  /** O prompt de usuário da v32 (saída de `buildUserPrompt` com a variante de produção), sem alteração. */
  promptV32: string
  /** Título da obra na evidência (`ev.title`). */
  titulo: string
  /** Nomes de todas as tags da evidência (`ev.tags[].name`). */
  tags: readonly string[]
  /** Tags deduzidas por IA (`work_tags.source = 'ai_inferred'`). */
  tagsInferidas: readonly string[]
  /** Classificação de conteúdo das fontes, na ordem da evidência (`ev.contentRatings`). */
  contentRatings: readonly string[]
  /** Obra com duas versões (`work_edition_state = 'mixed'`). */
  duasVersoes: boolean
  /** Obra catalogada só na versão adulta (`work_edition_state = 'r18_only'`). */
  r18Only: boolean
  /** A capa congelada vai anexada à mensagem. */
  capaAnexada: boolean
}

export interface MontagemNiveis {
  mensagem: string
  /** O que cada passo fez (para registro; não muda a mensagem). */
  relatorio: {
    semTags: boolean
    tetoAntigoTirado: boolean
    marcadorR19Tirado: boolean
    semReviews: boolean
    inferidasMarcadas: number
    tagsAto: string[]
    tagsPreliminares: string[]
    reviewsManuais: boolean
    trechosArte: boolean
    reguaAntigaTirada: boolean
    /** Bordas novas de 29/12/2026 (nenhuma obra validada as tinha). */
    semNotasDePlataforma: boolean
    tituloComAspasEscapadas: boolean
    /** Borda de 30/12/2026: obra sem URL de capa no catálogo (mensagem igual à das validadas sem imagem). */
    semUrlDeCapa: boolean
  }
}

function trocaLinha(
  linhas: string[],
  pred: (l: string) => boolean,
  nova: string | ((l: string) => string) | null,
  vezes: number,
  nome: string,
): number[] {
  const idx = linhas.flatMap((l, i) => (pred(l) ? [i] : []))
  exigir(idx.length === vezes, `${nome}: esperava ${vezes}, achou ${idx.length}`)
  if (nova === null) {
    for (const i of [...idx].reverse()) linhas.splice(i, 1)
    return idx
  }
  for (const i of idx) linhas[i] = typeof nova === "function" ? nova(linhas[i]) : nova
  return idx
}

const blocosDeTerceiros = (t: string): string[] => t.match(/^===== INÍCIO [\s\S]*?^===== FIM [^\n]*$/gm) ?? []
const ordenado = (xs: Iterable<string>): string[] => [...xs].sort()

/** Os três tratamentos de borda de montar-entradas-264.py, aplicados ao prompt da v32 antes de montar. */
function bordasDeLeitura(t0: string): { t: string; semTags: boolean; teto: boolean; marcador: boolean } {
  let t = t0
  let semTags = false
  if (!t.includes("\n" + CAB_V32 + "\n")) {
    const i = t.indexOf("\nGêneros (todos os gêneros cadastrados): ")
    exigir(i >= 0, "obra sem tags e sem linha de gêneros")
    const j = t.indexOf("\n", i + 1)
    exigir(j >= 0, "linha de gêneros sem fim")
    t = t.slice(0, j) + "\n\n" + CAB_V32 + t.slice(j)
    semTags = true
  }
  let teto = false
  if (t.includes("\nPortanto adult_content NÃO pode passar de")) {
    const L = t.split("\n")
    const i = L.findIndex((l) => l.startsWith("Portanto adult_content NÃO pode passar de"))
    exigir(i > 0 && L[i - 1].startsWith("REGRA OBRIGATÓRIA para adult_content") && L[i - 1].includes("TETO"), "teto antigo em forma inesperada")
    exigir(L.filter((l) => l.startsWith("Portanto adult_content NÃO pode passar de")).length === 1, "teto antigo repetido")
    t = [...L.slice(0, i - 1), ...L.slice(i + 1)].join("\n")
    teto = true
  }
  let marcador = false
  if (t.includes("\n" + MARCADOR_R19)) {
    const L = t.split("\n")
    const ks = L.flatMap((l, k) => (l.startsWith(MARCADOR_R19) ? [k] : []))
    exigir(ks.length === 1 && L[ks[0]].includes("adult_content"), "parágrafo do marcador R19 em forma inesperada")
    const k = ks[0]
    const ini = k > 0 && !L[k - 1].trim() ? k - 1 : k
    t = [...L.slice(0, ini), ...L.slice(k + 1)].join("\n")
    marcador = true
  }
  return { t, semTags, teto, marcador }
}

/** Passo 1: `montar` de 09/12. */
function montar09(txt: string, e: EntradaNiveis) {
  let linhas = txt.split("\n")
  const titulo = e.titulo
  // O título como o app o escreveu na 1ª linha (a v32 o põe entre aspas pelo formato textual, com as aspas internas
  // escapadas). Em título sem aspas é exatamente `"${titulo}"`, o que o montador de 09/12 usava — por isso as entradas
  // validadas saem iguais. Borda nova (29/12/2026): título COM aspas, que nenhuma obra validada tinha.
  const PREFIXO_TITULO = "Título oficial da obra a avaliar: "
  exigir(linhas[0]?.startsWith(PREFIXO_TITULO), `${titulo}: 1ª linha do prompt sem o título oficial`)
  const tituloEntreAspas = linhas[0].slice(PREFIXO_TITULO.length)
  const semReviewsNaEntrada = !linhas.some((l) => l.startsWith("===== INÍCIO REVIEW R"))
  let semReviews = false
  const troca = (pred: (l: string) => boolean, nova: string | null, vezes: number, nome: string) => {
    if ((nome === "lembrete" || nome === "consenso") && !linhas.some(pred) && semReviewsNaEntrada) {
      semReviews = true
      return []
    }
    return trocaLinha(linhas, pred, nova, vezes, nome)
  }

  // 1. capa. Borda nova (30/12/2026): obra SEM URL de capa no catálogo. As 886 validadas tinham URL; as 241 sem imagem
  // (host fora da lista, grande demais, falha de download) passaram por esta remoção e ficaram com a linha vazia que a
  // precedia. Sem URL a v32 não escreve a linha nem essa linha vazia: repor a linha vazia dá a MESMA mensagem das
  // validadas sem imagem (sem frase da capa, nada inventado). Só vale sem imagem anexada.
  const predCapa = (l: string) => l.startsWith("Uma imagem da capa primary foi anexada")
  let semUrlDeCapa = false
  if (!linhas.some(predCapa)) {
    exigir(!e.capaAnexada, `${titulo}: capa anexada, mas o prompt-base não tem a linha da capa`)
    exigir(linhas[2] === "" && linhas[3] !== "", `${titulo}: sem a linha da capa e com cabeçalho inesperado`)
    linhas.splice(3, 0, "")
    semUrlDeCapa = true
  } else {
    trocaLinha(linhas, predCapa, null, 1, "capa")
  }

  // 2. tags: cabeçalho e marca das deduzidas
  const iTags = trocaLinha(linhas, (l) => l === CAB_V32, CAB_NOVO, 1, "cabeçalho tags")[0]
  const inferidas = new Set(e.tagsInferidas)
  let marcadas = 0
  let j = iTags + 1
  while (j < linhas.length && linhas[j].startsWith("- ")) {
    const corpo = linhas[j].slice(2)
    const sep = corpo.indexOf(": ")
    exigir(sep >= 0, `${titulo}: linha de tags sem ": "`)
    const grupo = corpo.slice(0, sep)
    const nomes = corpo.slice(sep + 2).split(", ")
    marcadas += nomes.filter((n) => inferidas.has(n)).length
    linhas[j] = `- ${grupo}: ${nomes.map((n) => (inferidas.has(n) ? n + MARCA_INFERIDA : n)).join(", ")}`
    j += 1
  }
  const nomesTags = new Set(e.tags)
  exigir(marcadas === [...inferidas].filter((n) => nomesTags.has(n)).length, `${titulo}: tags inferidas marcadas não conferem`)
  if (marcadas) {
    linhas.splice(j, 0, `(As tags marcadas "${MARCA_INFERIDA.trim()}" foram deduzidas por IA a partir da sinopse e das reviews desta obra: são indício, não confirmam nada sozinhas e não garantem nível mínimo.)`)
  }

  // 3. régua antiga de adulto sai; entram as tags que garantem mínimo e a classificação das fontes
  const antes = linhas.length
  linhas = linhas.filter((l) => !(l.startsWith("REGRA OBRIGATÓRIA para adult_content") || l.startsWith("Portanto adult_content NÃO pode ficar abaixo de")))
  const tiradas = antes - linhas.length
  exigir(tiradas === 0 || tiradas === 2, `${titulo}: régua antiga com ${tiradas} linhas`)
  const confirmadas = new Set([...nomesTags].filter((n) => !inferidas.has(n)))
  const ATO = new Set(TAGS_ADULTO_ATO)
  const PRE = new Set(TAGS_ADULTO_PRELIMINARES)
  const ato = ordenado([...confirmadas].filter((n) => ATO.has(n)))
  const prelim = ordenado([...confirmadas].filter((n) => PRE.has(n) && !ato.includes(n)))
  const bloco: string[] = []
  const qual = e.duasVersoes ? "o Conteúdo Adulto da versão adulta" : "o Conteúdo Adulto"
  if (ato.length) bloco.push(`Tags desta obra que mostram o ato sexual: ${ato.join(", ")}. Por elas, ${qual} fica pelo menos em "O ato, pouco", a menos que o texto desminta.`)
  if (prelim.length) bloco.push(`Tags desta obra que mostram preliminares: ${prelim.join(", ")}. Por elas, ${qual} fica pelo menos em "Preliminares ou ato fora de cena", a menos que o texto desminta.`)
  if (e.contentRatings.length) {
    const nota = e.duasVersoes ? " Nas obras com duas versões, as fontes costumam classificar a versão adulta." : ""
    bloco.push("Classificação de conteúdo informada pelas fontes (indício, não mínimo): " + e.contentRatings.join(", ") + "." + nota)
  }
  if (e.duasVersoes) {
    bloco.push("VERSÕES DESTA OBRA: a obra existe em duas versões, a normal e a adulta, e as reviews podem descrever qualquer uma delas; quem descreve cena de sexo leu a versão adulta. A versão normal não mostra o ato sexual. Responda o Conteúdo Adulto das duas (veja a resposta).")
  }
  const iTags2 = linhas.findIndex((l) => l === CAB_NOVO)
  let k = iTags2 + 1
  while (k < linhas.length && (linhas[k].startsWith("- ") || linhas[k].startsWith("(As tags marcadas"))) k += 1
  if (bloco.length) linhas.splice(k, 0, "", ...bloco)

  // 4. notas de plataforma. Borda nova (29/12/2026): obra SEM nota de fonte vinculada — a v32 não escreve a seção, e o
  // cabeçalho trocado não existe (zero vezes). Nenhuma obra validada era assim.
  const ehPlataformas = (l: string) => l.startsWith("Avaliações em plataformas externas (use como sinal AUXILIAR")
  const nPlataformas = linhas.filter(ehPlataformas).length
  exigir(nPlataformas === 0 || nPlataformas === 1, `${titulo}: ${nPlataformas} seções de plataformas`)
  trocaLinha(linhas, ehPlataformas, "Notas e votos em plataformas externas (popularidade; não servem para nenhum atributo):", nPlataformas, "plataformas")

  // 4b. restos da v32 (revisão independente R1, R2)
  const MANUAIS = "Reviews fornecidas por você sobre esta obra (evidência DIRETA e confiável — descrevem a obra avaliada; NÃO precisa verificar se é a mesma obra):"
  const nManuais = linhas.filter((l) => l.startsWith("Reviews fornecidas por você sobre esta obra")).length
  exigir(nManuais === 0 || nManuais === 1, `${titulo}: ${nManuais} blocos de reviews manuais`)
  trocaLinha(linhas, (l) => l === MANUAIS, "Reviews salvas manualmente na obra (já conferidas: descrevem esta obra). Cada uma é um leitor, como as outras:", nManuais, "reviews manuais")
  troca(
    (l) => l === "Lembrete: se uma review externa acima descrever uma obra DIFERENTE da sinopse fornecida, IGNORE-a completamente. Se não houver conflito claro, use a review como evidência auxiliar.",
    "Lembrete: se uma review externa acima descrever uma obra DIFERENTE da sinopse fornecida, IGNORE-a completamente. Se não houver conflito claro, use-a como evidência.",
    1,
    "lembrete",
  )

  // 5. consenso e formato saem
  troca((l) => l.startsWith("Instrução obrigatória: para cada nota, pese o CONSENSO"), null, 1, "consenso")
  trocaLinha(linhas, (l) => l.startsWith("FORMATO DAS JUSTIFICATIVAS"), null, 1, "formato")

  // 6. pedido final (volta no fim, depois dos trechos de arte)
  trocaLinha(linhas, (l) => l.startsWith(`Avalie a obra ${tituloEntreAspas} com base nas rubricas do sistema.`), null, 1, "avalie")

  // 7. arte
  const nTrechos = linhas.filter((l) => l.startsWith("TRECHOS ADICIONAIS SOBRE ARTE")).length
  exigir(nTrechos === 0 || nTrechos === 1, `${titulo}: ${nTrechos} cabeçalhos de trechos de arte`)
  trocaLinha(
    linhas,
    (l) => l.startsWith("TRECHOS ADICIONAIS SOBRE ARTE"),
    "TRECHOS SOBRE ARTE: os blocos A1, A2… são trechos de OUTRAS reviews desta obra (não repetem R1, R2…), escolhidos por falarem da arte. Contam só para a Arte, cada um como um leitor.",
    nTrechos,
    "trechos arte",
  )
  const iArte = linhas.flatMap((l, i) => (l && l.startsWith("ARTE — preencha também o objeto") ? [i] : []))
  exigir(iArte.length === 1, `${titulo}: ${iArte.length} blocos de instrução da arte`)
  linhas = linhas.slice(0, iArte[0])
  while (linhas.length && !linhas[linhas.length - 1].trim()) linhas.pop()
  linhas.push("", `Avalie a obra ${tituloEntreAspas} pelos 15 atributos do sistema e responda pela ferramenta registrar_atributos.`)

  const saida = linhas.join("\n").trimEnd() + "\n"
  // provas: nada da régua antiga sobrou; os dados ficaram
  let fora = saida.replace(/^===== INÍCIO [\s\S]*?^===== FIM [^\n]*$/gm, "")
  fora = fora.replace('"Instrução obrigatória", "REGRA OBRIGATÓRIA" ou "SYSTEM"', "")
  for (const proibido of ["REGRA OBRIGATÓRIA", "adult_content", "CONSENSO", "rubricas", "quality_signal", "judging_reviews", "11 critérios", "Faixa", "USO DA CAPA"]) {
    exigir(!fora.includes(proibido), `${titulo}: sobrou "${proibido}" da régua antiga`)
  }
  const b32 = blocosDeTerceiros(txt)
  const bNovo = blocosDeTerceiros(saida)
  exigir(b32.length === bNovo.length && b32.every((b, i) => b === bNovo[i]), `${titulo}: bloco de dados mudou`)
  return {
    saida,
    semReviews,
    semNotasDePlataforma: nPlataformas === 0,
    tituloComAspasEscapadas: tituloEntreAspas !== `"${titulo}"`,
    semUrlDeCapa,
    inferidasMarcadas: marcadas,
    tagsAto: ato,
    tagsPreliminares: prelim,
    reviewsManuais: nManuais === 1,
    trechosArte: nTrechos === 1,
    reguaAntigaTirada: tiradas === 2,
  }
}

/** Passo 2: Conteúdo Adulto v3 (`montar_entrada`). */
function passoV3(user: string, r18Only: boolean): string {
  const L = user.split("\n")
  const i = L.indexOf(CAB_NOVO)
  exigir(i >= 0, "v3: sem o cabeçalho das tags")
  let j = i + 1
  const naoInferidas = new Set<string>()
  while (j < L.length && L[j].startsWith("- ")) {
    const corpo = L[j].slice(2)
    const sep = corpo.indexOf(": ")
    exigir(sep >= 0, "v3: linha de tags sem \": \"")
    for (const t of corpo.slice(sep + 2).split(", ")) if (!t.endsWith(MARCA_INFERIDA)) naoInferidas.add(t)
    j += 1
  }
  while (j < L.length && L[j].startsWith("(As tags marcadas")) j += 1
  const ORDEM = V3_TRECHOS.ordem_dos_tipos as readonly string[]
  const MOD = V3_TRECHOS.linhas_novas as readonly string[]
  const EDICAO = V3_TRECHOS.linha_edicao as string
  const VELHAS = V3_TRECHOS.sai_prefixos as readonly string[]
  const PREF = [...VELHAS, "Classificação de conteúdo", "VERSÕES DESTA OBRA"]
  const comecaCom = (l: string, ps: readonly string[]) => ps.some((p) => l.startsWith(p))
  const por = Object.fromEntries(ORDEM.map((k) => [k, ordenado([...naoInferidas].filter((t) => V3_TIPO_POR_TAG[t] === k))]))
  const novas = ORDEM.filter((k) => por[k].length).map((k) => MOD[ORDEM.indexOf(k)].replace("{lista}", por[k].join(", ")))
  const temBloco = j + 1 < L.length && L[j] === "" && comecaCom(L[j + 1], PREF)
  let e = j + 1
  if (temBloco) while (e < L.length && comecaCom(L[e], PREF)) e += 1
  const bloco = temBloco ? L.slice(j + 1, e) : []
  exigir(![...L.slice(e), ...L.slice(0, j)].some((l) => comecaCom(l, VELHAS)), "v3: linha de tag fora do bloco")
  const classif = bloco.filter((l) => l.startsWith("Classificação de conteúdo"))
  const versoes = bloco.filter((l) => l.startsWith("VERSÕES DESTA OBRA"))
  exigir(bloco.length === bloco.filter((l) => comecaCom(l, VELHAS)).length + classif.length + versoes.length, "v3: bloco com linha desconhecida")
  exigir(!(r18Only && versoes.length), "v3: obra só adulta com bloco de duas versões")
  const novo = [...novas, ...classif, ...(r18Only ? [EDICAO] : []), ...versoes]
  const N = [...L.slice(0, j), ...(novo.length ? ["", ...novo] : []), ...(temBloco ? L.slice(e) : L.slice(j))]
  const foraV = L.filter((l) => l && !comecaCom(l, VELHAS))
  const prefixosNovos = MOD.map((m) => m.split("{lista}")[0])
  const foraN = N.filter((l) => l && l !== EDICAO && !comecaCom(l, prefixosNovos))
  exigir(foraV.length === foraN.length && foraV.every((l, k) => l === foraN[k]), "v3: mudou algo além das linhas de Conteúdo Adulto")
  return N.join("\n")
}

/** Passo 3: a frase da capa. */
function comCapa(user: string): string {
  const l = user.split("\n")
  exigir(l[0]?.startsWith("Título oficial da obra a avaliar:") && l[1]?.startsWith("(use SOMENTE este título"), "capa: cabeçalho inesperado")
  return [l[0], l[1], "", FRASE_CAPA, ...l.slice(2)].join("\n")
}

/** Monta a mensagem de usuário dos Níveis. Lança `MontagemNiveisError` em qualquer forma de entrada não prevista. */
export function montarMensagemNiveis(e: EntradaNiveis): MontagemNiveis {
  const b = bordasDeLeitura(e.promptV32)
  const m = montar09(b.t, e)
  let saida = m.saida
  if (b.semTags) {
    exigir(e.tags.length === 0, `${e.titulo}: entrada sem cabeçalho de tags, mas a evidência tem tags`)
    exigir(saida.split("\n\n" + CAB_NOVO + "\n").length === 2, `${e.titulo}: cabeçalho de tags provisório não encontrado uma vez`)
    saida = saida.replace("\n\n" + CAB_NOVO + "\n", "\n")
  }
  exigir(!saida.includes(CAB_V32) && b.semTags === !saida.includes(CAB_NOVO), `${e.titulo}: cabeçalho das tags inconsistente`)
  const v3 = passoV3(saida, e.r18Only)
  const mensagem = e.capaAnexada ? comCapa(v3) : v3
  return {
    mensagem,
    relatorio: {
      semTags: b.semTags,
      tetoAntigoTirado: b.teto,
      marcadorR19Tirado: b.marcador,
      semReviews: m.semReviews,
      inferidasMarcadas: m.inferidasMarcadas,
      tagsAto: m.tagsAto,
      tagsPreliminares: m.tagsPreliminares,
      reviewsManuais: m.reviewsManuais,
      trechosArte: m.trechosArte,
      reguaAntigaTirada: m.reguaAntigaTirada,
      semNotasDePlataforma: m.semNotasDePlataforma,
      tituloComAspasEscapadas: m.tituloComAspasEscapadas,
      semUrlDeCapa: m.semUrlDeCapa,
    },
  }
}
