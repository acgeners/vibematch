import { z } from "zod"
import {
  PUBLICATION_STATUSES,
  PERSONAL_STATUSES,
  SYNOPSIS_QUALITIES,
  AI_EVAL_STATUSES,
} from "@/types/domain"
import { UNTRACKED_PERSONAL_STATUS } from "@/lib/constants/status-lookups"
import { normalizeAlternativeTitles } from "@/lib/titles/alternative-titles"

const scoreField = (label: string) =>
  z
    .number({ message: `${label} deve ser um número` })
    .min(0, `${label} mínimo: 0`)
    .max(10, `${label} máximo: 10`)
    .nullable()
    .optional()

export const platformRatingSchema = z.object({
  rating: z
    .number()
    .min(0)
    .max(10)
    .nullable()
    .optional(),
  vote_count: z.number().int().min(0).optional().default(0),
})

const extraPlatformRatingSchema = z.object({
  platform: z.string().trim().min(1).max(80),
  rating: z.number().min(0).max(10).nullable().optional(),
  votes: z.number().int().min(0).nullable().optional(),
})

const coverEntrySchema = z.object({
  url: z.string().url(),
  source: z.string().trim().min(1).max(80),
  isPrimary: z.boolean(),
})

// Capa arquivada (migration 163). `source` é rótulo, não chave: aceita vazio
// porque uma capa legada pode ter sido salva sem fonte e ainda assim precisa
// poder ser arquivada.
const archivedCoverEntrySchema = z.object({
  url: z.string().url(),
  source: z.string().trim().max(80).nullable().optional(),
  // Só para a tela: arquivada pela verificação semanal (link morto), não pela curadoria. O
  // servidor não grava isto — a marca mora em `work_cover_archive.archived_by` (migration 229).
  automatic: z.boolean().optional(),
})

const synopsisEntrySchema = z.object({
  source: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(5000),
  isPrimary: z.boolean(),
})

/**
 * Teto de itens por lista do formulário da obra.
 *
 * 🔴 É defesa contra NEGAÇÃO DE SERVIÇO, não regra de catálogo. `createWork` (qualquer conta) e
 * `updateWork` são endpoints públicos, e um array sem teto deixava um pedido de 1 MB gerar 500 mil
 * erros de validação: medido, +521 MB no zod 4.4.2, numa máquina de 1 GB. Desde o zod 4.6.6 o
 * tamanho é conferido ANTES dos itens, mas só quando o array tem `.max()` — sem ele a 4.6.7 ainda
 * gasta +272 MB no mesmo pedido. As duas coisas são necessárias.
 *
 * ⚠️ O carregador da edição (`dbWorkToFormValues`) valida com este schema e LANÇA: um teto abaixo
 * do que já existe no banco tranca a edição daquela obra. Por isso a folga é de ~10× sobre o maior
 * caso medido na nuvem em 2026-11-02 (1.087 obras): 40 títulos alternativos, 10 gêneros, 259 tags,
 * 9 notas de plataforma, 27 capas, 10 capas arquivadas, 6 sinopses. Folga não custa nada: com o
 * tamanho conferido antes, 2.500 itens inválidos geram um erro só.
 */
export const WORK_FORM_LIST_MAX = {
  alternative_titles: 400,
  genres: 100,
  tags: 2500,
  extra_platform_ratings: 100,
  covers: 300,
  archived_covers: 100,
  synopses: 60,
} as const

const listMaxMessage = (field: keyof typeof WORK_FORM_LIST_MAX, label: string) =>
  `No máximo ${WORK_FORM_LIST_MAX[field]} ${label}.`

