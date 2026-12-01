import {
  BookOpen,
  IdCard,
  Brain,
  ChartNoAxesCombined,
  Database,
  FileText,
  Gauge,
  Globe,
  MessageSquarePlus,
  MessageSquareText,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldQuestion,
  Sparkles,
  Tags,
  Target,
  Wand2,
  Wrench,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import type { SettingsAccent } from "@/lib/settings-accent"

// Registry das seções do console /curation/settings — modelo "tópico → pilha".
// A camada 2 (sub-nav) lista os GRUPOS; clicar num grupo empilha os cards dos
// seus itens no conteúdo. Um accent por grupo (cor = hierarquia, não decoração).
// A metadata de navegação sai daqui; o CORPO de cada card vive em page.tsx.

// Cada chip declara QUE TIPO de metadado carrega — a UI pinta um por cor+ícone:
//   cost    → custo ($/tokens), com tier (grátis/barato/caro)
//   cadence → frequência de uso (Frequente/Ocasional/Raro · dev)
//   trigger → gatilho: a condição que dispara o uso (Quando faltam reviews…)
//   nature  → natureza: o que a etapa é / como age (Diagnóstico, Preferência)
export type SettingsChip =
  | { kind: "cost"; tier: "free" | "low" | "high"; label: string }
  | { kind: "cadence"; label: string }
  | { kind: "trigger"; label: string }
  | { kind: "nature"; label: string }

export interface SettingsSection {
  id: string
  /** Título curto (card + busca). */
  title: string
  /** Título (mais descritivo) do cabeçalho do card. Cai pro `title` se ausente. */
  panelTitle?: string
  /** Frase curta, sempre visível no card. */
  description: string
  /** Explicação longa — mostrada no popover do ⓘ / ao clicar no título. */
  help: string
  icon: LucideIcon
  chips?: SettingsChip[]
  /** Ferramenta pesada: card mostra resumo; conteúdo completo abre num "expandir"
   *  inline (?open=<id>), sem navegar pra outra página. */
  collapsible?: boolean
}

export interface SettingsGroup {
  /** Slug do grupo — vira o `?g=` e o alvo da sub-nav. */
  id: string
  label: string
  /** Frase curta ao lado do rótulo. */
  hint: string
  /** Texto do tooltip (ⓘ) do grupo, se houver. */
  info?: string
  /** Ícone do tópico no cabeçalho do grupo (server). */
  icon: LucideIcon
  /** Nome do ícone (string serializável) pra sub-nav client. */
  iconName: string
  /** Uma cor por grupo. */
  accent: SettingsAccent
  sections: SettingsSection[]
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: "notas",
    label: "Calibração das notas",
    hint: "acurácia das notas previstas",
    info: "Ajusta a acurácia das notas previstas. A calibração automática recalcula MAEs e pseudo-votos (roda sozinha ao salvar uma obra); Viés & atributos é diagnóstico e não altera nota. Atualize os embeddings antes.",
    icon: Gauge,
    iconName: "Gauge",
    accent: "violet",
    sections: [
      {
        id: "calibration",
        title: "Calibração automática",
        description:
          "MAEs e pseudo-votos são recalculados a partir dos dados reais sempre que um título é incluído ou alterado.",
        help: "Recalcula os MAEs (o erro médio da Nota Prevista) e os pseudo-votos bayesianos a partir de todas as obras que já têm nota manual. Roda sozinha sempre que você salva ou altera uma obra; o botão aqui força o recálculo na hora. Depende dos Embeddings estarem atualizados — o kNN usa a vizinhança vetorial das obras.",
        icon: Target,
        chips: [{ kind: "cost", tier: "free", label: "Grátis" }],
      },
      {
        id: "ai-bias",
        title: "Viés & atributos",
        panelTitle: "Viés & atributos",
        description:
          "Relatórios agregados (só leitura): viés sistemático do catálogo e saúde da Nota Prevista. Nenhum score é alterado.",
        help: "Detecta viés sistemático — quando a IA puxa um critério pra cima ou pra baixo no catálogo inteiro (ex.: subestimar “drama”) — e mostra a saúde da Nota Prevista com o offset dos atributos pós-leitura. É só diagnóstico; a única ação de escrita é regenerar os artefatos calibrados (TasteProfile + Ridge + alignment).",
        icon: ChartNoAxesCombined,
        chips: [{ kind: "nature", label: "Diagnóstico" }],
        collapsible: true,
      },
    ],
  },
  {
    id: "ia",
    label: "Gerado por IA",
    hint: "derivados por modelo, cacheados por obra",
    info: "Artefatos que a IA produz e guarda por obra — embeddings (OpenAI), sinopse canônica, resumo e digest de reviews (Claude). Regeneram sozinhos quando sinopse, tags ou critérios mudam. Rode-os após adicionar ou alterar obras; consomem tokens.",
    icon: Sparkles,
    iconName: "Sparkles",
    accent: "cyan",
    sections: [
      {
        id: "embeddings",
        title: "Embeddings",
        panelTitle: "Embeddings das obras",
        description:
          "Representação vetorial via OpenAI para 'obras parecidas' e kNN predictor. Cacheado por obra — só re-embeda quando sinopse/tags/critérios mudam.",
        help: "Cada obra é convertida num vetor pela OpenAI a partir da sinopse + tags + critérios. Esse vetor alimenta as “obras parecidas” e o kNN que a Calibração usa. É cacheado por obra: só re-embeda quando um desses inputs muda. Atualize-o antes de recalibrar as notas.",
        icon: Brain,
        chips: [{ kind: "cost", tier: "low", label: "OpenAI ~$" }],
      },
      {
        id: "synopsis-canonical",
        title: "Sinopse canônica",
        description:
          "Consolida múltiplas sinopses por obra em uma única canônica via Haiku — usada nos prompts de recomendação.",
        help: "Uma obra costuma ter várias sinopses (uma por fonte). Aqui o Haiku funde todas numa versão única e limpa, que passa a ser o texto oficial usado nos prompts de recomendação. Barato (Haiku) e independente das outras etapas.",
        icon: FileText,
        chips: [{ kind: "cost", tier: "low", label: "Haiku $" }],
      },
      {
        id: "review-synthesis",
        title: "Resumo de reviews",
        panelTitle: "Resumo de reviews",
        description:
          "Resume as reviews externas de cada obra num parágrafo de consenso, exibido na aba Notas & Avaliações.",
        // O DIGEST estruturado (Sonnet) saiu daqui em 2026-08-14 — virou a aba
        // "Digests" de /curation/works, onde dá pra ver quais obras estão na fila e
        // quantas reviews cada uma tem. O chip "Sonnet $$" saiu junto: esta seção
        // não gasta mais Sonnet, e chip de custo que não corresponde a gasto é a
        // pior espécie de rótulo.
        help: "Um parágrafo de consenso por obra (Haiku), a partir das reviews externas, mostrado na aba Notas & Avaliações. A destilação ESTRUTURADA das mesmas reviews — o digest que alimenta Recomendar, Veredito IA, Deep Dive e Chat — virou a aba Digests da Curadoria da Obra.",
        icon: MessageSquareText,
        chips: [{ kind: "cost", tier: "low", label: "Haiku $" }],
      },
    ],
  },
  {
    id: "fontes",
    label: "Fontes externas",
    hint: "Comix, Mangago e AnimePlanet",
    info: "Operação das fontes externas. Mantém capítulos, status e reviews do catálogo em dia, resolve o hid das obras da Comix (habilita a coleta de reviews) e testa a conexão de cada fonte — inclusive as que só passam via bypass do Cloudflare. Use quando obras novas estão sem reviews, ou quando uma fonte some.",
    icon: Globe,
    iconName: "Globe",
    accent: "amber",
    sections: [
      {
        id: "catalog-sync",
        title: "Capítulos e status",
        panelTitle: "Capítulos e status do catálogo",
        description:
          "Atualiza o último capítulo disponível e o status de publicação das obras nos status que você escolher.",
        help: "A página Acompanhamento só verifica as obras que você está lendo; o resto do catálogo ficava com capítulos e status da época em que foi cadastrado. Este lote usa a mesma checagem (Comix, Mangago e MangaUpdates) nas obras dos status marcados. Por padrão: Ongoing, Hiatus, Unknown e sem status. Concluídas e canceladas podem ser incluídas para corrigir erro de fonte: o status delas só muda pelo MangaUpdates. Não chama IA.",
        icon: RefreshCw,
        chips: [
          { kind: "cost", tier: "free", label: "Grátis" },
          { kind: "cadence", label: "Semanal" },
        ],
      },
      {
        id: "catalog-reviews",
        title: "Reviews do catálogo",
        panelTitle: "Reviews do catálogo",
        description:
          "Busca de novo as reviews de todas as obras ativas, pelas fontes já vinculadas, e mostra quais ganharam mais.",
        help: "Reviews novas aparecem com o tempo, e a avaliação da IA só viu as que existiam quando foi feita. Este lote busca de novo as reviews de todas as obras ativas (não só as em andamento: concluídas ganham tanto quanto) sem chamar IA. As que ganharam mais em proporção ao que a avaliação viu sobem para o topo da fila “Reviews novas” em Curadoria da Obra. É lento (~37 s por obra, por causa do Mangago) e precisa do Docker ligado; dá para parar e continuar depois.",
        icon: MessageSquarePlus,
        chips: [
          { kind: "cost", tier: "free", label: "Grátis" },
          { kind: "cadence", label: "Mensal" },
        ],
      },
      {
        id: "comix",
        title: "Comix",
        description:
          "A principal fonte de reviews — resolve os hids das obras pra habilitar a coleta.",
        help: "A Comix é a maior fonte de reviews do app, mas exige resolver o “hid” (o identificador interno) de cada obra pra habilitar a coleta. Aqui você resolve os hids pendentes, preenche à mão os que não casaram e roda um diagnóstico da conexão (FlareSolverr/Cloudflare) sem precisar abrir nenhuma obra.",
        icon: BookOpen,
        chips: [{ kind: "trigger", label: "Quando faltam reviews" }],
      },
      {
        id: "cloudflare-sources",
        title: "Fontes atrás do Cloudflare",
        description:
          "Mangago e AnimePlanet só respondem via bypass (FlareSolverr) — testa se estão puxando dados agora.",
        help: "Um fetch direto do Mangago ou do AnimePlanet volta 403 (challenge do Cloudflare), então as duas dependem do bypass pra funcionar. Diferente da Comix, que passa em texto puro. Aqui o canário puxa um detalhe real de cada uma: se vier o título, o bypass está funcionando; se não vier, a obra vai mostrar “fonte fora do ar” e é isso que este painel antecipa.",
        icon: ShieldAlert,
        chips: [{ kind: "trigger", label: "Quando uma fonte some" }],
      },
    ],
  },
  {
    id: "avancado",
    label: "Avançado / Manutenção",
    hint: "preferências e tarefas raras",
    info: "Preferências de criação e tarefas raras de manutenção: comportamento ao criar obras, consolidar/mesclar tags duplicadas e regenerar os arquivos de constantes a partir do banco.",
    icon: Wrench,
    iconName: "Wrench",
    accent: "slate",
    sections: [
      {
        id: "sync",
        title: "Sincronização de constantes",
        description:
          "Regenera os arquivos locais de constantes a partir do Supabase. Só precisa quando o schema/tabelas de constantes do DB mudam.",
        help: "Regenera os arquivos de constantes do código (critérios, status, plataformas…) a partir das tabelas do Supabase. Só é necessário quando o schema do banco muda — é uma tarefa rara, de manutenção/dev.",
        icon: Database,
        chips: [{ kind: "cadence", label: "Raro · dev" }],
      },
      {
        id: "on-create",
        title: "Comportamento na criação",
        description:
          "Liga/desliga as etapas de IA que rodam sozinhas ao salvar uma obra — Avaliação IA, Sinopse canônica, Inferência de tags, Resumo e Digest de reviews, o shadow de Interesse e os pesos automáticos.",
        help: "As chaves que controlam quando a IA gasta tokens sozinha. Avaliação IA, Sinopse canônica e Inferência de tags (Haiku) só rodam na CRIAÇÃO via “Buscar dados”. Resumo (Haiku) e Digest (Sonnet) de reviews rodam em QUALQUER save (criação e “Atualizar dados”) — desligá-los persiste as reviews sem a síntese paga, que você gera depois pela seção “Síntese de reviews”. O shadow de Interesse é um experimento A/B de dev que DOBRA o custo do Interesse na criação (fica desligado, salvo testes). Pesos automáticos é a mesma chave da Calibração automática: usa pesos inferidos do seu histórico e recalcula o catálogo ao alternar. Deixe desligado o que não quiser que dispare sem você pedir.",
        icon: Wand2,
        chips: [
          { kind: "nature", label: "Preferência" },
          { kind: "cost", tier: "low", label: "Haiku $" },
          { kind: "cost", tier: "high", label: "Sonnet $$" },
        ],
      },
      {
        id: "tags",
        title: "Consolidação de tags",
        panelTitle: "Consolidação de tags",
        description: "Revise clusters semânticos propostos pela IA e mescle tags duplicadas.",
        help: "A IA agrupa tags parecidas em clusters semânticos (ex.: “colegial”, “escola” e “vida escolar”). Você revisa cada cluster e decide mesclar as duplicadas numa tag canônica, mantendo o vocabulário de tags enxuto e consistente.",
        icon: Tags,
        chips: [{ kind: "cadence", label: "Ocasional" }],
        collapsible: true,
      },
      {
        id: "adult-audit",
        title: "Auditoria 18+",
        panelTitle: "Auditoria de classificação 18+",
        description:
          "Revise as obras que a 2ª opinião da IA não conseguiu confirmar — decida e o override vira verdade.",
        help: "As obras de sinal fraco (só tag genérica ou só nota, sem evidência de cena explícita nas reviews) que a 2ª opinião marcou como incertas. Aqui você confirma se cada uma é 18+ ou não; a escolha vira o override humano, que vence a classificação automática (migração 161). Some da lista assim que decidida.",
        icon: ShieldAlert,
        chips: [{ kind: "nature", label: "Curadoria" }],
        collapsible: true,
      },
      {
        id: "age-rating-conflicts",
        title: "Conflitos de classificação",
        panelTitle: "Conflitos de classificação etária",
        description:
          "Obras em que a classificação etária oficial diverge dos sinais da obra — defina a faixa ou deixe sem classificação.",
        help: "A classificação etária (Livre a 14 · 16 · 18) vem das plataformas de origem e é arredondada para cima. Entram aqui as obras em que ela não fecha com o resto: faixa oficial baixa com sinal adulto forte, produto normal E adulto sem a obra estar registrada como duas versões, decisão manual de 18+ contrária à faixa oficial. Enquanto o conflito está aberto, a obra fica sem faixa (ou com a provisória mostrada) e marcada \"em revisão\". Faixa 18 liga o 18+; versão com conteúdo explícito é 18 de qualquer jeito.",
        icon: IdCard,
        chips: [{ kind: "nature", label: "Curadoria" }],
        collapsible: true,
      },
      {
        id: "adult-score-tier",
        title: "Piso de nota 18+ (tags)",
        panelTitle: "Revisão do piso de adult_content por tag",
        description:
          "Tags que já marcam obras como 18+ mas nunca foram avaliadas se também garantem piso na NOTA adult_content.",
        help: "O flag is_adult (que esconde/avisa) e o piso da nota adult_content (0-10) são eixos independentes — uma tag pode ser forte o bastante pra marcar 18+ sem afirmar que há cena sexual MOSTRADA (ex.: BDSM, Big Breasts são avisos/atributos, não atos retratados). Esta fila junta as tags 18+ que nunca passaram por essa segunda decisão — parte do backlog é anterior à migração 174 (que criou o eixo), parte pode ser tag nova que escapou do enriquecimento automático. Decida por tag; a decisão vale para toda obra que a carrega, sem precisar reavaliar cada obra pela IA.",
        icon: ShieldQuestion,
        chips: [{ kind: "nature", label: "Curadoria" }],
        collapsible: true,
      },
      {
        id: "adult-bounds-drift",
        title: "Nota 18+ fora do piso/teto",
        panelTitle: "Drift entre a nota adult_content e o piso/teto atual",
        description:
          "Obras cuja nota adult_content persistida não respeita o piso/teto que as tags de HOJE implicam.",
        help: "O piso/teto de adult_content (lib/ai-evaluation/adult-content-rules.ts) só é aplicado NO MOMENTO da avaliação IA. Se uma tag muda depois (revisão na fila 'Piso de nota 18+', tag nova adicionada) a nota antiga não se atualiza sozinha — isto é a rede de segurança contínua pra esse drift (o que scripts/adult-content-retroactive-bounds.ts corrige em lote, uma vez). Corrigir aqui é determinístico e $0 de IA.",
        icon: Wrench,
        chips: [{ kind: "nature", label: "Curadoria" }],
        collapsible: true,
      },
    ],
  },
]

