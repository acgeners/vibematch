// ============================================================
// Avaliador de NÍVEIS (15 atributos) — configuração congelada
// ============================================================
// A configuração aprovada pela curadora (26–27/12/2026) é a **B no Opus 5.5 com effort medium**: o sistema 85221d83… e a
// ferramenta `registrar_atributos` b2d4f231…, byte a byte, com os parâmetros do executor que validou a versão única
// (`plano-versao-unica-2026-12-27/teste-medium/executar-vu.ts`). Nada aqui foi reformulado.
//
// 🔴 ISOLADO DA PRODUÇÃO. Nenhum caminho do app importa este diretório; a produção segue na v32 (Sonnet 5) até a troca
// autorizada. Guardado por tests/unit/ai-evaluation/niveis/isolamento-da-producao.test.ts.

// 🔴 Só do servidor (30/12/2026): este módulo carrega o sistema e a ferramenta inteiros. A tela lê `publico.ts` e o
// catálogo gerado (`catalogo.generated.ts`); guardado por tests/unit/attributes/prompt-fora-do-navegador.test.ts.
import "server-only"
import { FERRAMENTA_B_JSON, ORIGEM_DOS_ASSETS, SISTEMA_B } from "@/lib/ai-evaluation/niveis/assets.generated"
import {
  NIVEIS_CONFIG_ID,
  NIVEIS_EFFORT,
  NIVEIS_FERRAMENTA_NOME,
  NIVEIS_MAX_TOKENS,
  NIVEIS_MODELO,
  NIVEIS_PROMPT_VERSION,
} from "@/lib/ai-evaluation/niveis/publico"

export {
  NIVEIS_CONFIG_ID,
  NIVEIS_DESCONTO_LOTE,
  NIVEIS_EFFORT,
  NIVEIS_FERRAMENTA_NOME,
  NIVEIS_MAX_TOKENS,
  NIVEIS_MODELO,
  NIVEIS_PRECO_POR_MTOK,
  NIVEIS_PROMPT_VERSION,
  NIVEIS_SHA256_CONGELADOS,
} from "@/lib/ai-evaluation/niveis/publico"


export const NIVEIS_SISTEMA_SHA256 = ORIGEM_DOS_ASSETS.sistema.sha256
export const NIVEIS_FERRAMENTA_SHA256 = ORIGEM_DOS_ASSETS.ferramenta.sha256

export const NIVEIS_SISTEMA: string = SISTEMA_B
export const NIVEIS_FERRAMENTA_TEXTO: string = FERRAMENTA_B_JSON

export interface NiveisFerramenta {
  name: string
  description: string
  input_schema: {
    type: "object"
    properties: Record<string, NiveisPropriedade>
    required: string[]
  }
}
export interface NiveisPropriedade {
  type: string
  properties?: Record<string, { type: string; enum?: string[]; items?: { type: string; pattern?: string; enum?: string[] }; properties?: Record<string, { type: string; enum?: string[] }>; required?: string[] }>
  required?: string[]
}

/** A ferramenta como objeto. Parseada do texto congelado: a mesma serialização que o executor mandou. */
export const NIVEIS_FERRAMENTA: NiveisFerramenta = JSON.parse(FERRAMENTA_B_JSON) as NiveisFerramenta


/** Registro do que foi usado: vai junto de cada resposta (procedência). */
export function niveisConfiguracaoUsada(opts: { lote: boolean }) {
  return {
    configId: NIVEIS_CONFIG_ID,
    promptVersion: NIVEIS_PROMPT_VERSION,
    modelo: NIVEIS_MODELO,
    effort: NIVEIS_EFFORT,
    maxTokens: NIVEIS_MAX_TOKENS,
    ferramenta: NIVEIS_FERRAMENTA_NOME,
    toolChoice: "auto",
    raciocinio: "adaptativo (campo thinking omitido)",
    temperatura: "omitida",
    cacheDoSistema: "ephemeral",
    sistemaSha256: NIVEIS_SISTEMA_SHA256,
    ferramentaSha256: NIVEIS_FERRAMENTA_SHA256,
    lote: opts.lote,
  } as const
}