// Objeto-base SEM a checagem de campo cruzado. Exportado porque o LOADER (que
// converte uma obra armazenada → valores do form pra edição) precisa parsear SEM
// lançar: se um dado corrompido (year_end < year) já existir no banco, você tem que
// conseguir ABRIR a obra pra corrigi-la — a rejeição vale só na SUBMISSÃO.
export const workFormBase = z.object({
  // ⚠️ `.trim()` ANTES do `.min(1)`: título só de espaço tem que reprovar, não virar "".
  // Ele estava só em `alternative_titles`, e foi por essa fresta que 3 obras entraram com
  // espaço nas pontas — invisível no HTML e bem visível ao colar num campo de busca.
  // Limpar o banco sem fechar a entrada é conserto que precisa ser refeito.
  title: z.string().trim().min(1, "Título obrigatório").max(500),
  original_title: z.string().trim().max(500).nullable().optional(),
  /**
   * 🔴 Quebra o que veio grudado ANTES de validar o tamanho, e o `.pipe` depois do
   * `.transform` é o que mantém o teto de 500 valendo sobre o TÍTULO, não sobre a lista
   * colada. Um alias composto ("A / B / C / D / E") chegava aqui como um valor só: passava
   * na validação, era gravado e vazava do card na tela. Dono da régua:
   * `lib/titles/alternative-titles.ts`.
   */
  alternative_titles: z
    .array(z.string())
    .max(WORK_FORM_LIST_MAX.alternative_titles, listMaxMessage("alternative_titles", "títulos alternativos"))
    .default([])
    .transform(normalizeAlternativeTitles)
    .pipe(
      z
        .array(z.string().min(1).max(500))
        .max(WORK_FORM_LIST_MAX.alternative_titles, listMaxMessage("alternative_titles", "títulos alternativos")),
    ),
  synopsis: z.string().max(30000).nullable().optional(),
  genres: z.array(z.string().max(100)).max(WORK_FORM_LIST_MAX.genres, listMaxMessage("genres", "gêneros")).default([]),
  tags: z.array(z.string().max(100)).max(WORK_FORM_LIST_MAX.tags, listMaxMessage("tags", "tags")).default([]),
  year: z.number({ message: "Ano deve ser um número" }).int().min(1900).max(2100).nullable().optional(),
  year_end: z.number({ message: "Ano deve ser um número" }).int().min(1900).max(2100).nullable().optional(),
  publication_status: z.enum(PUBLICATION_STATUSES).default("Unknown"),
  personal_status: z.enum(PERSONAL_STATUSES).default(UNTRACKED_PERSONAL_STATUS),
  // FKs canônicos (derivados do nome canônico no save). Opcionais aqui porque
  // o form ainda usa as colunas texto como binding; o server action faz a
  // conversão e grava ambos. Sairão obrigatórios após Fase 4.1.
  publication_status_id: z.number().int().nullable().optional(),
  personal_status_id: z.number().int().nullable().optional(),
  /**
   * "Status in Country of Origin" cru do MangaUpdates — FATO DA OBRA, e é dele que sai
   * `works.hiatus_kind` (migration 183). Até aqui este texto ia pra `observations`, que é
   * anotação PESSOAL do leitor: o fato da obra ficava guardado na linha de uma pessoa só.
   *
   * 🔴 O cliente manda só o TEXTO. `hiatus_kind` é derivado no SERVIDOR por `hiatusFieldsFor`
   * e nunca aceito daqui — `workFormSchema` alimenta uma `"use server"`, que é endpoint
   * público, e um veredito vindo de fora contradiria a nota que está do lado.
   */
  publication_status_note: z.string().max(4000).nullable().optional(),
  total_chapters: z.number().int().min(0).nullable().optional(),
  chapters_read: z.number().int().min(0).nullable().optional(),
  synopsis_quality: z.enum(SYNOPSIS_QUALITIES).nullable().optional(),
  observation_adjustment: z.number().min(-0.30).max(0.30).default(0),
  user_score: scoreField("Nota pessoal"),
  post_story_score: scoreField("História"),
  post_fl_score: scoreField("Female Lead"),
  post_ml_score: scoreField("Male Lead"),
  post_character_development_score: scoreField("Desenvolvimento dos Personagens"),
  post_pacing_score: scoreField("Ritmo"),
  post_art_visual_score: scoreField("Arte/Visual"),
  post_impact_immersion_score: scoreField("Impacto/Imersão"),
  post_originality_score: scoreField("Originalidade"),
  observations: z.string().max(2000).nullable().optional(),
  cover_url: z.string().url().nullable().optional().or(z.literal("")),
  ai_eval_status: z.enum(AI_EVAL_STATUSES).default("pending"),
  ai_justifications: z.record(z.string(), z.string()).optional().default({}),

  // Notas por critério
  romance: scoreField("Romance"),
  couple_dynamics: scoreField("Dinâmica do Casal"),
  fantasy: scoreField("Fantasia"),
  setting_era: scoreField("Ambientação Temporal"),
  action_adventure: scoreField("Dinamismo Narrativo"),
  adult_content: scoreField("Conteúdo Adulto"),
  protagonist: scoreField("Protagonista Marcante"),
  humor: scoreField("Humor"),
  drama: scoreField("Drama"),
  tragedy: scoreField("Tragédia"),
  angst: scoreField("Angústia"),
  // 🔴 LEGADO, aceito mas NÃO produzido. `fantasy_nobility` e `nobility` deixaram de ser
  // critérios de IA na migration 198; os campos continuam no schema porque o formulário de
  // CURADORIA ainda edita a nota histórica e o import antigo ainda pode trazê-los. Aceitar é
  // o lado seguro: recusar transformaria uma planilha de 2026-05 em erro de validação.
  // Nenhuma avaliação nova os escreve — a tool não os oferece (CRITERION_SLUGS).
  fantasy_nobility: scoreField("Fantasia/Nobreza (legado)"),
  nobility: scoreField("Nobreza (legado)"),

  // Plataformas externas
  mu_rating: z.number().min(0).max(10).nullable().optional(),
  mu_votes: z.number().int().min(0).nullable().optional(),
  ap_rating: z.number().min(0).max(10).nullable().optional(),
  ap_votes: z.number().int().min(0).nullable().optional(),
  cmx_rating: z.number().min(0).max(10).nullable().optional(),
  cmx_votes: z.number().int().min(0).nullable().optional(),
  extra_platform_ratings: z
    .array(extraPlatformRatingSchema)
    .max(WORK_FORM_LIST_MAX.extra_platform_ratings, listMaxMessage("extra_platform_ratings", "notas de plataforma"))
    .default([]),

  // Multi-source metadata (Fase 2)
  covers: z.array(coverEntrySchema).max(WORK_FORM_LIST_MAX.covers, listMaxMessage("covers", "capas")).default([]),
  // Capas que você apagou. Ficam fora de `covers` mas persistem, pra que
  // "Atualizar dados" não as traga de volta (migration 163).
  archived_covers: z
    .array(archivedCoverEntrySchema)
    .max(WORK_FORM_LIST_MAX.archived_covers, listMaxMessage("archived_covers", "capas arquivadas"))
    .default([]),
  synopses: z.array(synopsisEntrySchema).max(WORK_FORM_LIST_MAX.synopses, listMaxMessage("synopses", "sinopses")).default([]),

  // External source IDs (anilist, mangaupdates, myanimelist, kitsu, mangadex, comick, comix, animeplanet)
  // Persisted to work_external_ids so future "Atualizar dados" can rehydrate without a title search.
  external_ids: z.record(z.string().trim().min(1), z.string().trim().min(1)).default({}),
})