/** Grupo default (primeiro) quando não há `?g=`. */
export const DEFAULT_GROUP_ID = SETTINGS_GROUPS[0]?.id ?? ""

const ALL_SECTIONS = SETTINGS_GROUPS.flatMap((g) => g.sections)

/** Valida o `?g` contra os ids de grupo conhecidos (null se inválido/ausente). */
export function normalizeGroupId(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  return value && SETTINGS_GROUPS.some((g) => g.id === value) ? value : null
}

/** Valida o `?open` contra ids de seção colapsável (null se inválido/ausente). */
export function normalizeOpenId(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  return value && ALL_SECTIONS.some((s) => s.id === value && s.collapsible) ? value : null
}

export function findGroup(id: string): SettingsGroup | null {
  return SETTINGS_GROUPS.find((g) => g.id === id) ?? null
}

export function findSection(id: string): SettingsSection | null {
  return ALL_SECTIONS.find((s) => s.id === id) ?? null
}

/** Grupo que contém uma seção — usado pra resolver deep-links antigos (`?s=<item>`). */
export function groupIdOfSection(sectionId: string): string | null {
  return SETTINGS_GROUPS.find((g) => g.sections.some((s) => s.id === sectionId))?.id ?? null
}

export function panelTitleOf(section: SettingsSection): string {
  return section.panelTitle ?? section.title
}
