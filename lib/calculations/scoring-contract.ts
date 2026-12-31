import { SCORING_CRITERION_SLUGS } from "@/lib/calculations/scoring-features"

/**
 * O CONTRATO DO CÁLCULO: quem entra na Nota.IA tem de ser exatamente quem entra no Ridge.
 *
 * 🔴 POR QUE ISTO EXISTE — o defeito é de IMPLANTAÇÃO, e foi medido. O conjunto de critérios
 * que alimenta a **Nota.IA** sai do BANCO (`gpt.ts` itera `score_weights` filtrando
 * `is_active`), enquanto o que alimenta o **Ridge, a Bússola, os embeddings e a guarda de
 * `expected_score`** sai do CÓDIGO (`SCORING_CRITERION_SLUGS`, congelada). Os dois só
 * concordam por combinação — e deploy e migration são eventos SEPARADOS, então existe uma
 * janela em que discordam.
 *
 * Medido contra a nuvem em 2026-09-22, nos quatro estados do rollout dos 11:
 *
 *   A · código antigo + banco atual    → coerente
 *   B · código NOVO   + banco atual    → 🔴 Nota.IA sobre `fantasy_nobility`, Ridge sobre `fantasy`
 *   C · código antigo + banco pós-198  → 🔴 Nota.IA sobre `fantasy`, Ridge sobre `fantasy_nobility`
 *   D · código NOVO   + banco pós-198  → coerente
 *
 * Metade do contrato antigo e metade do novo na MESMA rodada. Hoje o dano seria quase
 * invisível (as duas colunas são cópias em 1.025 das 1.026 obras), e é justamente isso que o
 * torna perigoso: ele escreve `calculated_scores` do catálogo inteiro sem erro e sem log, e
 * cresce sozinho conforme avaliações reais chegam.
 *
 * ⚠️ FAIL-HARD de propósito. Recalc que não roda deixa nota velha na tela e `recalc_pending`
 * de pé — recuperável no minuto seguinte. Recalc híbrido grava número errado em 1.027 obras e
 * só é descoberto por quem for comparar. Entre as duas, a barulhenta é a certa.
 *
 * ⚠️ NÃO tem escape hatch, e é escolha: uma flag de "ignorar o contrato" viraria o caminho
 * normal no primeiro rollout apertado. Quem precisa rodar em estado misto muda o estado, não
 * a guarda.
 */
export interface ContratoDoCalculo {
  ok: boolean
  /** No código (Ridge) e AUSENTE dos pesos ativos ⇒ a Nota.IA ignora o critério. */
  faltandoNosPesos: string[]
  /** Ativo nos pesos e FORA do código ⇒ a Nota.IA conta um critério que o Ridge não vê. */
  sobrandoNosPesos: string[]
}

export function conferirContratoDoCalculo(
  weights: ReadonlyArray<{ slug: string; is_active?: boolean | null }>,
): ContratoDoCalculo {
  // `gpt.ts` filtra `is_active` — a comparação tem de ser sobre o MESMO recorte, senão a
  // guarda aprovaria um banco cujo conjunto ativo diverge e reprovaria um que só tem linha
  // desligada sobrando (que é inofensiva).
  const ativos = new Set(weights.filter((w) => w.is_active).map((w) => w.slug))
  const noCodigo = new Set<string>(SCORING_CRITERION_SLUGS)
  const faltandoNosPesos = [...noCodigo].filter((s) => !ativos.has(s))
  const sobrandoNosPesos = [...ativos].filter((s) => !noCodigo.has(s))
  return {
    ok: faltandoNosPesos.length === 0 && sobrandoNosPesos.length === 0,
    faltandoNosPesos,
    sobrandoNosPesos,
  }
}

/** A mensagem que o operador lê — diz o estado, o porquê e a saída. */
export function mensagemDeContratoQuebrado(c: ContratoDoCalculo): string {
  const partes: string[] = []
  if (c.sobrandoNosPesos.length)
    partes.push(`ATIVOS em score_weights e fora do cálculo: ${c.sobrandoNosPesos.join(", ")}`)
  if (c.faltandoNosPesos.length)
    partes.push(`no cálculo e NÃO ativos em score_weights: ${c.faltandoNosPesos.join(", ")}`)
  return (
    `recálculo ABORTADO: score_weights e SCORING_CRITERION_SLUGS descrevem critérios diferentes ` +
    `(${partes.join(" · ")}). A Nota.IA sairia de um conjunto e o Ridge de outro — metade do ` +
    `contrato antigo, metade do novo, em 1.027 obras, sem erro visível. Nada foi gravado e ` +
    `recalc_pending continua de pé. Isto é o estado ESPERADO entre o deploy e a migration 198: ` +
    `aplique a migration e o recálculo volta sozinho no gatilho seguinte.`
  )
}

