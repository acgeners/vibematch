// Constantes PÚBLICAS do avaliador de níveis: as que a tela mostra (modelo, versão) e as que o custo usa. Sem o texto do
// sistema nem da ferramenta — esses moram em `config.ts`, que é só do servidor. Componente cliente importa daqui.

/** Rótulo da versão de prompt dos Níveis. Muda junto com qualquer byte do sistema, da ferramenta ou do montador. */
export const NIVEIS_PROMPT_VERSION = "niveis-b1" as const

/** Identificador da configuração (modelo + effort + prompt), gravado com cada resposta. */
export const NIVEIS_CONFIG_ID = "B-opus-5-5-medium" as const

export const NIVEIS_MODELO = "claude-opus-5-5" as const
export const NIVEIS_EFFORT = "medium" as const
export const NIVEIS_MAX_TOKENS = 16000
export const NIVEIS_FERRAMENTA_NOME = "registrar_atributos" as const

/** Os dois valores congelados em CONGELAMENTO.json (22/12/2026). O teste confere que os assets embutidos batem. */
export const NIVEIS_SHA256_CONGELADOS = {
  sistema: "85221d83d4b1218c6fc3ad193d5cd8e9bfe65a18ec0e72f70c5cc625a6fa9caf",
  ferramenta: "b2d4f2315f60316dbc4c3bae6b7e7d4e843d2375a36cda0f100e341a8613ec9e",
} as const

/** Preço do Opus 5.5 em US$ por milhão de tokens (entrada, saída, escrita e leitura de cache), como no executor. */
export const NIVEIS_PRECO_POR_MTOK = { entrada: 4, saida: 20, escritaCache: 5, leituraCache: 0.2 } as const
/** A API de lotes cobra metade. */
export const NIVEIS_DESCONTO_LOTE = 0.5
