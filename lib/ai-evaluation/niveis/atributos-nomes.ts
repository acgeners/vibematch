// Nomes, tipos e grupos dos 15 atributos dos Níveis — a parte que NÃO sai da ferramenta (os níveis saem; ver
// `atributos-derivacao.ts`). Público: componente cliente pode importar.

/**
 * Atributos SEM ordem (decisão do plano da versão única, 27/12/2026, §1 e §2): Dinamismo, Época e Região são categorias;
 * quem precisa de número usa um indicador por categoria. Os outros 12 são ordenados, do primeiro ao último nível do enum.
 */
export const NIVEIS_CATEGORICOS = ["epoca", "regiao", "dinamismo"] as const

/** Os três que vêm do que os leitores dizem nas reviews (sistema, cabeçalho e seções 13–15). */
export const NIVEIS_DE_RECEPCAO = ["protagonista_marcante", "opiniao_protagonista", "arte"] as const

/** Nome de cada atributo como o sistema o escreve (título da seção, sem caixa alta). */
export const NIVEIS_NOMES: Record<string, string> = {
  romance: "Romance",
  dinamica: "Dinâmica entre protagonistas",
  conteudo_adulto: "Conteúdo Adulto",
  humor: "Humor",
  drama: "Drama",
  tragedia: "Tragédia",
  angustia: "Angústia",
  epoca: "Época",
  regiao: "Região",
  fantasia: "Fantasia",
  ficcao_cientifica: "Ficção científica",
  dinamismo: "Dinamismo",
  protagonista_marcante: "Protagonista Marcante",
  opiniao_protagonista: "Opinião sobre a protagonista",
  arte: "Arte",
}

export type NiveisTipo = "ordenado" | "categoria"

export interface NiveisAtributo {
  /** Campo na ferramenta (`romance`, `conteudo_adulto`…). */
  campo: string
  nome: string
  tipo: NiveisTipo
  /** Os níveis, na ordem do enum. Num atributo ordenado, o índice É a ordem (0 = o primeiro da tabela). */
  niveis: readonly string[]
  /** Campos obrigatórios além de nivel/baixa_confianca/justificativa (listas de ids, protagonista…). */
  extras: readonly string[]
  /** Número da seção no sistema (1–15). */
  secao: number
}