/**
 * O CONTRATO DE SCORING que este código implementa — o nome que o banco confere antes de aceitar
 * resultado de recalc (`canonical_contract.scoring_contracts`, migration 202).
 *
 * `s9-fantasy-b-edicao-v2` =
 *   · os 9 de `SCORING_CRITERION_SLUGS` (`setting_era` e `angst` FORA);
 *   · Strategy B de `fantasy` (`fantasy-scoring-transition.ts`): o slot lê o legado
 *     `fantasy_nobility` quando existe e o `fantasy` real só como fallback;
 *   · obra `mixed` (migs 213/214): a PREVISÃO (Nota Prevista e Chance) é feita para as DUAS edições,
 *     cada uma com o `adult_content` DELA (`work_edition_scores`) — nula na edição sem nota, nunca a da
 *     outra. As colunas de sempre ficam com a edição padrão de quem recebe a nota (`defaultMixedEdition`,
 *     gravada em `expected_edition`); as duas vão em `expected_by_edition`;
 *   · o TREINO usa, para o rótulo de uma obra mixed, o `adult_content` da VERSÃO LIDA
 *     (`user_work_state.read_edition`, mig 216) — e, sem nota nessa versão, fica sem o atributo (nunca o
 *     da outra). Versão desconhecida (`null`) mantém o legado de `category_scores`.
 *
 * Linhagem: `s9-fantasy-b-v1` (sem regra de edição) → `s9-fantasy-b-edicao-v1` (previsão por edição,
 * treino SEMPRE no legado) → `-edicao-v2` (o treino passa a distinguir normal × R18). Linha gravada por
 * `s9-fantasy-b-v1` NÃO é lida como previsão de edição (`EDITION_AWARE_SCORING_CONTRACTS`). A mig 218 tira
 * `s9-fantasy-b-v1` e `s9-fantasy-b-edicao-v1` da lista do banco: só a v2 pode ser GRAVADA (a leitura não muda).
 *
 * 🔴 POR QUE EXISTE: o contrato de slugs logo acima compara CONJUNTOS — e em 02–03/10/2026 um
 * checkout sem a Strategy B passou por ele (o slot `fantasy` existe nos dois códigos; o que muda é
 * o VALOR que vai nele) e regravou a Nota Prevista do catálogo inteiro. Este nome muda quando a
 * SEMÂNTICA do scoring muda, e o banco recusa quem declara outro (ou nenhum).
 *
 * ⚠️ BUMP obrigatório, na MESMA mudança, quando mudarem: a lista de slugs do cálculo, a regra do
 * slot `fantasy`, ou qualquer coisa que faça o mesmo dado de entrada produzir outro resultado de
 * scoring. Junto vai uma migration atualizando `canonical_contract` (as duas versões na lista
 * durante a janela deploy × migration). `tests/unit/orchestration/contrato-canonico-pin.test.ts`
 * fixa este nome ao que ele descreve e à migration.
 */
export const SCORING_CONTRACT = "s9-fantasy-b-edicao-v2" as const

/**
 * O CONTRATO DOS NÍVEIS (migration 233) — o que este código GRAVA desde a troca dos atributos
 * (decisão da curadora, 30/12/2026, alternativa B):
 *   · as entradas de atributo da Nota Prevista são os 15 níveis da avaliação EM VIGOR
 *     (`current_attribute_levels`, configuração B / `niveis-b1`), um indicador por nível
 *     (`LEVEL_MODEL_FEATURES`, a forma "não linear" da etapa 5), sem a Nota da IA e sem o
 *     Alinhamento de Critérios; as demais entradas (média externa, votos, capítulos, Interesse,
 *     tags, status, origem, idade, duração) são as de sempre;
 *   · obra SEM avaliação válida (ou com a estrutura de versões mudada desde a avaliação) fica sem
 *     Nota Prevista e sem Chance, e fora do treino — nunca com a v32 no lugar;
 *   · Chance = P(nota ≥ 8) = 1 − Φ((8 − Prevista) / σ), σ = raiz do erro quadrático da validação
 *     cruzada honesta da própria Prevista (forma E, etapa 5);
 *   · obra mixed: as duas edições, cada uma com o Conteúdo Adulto DELA (nível da versão normal ou da
 *     adulta); o rótulo usa a versão lida (normal ⇒ nível da normal; senão, o da adulta).
 * `SCORING_CONTRACT` (v32) fica para os testes do caminho antigo e para o plano de volta.
 */
export const LEVEL_SCORING_CONTRACT = "n15-niveis-b1-v1" as const

/** O contrato que o recálculo de produção deste código grava (e que o preflight confere). */
export const ACTIVE_SCORING_CONTRACT = LEVEL_SCORING_CONTRACT
