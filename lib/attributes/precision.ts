// ============================================================
// A PRECISÃO de cada atributo em níveis — a tabela oficial
// ============================================================
// Vale para o atributo EM GERAL (medido nos testes da configuração B contra leituras humanas), não para uma
// obra: a dúvida da IA numa obra é outra marca (`baixa_confianca`, o "?"). Textos definitivos da proposta de
// identidade aprovada (28/12/2026). Não derivam do sistema: são a conclusão das medições.

export type PrecisionClass = "confiavel" | "faixa" | "aviso" | "impreciso" | "sem_base"

export const PRECISION_LABEL: Record<PrecisionClass, string> = {
  confiavel: "alta",
  faixa: "boa",
  aviso: "média",
  impreciso: "baixa",
  sem_base: "ainda não conferida",
}

export const LEVEL_PRECISION: Record<string, { classe: PrecisionClass; texto: string }> = {
  romance: { classe: "aviso", texto: "Às vezes marca como “Central” um romance forte que divide espaço com outra trama." },
  dinamica: { classe: "impreciso", texto: "Ainda imprecisa: tende a ver a relação como mais saudável do que ela é." },
  conteudo_adulto: { classe: "faixa", texto: "Separa bem obras com e sem sexo mostrado; nos níveis intermediários pode errar." },
  humor: { classe: "impreciso", texto: "Ainda imprecisa: tende a ver mais humor do que há." },
  drama: { classe: "impreciso", texto: "Ainda imprecisa: tende a subestimar a profundidade emocional." },
  tragedia: { classe: "aviso", texto: "Pode errar em alguns casos: use com cautela." },
  angustia: { classe: "faixa", texto: "Separa bem obras leves de obras pesadas; entre níveis vizinhos pode errar." },
  epoca: { classe: "confiavel", texto: "Classificação confiável." },
  regiao: { classe: "confiavel", texto: "Classificação confiável." },
  fantasia: { classe: "faixa", texto: "Boa no geral; o nível exato às vezes vem um pouco acima." },
  ficcao_cientifica: { classe: "confiavel", texto: "Classificação confiável." },
  dinamismo: { classe: "aviso", texto: "Às vezes deixa de reconhecer obras movidas por objetivos e jornadas." },
  protagonista_marcante: { classe: "aviso", texto: "Pode errar em alguns casos: use com cautela." },
  opiniao_protagonista: { classe: "sem_base", texto: "Ainda não foi conferida com leituras humanas." },
  arte: { classe: "aviso", texto: "Reflete o que os leitores dizem da arte, não o desenho em si." },
}
