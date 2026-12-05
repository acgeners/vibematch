# Revisão e correção das notas da IA — proposta

**Estado:** decidido e **CONCLUÍDO em 05/12/2026** (as três decisões no fim: sim). No ar: #663 (migration
230, correção com motivo), #664 (tela de corrigir), #665 (migration 231, avaliação inteira e "Desfazer"),
#666 (migration 232, sinais da avaliação) e #667 (instrumentos leem a sugestão). O texto abaixo é a
proposta como foi aprovada; o estado de cada parte está em "Ordem de implementação".
**Escopo:** as notas dos atributos (`category_scores`) que a avaliação de IA produz, e o que a curadoria
pode fazer com elas. Não muda o prompt nem a régua: isso é a frente de qualidade da IA (P1–P5).

## O problema

Hoje toda avaliação de atributos para em `review_pending` até a curadora salvar. A revisão
(`components/ai-evaluation/ai-evaluation-review-form.tsx`) só deixa escolher, em cada critério, entre a
nota anterior e a sugerida. Não existe jeito de dizer "a IA errou, o certo é X": a página da obra trava os
atributos de obra avaliada (`work-form.tsx`) e "Reavaliar com IA" paga outra avaliação sem saber o que
estava errado.

**Medido** (backup de 29/11/2026 e nuvem em 05/12/2026):

- 2.740 avaliações concluídas; em 453 a curadora manteve ao menos um critério na nota anterior.
  **428 delas em maio**, quando a nota anterior era a da planilha; **25 de junho a dezembro**, 1,7% de 1.481.
- Nas 23 de junho até o backup, a avaliação nova quase sempre leu **mais** reviews que a anterior
  (ex.: 30 contra 23), e a nota mantida quase sempre é **mais alta**, sobretudo em Romance e Dinâmica
  (*Hooked on Captain Charming*: a IA sugeriu 7,5 e ficou 9). É a correção do P1 (intensidades
  comprimidas) feita pelo único caminho disponível.
- **Nenhum sinal automático prevê essas discordâncias:**

  | regra | avaliações que cairiam na revisão (desde 01/06) | das 23 discordâncias |
  |---|---|---|
  | menos de 4 reviews úteis no prompt | 205 (14,4%) | 3 |
  | confiança abaixo de 0,70 | 168 (11,8%) | 2 |
  | algum critério mudou 3+ pontos | 114 (8,0%) | 3 |
  | as três juntas | 391 (27,4%) | 6 |
  | obra marcada como lida | 382 (26,8%) | 9 |

- Mudança grande entre duas avaliações da IA é comum: o maior |Δ| entre a nova e a anterior tem mediana
  1,5 e p90 3. "Mudou muito" mede o ruído da IA, não uma avaliação quebrada.

**Defeitos do arranjo atual:**

1. **Mistura de avaliações na mesma obra.** Manter a nota antiga deixa critérios de avaliações (e versões de
   prompt) diferentes lado a lado, e a justificativa na tela fala de outro número. Hoje são **122 notas
   humanas em 51 obras** (76 `ai_edited` e 46 `manual`).
2. **Correção sem motivo.** A escolha não diz por quê, então não serve para medir nem corrigir a IA.
3. **Custo desproporcional.** Das 1.376 avaliações aceitas de junho até o backup, 23 tiveram alguma nota
   mantida; todas as outras exigiram o mesmo clique para nada mudar. Enquanto
   espera, a nota nova não vale (9 obras esperando em 05/12). E o "Gerar tudo" já aceita sem revisão, então
   a trava não é uniforme.

## O que muda

### 1. A avaliação entra inteira, sem revisão obrigatória

- Ao concluir, a avaliação é aceita inteira (como o "Gerar tudo" já faz): `category_scores` com
  `ai_accepted`, obra em `done`, recálculo marcado. **Critério com correção da curadoria não é
  sobrescrito** (seção 2).
- **"Desfazer esta avaliação"** na página da obra, só curadoria: volta às notas e justificativas da
  avaliação anterior, inteiras. É a trava contra avaliação quebrada (fonte fora do ar, reviews de outra
  obra) sem misturar avaliações.
- **Sinais viram informação, não bloqueio:** "leu menos de 4 reviews úteis", "confiança baixa" e "leu bem
  menos reviews que a anterior" aparecem na página da obra e num filtro da curadoria.
- A escolha por critério "antiga ou nova" sai da tela. O modal continua para VER a avaliação (resumo,
  justificativas, dados usados).

### 2. Correção por critério, com motivo

- **Só curadoria**, na página da obra, em "Notas por critério": "Corrigir" abre valor (grade de 0,5) e
  **motivo obrigatório**.
- **Régua do motivo:** fato sobre a obra ("o romance é central; a IA o leu como secundário"), nunca gosto
  ("eu daria 7"). Gosto entra pela avaliação pós-leitura, que ajusta só as notas da pessoa.