// Regra de campo cruzado: o ano de fim não pode ser anterior ao de início. Barra na
// ENTRADA MANUAL o dado corrompido (year_end < year) que virava RunLength negativo =
// outlier de dezenas de σ inflando a Nota Prevista (ver buildWork em
// server/actions/calculations.ts:256 e a memória do outlier de RunLength). O import NÃO
// é rejeitado aqui — ele SANITIZA no merge (lib/external/index.ts) pra uma fonte com ano
// ruim não bloquear a obra inteira.
const yearEndNotBeforeStart = (d: { year?: number | null; year_end?: number | null }) =>
  d.year == null || d.year_end == null || d.year_end >= d.year
const yearEndIssue = {
  message: "Ano de fim não pode ser anterior ao ano de início",
  path: ["year_end"],
}

export const workFormSchema = workFormBase.refine(yearEndNotBeforeStart, yearEndIssue)

export type WorkFormValues = z.infer<typeof workFormSchema>
export type WorkFormInput = z.input<typeof workFormSchema>

// 🔴 O `title` DERIVA do base — nunca redeclarado. Ele existe aqui só pra desfazer o
// `.partial()` (no update o título continua obrigatório); escrevê-lo à mão fazia esta
// cópia sobrescrever a do base em silêncio, e foi o que deixou a EDIÇÃO — o caminho mais
// usado dos dois — sem o `.trim()` que o formulário de criação tinha.
export const workUpdateSchema = workFormBase
  .partial()
  .extend({ title: workFormBase.shape.title })
  .refine(yearEndNotBeforeStart, yearEndIssue)

export type WorkUpdateValues = z.infer<typeof workUpdateSchema>

export const workStatusSchema = z.object({
  personal_status: z.enum(PERSONAL_STATUSES),
  personal_status_id: z.number().int().nullable().optional(),
  synopsis_quality: z.enum(SYNOPSIS_QUALITIES).nullable().optional(),
  observation_adjustment: z.number().min(-0.30).max(0.30).default(0),
  observations: z.string().max(2000).nullable().optional(),
  chapters_read: z.number().int().min(0).nullable().optional(),
  last_read_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .refine(
      (v) => v <= new Date().toISOString().slice(0, 10),
      { message: "A data não pode ser no futuro" }
    )
    .nullable()
    .optional(),
  user_score: scoreField("Nota pessoal"),
  post_story_score: scoreField("História"),
  post_fl_score: scoreField("Female Lead"),
  post_ml_score: scoreField("Male Lead"),
  post_character_development_score: scoreField("Desenvolvimento dos Personagens"),
  post_pacing_score: scoreField("Ritmo"),
  post_art_visual_score: scoreField("Arte/Visual"),
  post_impact_immersion_score: scoreField("Impacto/Imersão"),
  post_originality_score: scoreField("Originalidade"),
})

export type WorkStatusValues = z.infer<typeof workStatusSchema>
export type WorkStatusInput = z.input<typeof workStatusSchema>