- **Tela:** "Corrigida pela curadoria · a IA sugeria 7,5", com o motivo no lugar da justificativa da IA
  (que continua acessível). Mesmo desenho do crédito que já existe (`lib/criteria/nota-autor.ts`).
- **Avaliação nova depois da correção:** a correção fica, e a tela mostra "IA nova: X · correção: Y".
  Retirar a correção é ação explícita.
- **Conteúdo Adulto** passa pelos mesmos limites de hoje (tags, classificação externa, versões das obras
  mixed). Se um limite impede o valor, a tela diz qual, e o conserto é na origem (a tag ou a curadoria de
  versões), não na nota.

### 3. Qual nota cada cálculo usa

| cálculo | usa | por quê |
|---|---|---|
| Nota Prevista, Bússola, filtros, ranking | a nota do catálogo, **com** a correção | é a melhor descrição da obra |
| ajuste pessoal (`attribute_bias`) | a sugestão da avaliação mais recente (**já é assim**, `getLatestAiEvaluationAttributes`) | mede a IA contra a leitura da pessoa |
| qualidade da IA (`gold-mae`, consistência, coerência) | a sugestão da IA | corrigir não pode melhorar a nota da IA |
| revisão do prompt (P1–P5) | o registro de correções | cada correção é um erro da IA com motivo |

- **Risco que sobra:** a curadora tende a corrigir obras que conhece, e o modelo da Nota Prevista aprende
  com as obras que ela leu. Com ~4 correções por mês o efeito é desprezível; medir (MAE da Nota Prevista
  com e sem as correções) quando passar de ~50.
- ✅ `scripts/gold-mae.ts` compara com a sugestão da IA em vigor desde o PR 4 (era `category_scores`, onde
  as correções inflariam o resultado da IA).

### 4. Persistência

- Tabela nova de correções: obra, critério, valor, motivo, quem, quando, avaliação vigente e sugestão da
  IA no momento, e se está ativa. Retirar não apaga a linha: o histórico é o registro de erros da IA.
- `category_scores.source` ganha `curator_corrected` (o CHECK `category_scores_source_valid` é lista
  fechada; a última versão está na migration 197).
- **Passivo (feito na migration 230):** as **76** notas `ai_edited` viraram correções ativas de origem
  `revisao_antiga`, sem mudar valor, para a passada única pós-revisão do prompt não apagá-las em silêncio.
  A curadora pode retirá-las quando quiser. As **46** `manual` **não** viraram correção: estão em obras
  sem avaliação da IA em vigor (não há nota da IA a corrigir), e travá-las bloquearia o formulário, que é
  o único jeito de dar nota a essas obras. Quem as protege é o PR 3: o aceite automático não sobrescreve
  nota `manual`.

## Ordem de implementação

1. ✅ **Migration 230** (#663): tabela de correções, CHECK ampliado, passivo das 76, e a proteção contra
   sobrescrita é um gatilho no banco (vale para todo escritor de `category_scores`).
2. ✅ **Correção na página da obra** (#664, no ar em 05/12): corrigir e retirar, crédito e motivo na
   tela.
3. ✅ **Aceite automático e "Desfazer esta avaliação"** (#665, migration 231, no ar em 05/12): a avaliação concluída
   entra inteira por gatilho no banco (nota `manual` não muda; correção vence), `review_pending` vira
   `done`, e desfazer volta à anterior inteira (sem anterior, a obra fica sem notas da IA). Decisões
   de 05/12: as 10 obras em `review_pending` são aceitas no deploy; o desfazer aparece também nas 389
   obras com uma avaliação só. A migration sobe ANTES do código.
   3b. ✅ **Sinais informativos** (#666, migration 232, no ar em 05/12): "leu poucas reviews" (menos
   de 4 úteis), "leu bem menos que a anterior" e "confiança baixa", no bloco da avaliação da página
   da obra e no filtro "Leu poucas reviews" de `/curation/works`. Informam, não bloqueiam.
4. ✅ **Instrumentos** (PR 4): `gold-mae.ts` compara com a sugestão da IA em vigor (não com
   `category_scores`); o painel de consistência mede a dispersão pela nota da IA (`notaDaIa`: a
   corrigida entra pela sugestão, a manual fica fora); `coherence-audit --tela` chama o crédito de
   "Corrigida pela curadoria", como a tela.

Custo: US$0. Nenhuma chamada paga.

## Decisões da curadora

1. Aceite automático para todas as avaliações? Recomendado: sim. As discordâncias medidas não seguem nem
   "obra lida" nem os sinais automáticos.
2. Motivo obrigatório na correção? Recomendado: sim. Sem ele a correção não serve para medir a IA.
3. As notas humanas antigas viram correções retiráveis? Decidido: sim. Na implementação, só as 76
   `ai_edited` (ver Persistência).
