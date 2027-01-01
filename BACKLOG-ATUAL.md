# Backlog atual

> **Reconciliado em 31/12/2026 sobre `main @ 765e5a22`; produção em `412c4019`** (`/api/health`, 31/12). Atualizado no mesmo dia com a Etapa 1 (P0-A local e plano da P0-B). Fonte única
> do que está ABERTO, agora priorizado de P0 a P5 e com um ID por pendência. As reconciliações anteriores (09/10 a
> 23/12), com todo o detalhe de cada linha, estão no git: `git show 83c51c96:BACKLOG-ATUAL.md`. Os documentos datados
> (`STATUS-*`, `PLANO-*`, `AUDIT_REPORT*`, `PROMPT-PROXIMA-SESSAO*` e `Auditoria/`) são história e suporte.
>
> **As três referências:** (1) este arquivo = backlog priorizado + status real do produto; (2) o registro de decisões
> (aprovadas, pendentes, contradições e mockups) = `Auditoria/planejamento-2026-12-31/DECISOES.md`, **local**, fora do
> git; (3) o mapa das anotações do Google Docs = `Auditoria/planejamento-2026-12-31/ANOTACOES-DOCS.md`, também local.
> Ao fechar ou abrir item, edite AQUI.
>
> 🔴 Este arquivo é versionado e o repositório é público: nada de dado pessoal, link privado, título de obra tirado
> das anotações pessoais ou detalhe de falha de segurança ainda aberta. Esses ficam nos arquivos locais.

## Como priorizar (decisão de 31/12/2026)

Hoje há uma usuária só. O produto está sendo usado e amadurecido, sem lançamento em preparo. A prioridade segue a
**consequência real** de cada problema: uma falha que permita mexer nos dados da conta principal conta agora, mesmo
sem outros usuários.

| Prioridade | O que entra |
|---|---|
| **P0** | Risco concreto hoje: gasto indevido ou não contabilizado, perda ou escrita indevida de dados, acesso indevido aos dados, defeito que inviabiliza função importante. Correções pontuais, não auditoria ampla. |
| **P1** | Consolidar o que existe: cadastro, fontes, reviews, geração de dados, avaliação, consistência entre telas, capítulos e status, acompanhamento, e a usabilidade que impede ou dificulta uma ferramenta. |
| **P2** | Qualidade das recomendações: semelhantes, perfil, Interesse, Nota Prevista e Chance, chat, Veredito, Deep Dive, coerência e explicação. Avaliar o resto do catálogo quando houver créditos. Sem reabrir o que já foi concluído sobre os 15 atributos e a fórmula da Nota Prevista. |
| **P3** | Identidade visual e experiência: design system, ícones, cores, explicações, ficha, Ranking, filtros, comparador, busca, acompanhamento, Preferências e Curadoria. |
| **P4** | Funcionalidades novas e melhorias futuras. |
| **P5** | Abertura ao público: papéis, planos, créditos, cobrança, visitante e onboarding de lançamento. **Congelada** até ela decidir retomar. |

**IDs por frente:** SEG acesso e privacidade · CUS custos e chamadas pagas · DAD proteção dos dados · CAD cadastro,
fontes e dados da obra · LEI acompanhamento de leitura · AVA avaliação dos atributos · REC recomendações e
previsões · UX identidade e experiência · OPS operação e documentação · NOV funcionalidades novas · COM abertura ao
público. Decisões usam DA-, DV-, DF- e os prefixos das origens (LV-D, ID-, FV4-, FI-, PP-, PUB-D), nunca "D1" solto.

**Estados:** Resolvido · Parcialmente resolvido · Pendente confirmado · Precisa verificar · Depende de decisão ·
Obsoleto · Melhoria futura · Congelado. "Precisa verificar" = nem o registro nem uma busca simples comprovam.
"Pendente confirmado" = conferido no código ou no banco, ou registrado com os arquivos inalterados desde então.
Proposta não é aprovação, aprovação não é implementação, implementação local não é publicação, publicação não é
validação.

## Status real do produto (31/12/2026)

| Área | Estado | Base |
|---|---|---|
| Publicação | Produção em `412c4019` (#688), 1.165 obras. `main` em `765e5a22`: #689–#693 mergeados e no ar só na 3000 | `/api/health` e git, 31/12 |
| Atributos | 15 em níveis (configuração B) desde 30–31/12 (#685). Avaliação v32 aposentada, com barreira em `lib/ai-evaluation/service.ts` | código, 31/12 |
| Catálogo avaliado | 643 de 1.156 obras com os níveis e 513 pendentes na contagem de 31/12 (o catálogo tem 1.165 hoje). As pendentes aparecem no Ranking com a Nota Prevista anterior, tracejada, como contorno temporário (#688) | registro, 31/12 |
| Avaliar pelo app | Só na 3000, com `NIVEIS_AVALIAR_NO_APP`; ~US$0,22 por obra avulsa (cache frio). Produção sem a flag | registro, 31/12 |
| Custo no log | Preço do Opus 5.5 ausente em produção: as avaliações em níveis entram com US$0 (CUS-01, corrigido só localmente). As avaliações por script não entram no log: o saldo exibido só fica certo reinformando o valor | código e nuvem, 31/12 |
| Nota Prevista e Chance | Ridge com os níveis; Chance = P(nota ≥ 8) derivada da Prevista (configuração E); Veredito fora da Prioridade (PUB-D1) | código, 31/12 |
| Backup | Completos em 27/12 (automático), 30/12 e 31/12, todos no iCloud; a falha de 13/12 não avisou ninguém (DAD-03) | `backup:conferir`, 31/12 |
| Capas | Agente semanal rodou em 20/12 e 27/12; 0 obras sem capa que carregue em 27/12 | log do agente |
| Banco local | Apagado desde 04/11; as ferramentas que dependem dele estão paradas (OPS-03) | registro |
| Etapa 1 (P0-A) | CUS-01, SEG-01, SEG-02, SEG-03 e SEG-04 corrigidos e testados na branch `fix/p0a-custos-e-autorizacao` (PR aberto, **sem merge nem deploy**). Plano da P0-B no registro local | 31/12 |
| Identidade visual | Nenhuma proposta implementada como base: `globals.css` e `tooltip.tsx` inalterados desde 28/12 | código, 31/12 |
| Usuárias | Uma, a curadora (mais uma conta de teste) | registro |

## Contagem das pendências abertas

Contadas a partir das tabelas abaixo; cada linha é uma pendência única, com as origens fundidas.

| Frente | P0 | P1 | P2 | P3 | P4 | P5 | Total |
|---|---|---|---|---|---|---|---|
| SEG | 4 | · | · | · | · | · | 4 |
| CUS | 4 | 1 | · | · | · | · | 5 |
| DAD | 1 | 3 | · | · | 1 | · | 5 |
| CAD | · | 8 | · | · | 1 | · | 9 |
| LEI | · | 4 | · | · | · | · | 4 |
| AVA | · | 5 | 3 | · | · | · | 8 |
| REC | · | 3 | 9 | · | · | · | 12 |
| UX | · | 4 | · | 14 | · | · | 18 |
| OPS | · | 6 | · | · | 1 | · | 7 |
| NOV | · | · | · | · | 8 | · | 8 |
| COM | · | · | · | · | · | 9 | 9 |
| **Total** | **9** | **34** | **12** | **14** | **11** | **9** | **89** |

| Estado | P0 | P1 | P2 | P3 | P4 | P5 | Total |
|---|---|---|---|---|---|---|---|
| Parcialmente resolvido | 5 | 2 | · | 1 | · | · | 8 |
| Pendente confirmado | 4 | 16 | 5 | 3 | · | · | 28 |
| Precisa verificar | · | 11 | 2 | 1 | · | · | 14 |
| Depende de decisão | · | 5 | 3 | 5 | · | · | 13 |
| Melhoria futura | · | · | 2 | 4 | 11 | · | 17 |
| Congelado | · | · | · | · | · | 9 | 9 |

## Backlog

### P0 — Correções críticas pontuais

| ID | Pendência | Estado | Origem | Depende de / decisão | Custo |
|---|---|---|---|---|---|
| **SEG-01** | Correção de autorização no perfil de gosto. **Corrigida e testada localmente**; falta publicar. | Parcialmente resolvido | PP-K1 (papeis-planos §3.2); ACHADOS Alto 1; reconferido 31/12 | publicar a branch fix/p0a-custos-e-autorizacao; detalhe em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md | US$0 |
| **SEG-02** | Privacidade nas telas sem sessão: preferências e perfil de gosto só de quem está vendo. **Corrigido e testado localmente**; falta publicar. | Parcialmente resolvido | PP-K2; reconferido 1 de 4 em 31/12 | publicar a branch fix/p0a-custos-e-autorizacao; detalhe em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md | US$0 |
| **SEG-03** | "Repetir execução": conferido que sem sessão não há chamada paga. A leitura da execução não conferia o dono; **corrigido e testado localmente**; falta publicar. | Parcialmente resolvido | PP-K5 | publicar a branch fix/p0a-custos-e-autorizacao; detalhe em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md | US$0 |
| **SEG-04** | Privacidade: "Suas notas de IA" exige login e usa só a conta da sessão, inclusive dentro do cache das contagens e da leitura das previsões do perfil (a conta é passada explicitamente). **Corrigido e testado localmente**; falta publicar. | Parcialmente resolvido | P0-A, 31/12 | publicar a branch fix/p0a-custos-e-autorizacao; detalhe em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md | US$0 |
| **CUS-01** | Preço do Opus 5.5 ausente da tabela: as avaliações em níveis entravam com US$0 no log. **Corrigido e testado localmente** (preço da página oficial, conferido em 31/12; teste que exige preço para todo modelo citado no código e o mesmo preço nas duas tabelas). Falta publicar e, com autorização, regravar o custo das 30 chamadas do app (US$4,61, script em ensaio). Regravar e reinformar o saldo não contam em dobro, em qualquer ordem. | Parcialmente resolvido | CHECKPOINT §3.4; medido na nuvem 31/12 (30 chamadas, US$4,61) | publicar a branch fix/p0a-custos-e-autorizacao; autorizar a gravação na nuvem; detalhe em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md | US$0 |
| **CUS-02** | Veredito em lote sem confirmação e sem teto para a curadoria, sobrescrevendo sem histórico; o texto "Conta uma execução do limite diário" é falso. | Pendente confirmado | ACHADOS Alto 5; reconferido 31/12 | plano da P0-B em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md; decisões fechadas (DA-21, DA-24, DA-28, DA-29) | US$0 |
| **CUS-03** | Chamadas pagas disparadas sem aviso (o chat regenera o perfil; review manual força digest; "Atualizar dados" força digest repetível) e confirmação de custo só na interface. Inclui o inventário curto dos gatilhos automáticos. | Pendente confirmado | ACHADOS médios (arquivos inalterados desde 28/12); Docs OUTROS | lista das automatizações pagas A1–A11 aprovada com condições (DA-33, Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md §3.1) | US$0 |
| **CUS-04** | Implementar a DV-09: preferências de confirmação por conta (individual, acima de um valor, lote com quantidade e custo total), custo visível sem popup, e limites aplicados no servidor com reserva (operações simultâneas, saldo conhecido, cascatas), sem chamada duplicada por clique. | Pendente confirmado | DV-09 (31/12); plano da P0-B | decisões fechadas em 31/12 (DA-18, DA-20 a DA-23, DA-27 a DA-29); plano em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md; exige migration (aplicar só com autorização) | US$0 |
| **DAD-01** | Ações destrutivas sem informar a consequência: excluir obra; excluir sub-grupo de tags ou mesclar tags (apaga preferências em cascata, e há como preservá-las); desfavoritar pelo coração (sai de todas as pastas, sem volta); arquivar sem desfazer. | Pendente confirmado | ACHADOS Altos 2–4 e médio; 3 reconferidos 31/12 | plano da P0-B em Auditoria/planejamento-2026-12-31/ETAPA-1-P0.md; decisões fechadas (DA-19, DA-25, DA-31, DA-32) | US$0 |

### P1 — Consolidação do funcionamento atual

| ID | Pendência | Estado | Origem | Depende de / decisão | Custo |
|---|---|---|---|---|---|
| **CUS-05** | Chamadas pagas feitas por scripts fora do app (lotes do avaliador de níveis, pilotos) não entram no controle financeiro do app: o saldo exibido só fica certo reinformando o valor lido no console da Anthropic. Registrado sem integração por ora. | Pendente confirmado | P0-A, 31/12 | decidido não integrar agora (31/12) | US$0 |
| **DAD-02** | Ações sem volta ou sem conferir erro: "Pular" sem caminho de volta e respondendo sucesso sem checar o erro; "Desmarcar tudo" apaga os "Pular"; excluir e arquivar obra não marcam recálculo. | Pendente confirmado | ACHADOS médio e baixos | DV-10 | US$0 |
| **DAD-03** | Backup: os de 27/12 (automático), 30/12 e 31/12 estão completos e no iCloud; falta avisar quando falhar (a falha de 13/12 só ficou no log) e entender a causa; Time Machine sem destino. | Parcialmente resolvido | backlog 23/12; backup:conferir 31/12 | Time Machine: escolher um disco | US$0 |
| **DAD-04** | Trabalho só nesta máquina: 12 branches locais com commits fora do GitHub (a cópia semanal criptografada no iCloud cobre). | Depende de decisão | backlog 23/12; backup:conferir 31/12 | descartar ou manter cada branch | US$0 |
| **CAD-01** | Trocar o vínculo externo não revê o que o vínculo anterior trouxe (reviews, nota, sinopse, capa); 2 obras esperam regerar a síntese e reavaliar. | Pendente confirmado | backlog 23/12 | desenho US$0; reavaliar é pago | US$0 · pago |
| **CAD-02** | Mapa do fluxo de geração de dados ao criar, atualizar e editar obra (o que roda, em que ordem, o que paga) e critérios para não regenerar digest, resumo e tags à toa. A criação já tem ordem fixa (#622) e digest e resumo têm gate de materialidade. | Parcialmente resolvido | Docs OUTROS; CLAUDE.md | liga a CUS-03 | US$0 |
| **CAD-03** | Buscas e vínculos que falham no MyAnimeList, Anime-Planet e Kitsu, e a frequência das falhas. Desde 11–14/11 as fontes lançam a falha e a reentrada busca só as que falharam. | Precisa verificar | Docs OBRA; backlog | — | US$0 |
| **CAD-04** | Tags: duplicação semântica (Award Winning × Award-Winning Work, conferido no catálogo gerado); caso de tag externa nova como BL (a fila "Tags novas" existe); work_tags.source nulo no formulário e no "Atualizar dados". | Pendente confirmado | Docs OUTROS e GERAL; backlog (Limpezas) | — | US$0 |
| **CAD-05** | "R19" falso na sinopse de 23 obras de versão única: conferir se a avaliação em níveis ainda lê essa linha; a limpeza da sinopse segue colando-a. | Precisa verificar | backlog 23/12 | — | US$0 |
| **CAD-06** | "Média externa" com dois números: a ficha imprime a média ponderada e as listas e o comparador, a bayesiana. Os votos já batem (16/11). | Depende de decisão | backlog 23/12; Docs FAVORITOS | qual número é a "Média externa" | US$0 |
| **CAD-07** | Avisos de conteúdo categóricos apoiados no relato de um único leitor (digest). | Precisa verificar | Docs OBRA | — | US$0 |
| **CAD-09** | Edição do ano: o fim do intervalo só é gravado com status Completed e é apagado nos demais; conferir se é o defeito anotado. | Precisa verificar | Docs OBRA; conferido no código 31/12 | — | US$0 |
| **LEI-01** | Status de publicação que não muda depois de atualizar, e obras em hiato ou entre temporadas (5 casos registrados). A regra "status pela tradução" (16/11) e o hiato na prática explicam parte. | Precisa verificar | Docs ACOMPANHAMENTO | — | US$0 |
| **LEI-02** | Botões da /reading que deixam de funcionar depois de atualizar uma obra. | Precisa verificar | Docs ACOMPANHAMENTO | — | US$0 |
| **LEI-03** | Próximo lançamento previsto também para obra concluída: a previsão não olha o status de publicação, só corta com 45 dias sem capítulo. | Pendente confirmado | Docs ACOMPANHAMENTO; conferido no código 31/12 | — | US$0 |
| **LEI-04** | Na /reading só há +/− para os capítulos lidos; na página da obra já dá para digitar. | Pendente confirmado | Docs ACOMPANHAMENTO; conferido no código 31/12 | — | US$0 |
| **AVA-01** | Respostas válidas ainda não importadas: as que passam pela convenção das listas (#689: 4 do piloto e 2 recusas no app); mais 3 inválidas e 1 obra sem avaliação em níveis válida. | Pendente confirmado | registrado 31/12 | importar é US$0; reenviar é pago | US$0 · pago |
| **AVA-02** | Não há como corrigir à mão um atributo em níveis: "Corrigir a nota" só serve às notas antigas. | Depende de decisão | Docs GERAL; conferido no código 31/12 | como corrigir um nível (régua, motivo, quem vence) | US$0 |
| **AVA-03** | Coerência de Conteúdo Adulto entre classificação externa, faixa etária e nível da IA: casos antigos de "Adult" lido como "Smut" e 3 casos anotados, a conferir na avaliação em níveis; 35 conflitos de faixa etária abertos. | Precisa verificar | Docs AVALIAÇÕES IA e GERAL; backlog 23/12 | os 35 conflitos, um a um | US$0 |
| **AVA-04** | Mixed: conferir se a avaliação em níveis grava a nota de Conteúdo Adulto por versão, e se a confirmação da R18 pela IA (lista de prompts que confirmam: só a v32) ficou sem caminho para avaliações novas. | Precisa verificar | backlog 23/12 (mixed e regra do c1); inferência | — | US$0 |
| **AVA-05** | Semântica do estado "unknown" de versão ("na dúvida, protege" liga o 18+): 3 obras. | Depende de decisão | backlog 23/12 (deferidos) | decisão de produto | US$0 |
| **REC-01** | Erro "Falha hidratando candidatos do ranking: URI too long": a busca manda até 200 ids numa requisição só (a hidratação por id já divide em 100). | Pendente confirmado | Docs RECOMENDAÇÕES; conferido no código 31/12 | — | US$0 |
| **REC-02** | /discover: os rótulos do controle estão invertidos; a ponta marcada "Similaridade" dá "A minha cara". Os botões de atalho estão certos. | Pendente confirmado | Docs OBRA (semelhantes); conferido no código 31/12 | — | US$0 |
| **REC-03** | "Rodar novamente" falha em execuções de ranking. | Pendente confirmado | ACHADOS baixo (não reconferido) | — | US$0 |
| **UX-01** | Textos que afirmam o que o código não faz: a Chance descrita como "modelo à parte… e o seu Interesse" (falso desde os níveis), o Interesse "vira feature do Ridge", glossário e guia incompletos. | Pendente confirmado | LV-D12; ACHADOS §4; CHECKPOINT §0.7 | a dúvida "agora × depois da troca" acabou: vale a configuração em vigor | US$0 |
| **UX-02** | Refinar nas vistas Cards e Bússola: o botão aparece, mas o diálogo só existe na Lista. | Pendente confirmado | Docs RANKING; conferido no código 31/12 (não visto na tela) | — | US$0 |
| **UX-03** | Sobreposições: contador de Gêneros e Tags sobre o botão, toasts sobre botões (canto inferior direito, sem afastamento), card da recomendação vencedora, textos de atributos que extrapolam. | Precisa verificar | Docs OBRA e RECOMENDAÇÕES | — | US$0 |
| **UX-04** | Menus e formulários que não fecham depois de salvar; toast de sucesso antes de a tela atualizar. | Precisa verificar | Docs OBRA | — | US$0 |
| **OPS-01** | Publicar #689–#693, mergeados em 31/12 e já na 3000: convenção das listas, avaliar em um clique, botão na identidade de IA, "Ficha incompleta" correta, gravação dos níveis resistente a banco lento. | Pendente confirmado | git e /api/health 31/12 (produção em 412c4019) | deploy é da usuária | US$0 |
| **OPS-02** | Banco gratuito saturado por work_card_counts (~1,5 s) e find_similar_works (~1,0 s) com avaliações em paralelo: causa os cancelamentos 57014 que o #693 só contorna. | Pendente confirmado | registrado 31/12 | — | US$0 |
| **OPS-03** | Ferramentas que dependem do banco local paradas desde 04/11 (consistency, contracts, test:db-*, smoke:logado, que já estava vermelho). | Depende de decisão | backlog 23/12 | recriar o stack local ou apontar os scripts de leitura para a nuvem | US$0 |
| **OPS-04** | Documentação defasada: no CLAUDE.md, a tabela das três listas de critério e as seções da v32 e da Arte da v32 descrevem o que foi aposentado; Auditoria/INDICE.md parado; MAPA-DADOS com cabeçalho antigo. | Pendente confirmado | backlog 23/12; conferido 31/12 (v32 aposentada em lib/attributes/v32-retired.ts) | — | US$0 |
| **OPS-05** | Proxy de imagens com 502 intermitente (não reproduzido em 03/12). | Precisa verificar | backlog 23/12 | — | US$0 |
| **OPS-07** | Disco quase cheio (1,6 GB livres em 31/12): o swap do macOS cresce com a pressão de memória e os caches de build dos worktrees mergeados somam ~4,2 GB regeneráveis. Limpeza segura listada, nada apagado. | Pendente confirmado | medição de 31/12 | limpeza autorizada por você; lista em Auditoria/planejamento-2026-12-31/DISCO-2026-12-31.md | US$0 |

### P2 — Qualidade das recomendações

| ID | Pendência | Estado | Origem | Depende de / decisão | Custo |
|---|---|---|---|---|---|
| **AVA-06** | Avaliar com os níveis as obras restantes (~513 em 31/12), inclusive as 22 da limpeza de reviews alheias e as com poucas reviews que ainda estiverem pendentes. | Depende de decisão | memória 31/12; backlog 23/12 | créditos e autorização | ~US$0,06/obra em lote (≈US$31) ou ~US$0,22/obra avulsa [inferência] |
| **AVA-07** | 40 das 343 obras avaliadas antes da etapa prioritária podem estar comprometidas (35 com evidência magra, 5 com mudança no banco) e 77 têm risco só em Conteúdo Adulto. Recoletar as 40 antes de decidir. | Precisa verificar | registrado 31/12 | decidir depois de recoletar | US$0 · pago |
| **AVA-08** | Revisar o limite de 30 reviews por avaliação e a seleção da evidência (vale também para os níveis; o prompt corta em 30). | Melhoria futura | backlog 23/12 (QIA-P2) | antes de uma reavaliação ampla | US$0 offline |
| **REC-04** | Obras semelhantes: qualidade, o que determina a semelhança, explicações, relação com Bússola e Descobrir (investigação registrada em 30/12). | Depende de decisão | backlog 23/12; Docs OBRA | quando retomar | US$0 medir · re-embed ~US$0,03 |
| **REC-05** | Ferramentas que discordam na mesma obra e no mesmo dia (Veredito 86 e 1º lugar × Deep Dive 50, "pular"): entender objetivo, dados e critério de cada uma, sem presumir que devam coincidir. | Pendente confirmado | Docs RECOMENDAÇÕES | — | US$0 (ler o gravado) |
| **REC-06** | O que Chat, Veredito, Deep Dive, desempate e perfil recebem hoje: os prompts foram escritos para as 9 notas da v32 (legenda de faixas, notas por critério). | Precisa verificar | inferência a partir do CLAUDE.md | — | US$0 |
| **REC-07** | O Veredito não fica desatualizado quando os níveis são avaliados nem quando o perfil muda (só edição, "Atualizar dados", avaliação antiga e review manual o marcam). | Pendente confirmado | Docs GERAL; conferido no código 31/12 | decidir a regra | US$0 |
| **REC-08** | Previsão de Interesse ~0,45 coração abaixo da sua nota (medido 04/12); métricas de qualidade contra as marcações manuais na Curadoria. | Pendente confirmado | backlog 23/12; Docs SETTINGS e AVALIAÇÕES IA | — | US$0 medir |
| **REC-09** | Chat sem acesso a avaliações e recomendações anteriores nem ao status pessoal; ele recorta em silêncio às não lidas (filtro padrão). | Pendente confirmado | Docs RECOMENDAÇÕES; conferido no código 31/12 | — | US$0 desenho |
| **REC-10** | As tags mostradas nas recomendações são as 3 ou 6 primeiras, sem explicação de como foram escolhidas. | Pendente confirmado | Docs RECOMENDAÇÕES; conferido no código 31/12 | — | US$0 |
| **REC-11** | Perfil de gosto v9 preparado em 19/12 numa branch local, não publicado. | Depende de decisão | backlog 23/12 | publicar ou descartar | pago ao regenerar |
| **REC-12** | Chance e Bússola: medição prospectiva adiada até 30+ previsões resolvidas; coortes congeladas sem análise. | Melhoria futura | backlog 23/12 (deferidos) | o gatilho | US$0 |

### P3 — Identidade visual e experiência de uso

| ID | Pendência | Estado | Origem | Depende de / decisão | Custo |
|---|---|---|---|---|---|
| **UX-05** | Base visual (tokens, componentes, marcas, explicações): nenhuma proposta implementada; aguarda as decisões DV. | Depende de decisão | DECISOES.md; CHECKPOINT §4 | DV-01 a DV-12, DV-17 | US$0 |
| **UX-06** | Ficha dos atributos (proposta revisada em 30/12, a única medida sobre os níveis reais). | Depende de decisão | ficha-atributos-revisao | DV-13 | US$0 |
| **UX-07** | Filtros: os 4 grupos e a faixa de duas alças estão no ar, mas dentro da aba "Notas", sem a aba própria aprovada nem a v3; com o painel recolhido só aparece a contagem (o componente dos chips existe e não é usado). | Parcialmente resolvido | CHECKPOINT §0.4; Docs GERAL; conferido no código 31/12 | DV-14 | US$0 |
| **UX-08** | Ranking e comparador: layout, colunas, legibilidade, níveis, conteúdo do cartão, régua do tracejado; o "hoje" das propostas é anterior aos níveis. | Depende de decisão | Docs RANKING; ID-6 e ID-7; CHECKPOINT §0.3 | DV-05, DV-06, DV-15 | US$0 |
| **UX-09** | Busca global: estado vazio e resultados (abre vazia desde 11/08; revista no #623). | Precisa verificar | Docs GERAL | — | US$0 |
| **UX-10** | Acompanhamento: sem expandir/recolher todos; obras abrem na mesma aba; distinguir status de publicação, status pessoal e progresso; rever os nomes "Alcançando" e "Definir". | Pendente confirmado | Docs ACOMPANHAMENTO; conferido no código 31/12 | nomes dos grupos | US$0 |
| **UX-11** | Página da obra: controles de avaliar e reavaliar; observações da obra × anotações pessoais (não há campo de observação da obra); explicar o "Ajuste" (hoje só title=); avaliações externas; curadoria × leitura na mesma página (PP-P11). | Depende de decisão | Docs OBRA; PP-P11 | DV-18 | US$0 |
| **UX-12** | Preferências e Curadoria: menu da Curadoria, diagnóstico da Comix mais à mão, métricas do Interesse, ícone ✨ da ênfase 2×. | Depende de decisão | Docs SETTINGS e PREF | DV-07 | US$0 |
| **UX-13** | O ⓘ feito com Tooltip não abre no toque (celular). | Pendente confirmado | ACHADOS médio (tooltip.tsx inalterado) | DV-17 | US$0 |
| **UX-14** | Logo vazio no login e no cadastro do celular (IDs fixos do SVG). | Pendente confirmado | referência do onboarding | — | US$0 |
| **UX-15** | Organização de Minha Conta e personalização do avatar. | Melhoria futura | Docs OUTROS | — | US$0 |
| **UX-16** | Ilustrações de Época e Angústia; a arte de Fantasia é provisória. | Melhoria futura | backlog 23/12 | design | US$0 |
| **UX-17** | Pequenas do plano de 22/08: loading.tsx em 5 rotas, mobile-nav sem /my-list, textos de 6–9 px, jsx-a11y desligado. | Melhoria futura | backlog 23/12 | quando a área for tocada | US$0 |
| **UX-18** | Status pessoais agrupados no filtro do Ranking (a /my-list já agrupa em prateleiras). | Melhoria futura | Docs GERAL; conferido no código 31/12 | — | US$0 |

### P4 — Novas funcionalidades e melhorias futuras

| ID | Pendência | Estado | Origem | Depende de / decisão | Custo |
|---|---|---|---|---|---|
| **DAD-05** | Backup gerenciado do Supabase (PITR, plano pago). | Melhoria futura | deferido 22/08 | decidir fora de incidente ou com o banco perto do teto | US$25/mês |
| **CAD-08** | Mangago reconhece a página 404, mas não grava o código morto (1 obra em 14/11). | Melhoria futura | backlog 23/12 | decisão de 14/11: deixar | US$0 |
| **OPS-06** | Limpezas: colunas legadas da Nota.Calc, preferred_mixed_edition e interest_shadow_on_create sem leitor; LOW_EVIDENCE_CONFIDENCE_CAP nunca disparou. | Melhoria futura | backlog 23/12 (Limpezas) | exigem migration | US$0 |
| **NOV-01** | Aba de personagens. | Melhoria futura | Docs NOVOS | — | — |
| **NOV-02** | Seguir uma obra para ser avisada de mudança de status. | Melhoria futura | Docs GERAL | — | — |
| **NOV-03** | Observações pessoais visíveis no Acompanhamento, para decidir o que retomar (hoje só na prévia do título). | Melhoria futura | Docs ACOMPANHAMENTO; conferido no código 31/12 | — | US$0 |
| **NOV-04** | Sugerir obras fora do catálogo para ampliar os dados do modelo de gosto. | Melhoria futura | Docs NOVOS | — | a medir |
| **NOV-05** | Filtros padrão no Ranking (presets existem, nenhum vira padrão). | Melhoria futura | Docs RANKING; conferido no código 31/12 | — | US$0 |
| **NOV-06** | Buscar obras parecidas a partir de uma obra de referência dentro do Ranking (o /discover por sementes já faz fora dele). | Melhoria futura | Docs RANKING | — | US$0 |
| **NOV-07** | Compilador de preferências, gosto segmentado e eixo de trope. | Melhoria futura | backlog 23/12 (deferidos) | o gatilho de cada um | — |
| **NOV-08** | Atualização periódica dos dados externos e telemetria de erro do cliente. | Melhoria futura | plano de 22/08 | — | US$0 |

### P5 — Abertura ao público (congelada)

| ID | Pendência | Estado | Origem | Depende de / decisão | Custo |
|---|---|---|---|---|---|
| **COM-01** | Papéis, planos e créditos: PP-P1 a P13 (modelo comercial, crédito avulso, classificação das funções novas, cota do assinante, Nota Prevista do leitor, vocabulário). | Congelado | papeis-planos-ia §3.2 | retomar por decisão da usuária | — |
| **COM-02** | Botões que aparecem e falham para quem não é curador; telas que prometem compra ou crédito que não existe. | Congelado | PP-K3, PP-K4 (parte), A1–A8, C, H | PP-P6, PP-P7 | US$0 |
| **COM-03** | Leitor cadastrar obra pela busca; enriquecimento de tags na criação por quem não é curador. | Congelado | PP-P8, PP-K6 | — | US$0 |
| **COM-04** | Primeiro acesso e onboarding: acabamento das boas-vindas, gêneros em inglês, achados da referência visual do onboarding, revisão do primeiro acesso, referências de conteúdo adulto, conta, créditos e integração de IA. | Congelado | backlog 23/12; referência do onboarding; Docs NOVOS | — | US$0 |
| **COM-05** | SMTP e recuperação de senha em produção (retomar pelo domínio + Resend). | Congelado | decisão 19/08 | primeira conta real que não seja da dona | ~R$40/ano |
| **COM-06** | Multiuser: Passo 2 (works_owner) e Fase 3 (calculated_scores por pessoa, attribute_bias hierárquico). | Congelado | decisão 14/07 | primeiro assinante real | — |
| **COM-07** | Pedidos de curadoria: faixa do "cadastrar pelo nome", "meus pedidos", "Atendi" × "Descartar". | Congelado | CLAUDE.md | 2º pedido de conta que não seja a dona | US$0 |
| **COM-08** | Apagar conta deixa linhas órfãs (não há "excluir conta" no app). | Congelado | riscos latentes 17/11 | — | US$0 |
| **COM-09** | O que o visitante pode abrir pela URL. | Congelado | PP-P12 | — | US$0 |

## Fechados ou absorvidos nesta reconciliação (31/12/2026)

As linhas do backlog de 23/12 que não viraram pendência própria. Não reabrir sem evidência nova. As anotações do
Google Docs resolvidas ou obsoletas estão no mapa local (`Auditoria/planejamento-2026-12-31/ANOTACOES-DOCS.md`: 23
resolvidas, 1 obsoleta, 13 parcialmente resolvidas, de 91).

| Linha de 23/12 | Estado | Motivo ou destino |
|---|---|---|
| Publicar o `main` (#678–#680) | Resolvido | no ar desde `412c4019` |
| Qualidade das avaliações por IA: P1 (extremos comprimidos) e P4 (nota × justificativa × regra) | Obsoleto | a v32 foi aposentada; os níveis substituíram a escala 0–10 (`lib/attributes/v32-retired.ts`) |
| Qualidade das avaliações por IA: P2 (evidência fora do prompt) | absorvido | AVA-08 |
| Qualidade das avaliações por IA: P3 (origem e edição da evidência) | absorvido | CAD-04 (origem das tags) e AVA-04 (edições) |
| Qualidade das avaliações por IA: P5 (validação) e `scripts/gold-mae.ts` defasado | Obsoleto | o gold 0–10 de 9 colunas não mede os níveis; a validação deles foi o piloto e a etapa prioritária |
| Regra de Conteúdo Adulto do `c1` nunca foi à produção | Obsoleto | a v32 saiu; os níveis usam a régua v3, sem piso nem teto por tag. A parte viva (o piso das mixed e a confirmação da R18 pela IA) é AVA-04 |
| Contradições lógicas no prompt v32 | Obsoleto | v32 aposentada |
| Onda B do plano de 22/08 (trace congelado, ablação de fontes, rubricas tipadas) | Obsoleto | superada pela avaliação em níveis; a branch `feat/frozen-evaluation-replay` segue em DAD-04 |
| Cobertura v32 / Arte por IA | Obsoleto | a Arte é um dos 15 atributos em níveis |
| Fantasia exibida herdada (P3 da Fantasia) | Obsoleto [inferência] | os níveis avaliam Fantasia direto |
| Conta de curadoria com e-mail e senha para o Claude | Obsoleto [inferência] | a avaliação em lote dos níveis roda por script, sem sessão do app |
| Capas: verificação semanal | Resolvido | rodadas de 20/12 e 27/12 no log; 0 obras sem capa que carregue (a de 13/12 faltou, na mesma madrugada da falha do backup) |
| Reavaliar as 22 obras da limpeza e as avaliadas com poucas reviews | absorvido | AVA-06 e AVA-07 |
| Mixed com versão sem nota de Conteúdo Adulto | absorvido | AVA-04 |
| Trabalho e evidência só nesta máquina | absorvido | DAD-04 |
| Backup automático falha em silêncio | absorvido | DAD-03 (parcialmente resolvido) |
| Vínculo externo corrigido deixa dados da obra errada | absorvido | CAD-01 |
| Obras Semelhantes | absorvido | REC-04 |
| "Média externa" com dois números | absorvido | CAD-06 |
| Acabamento das boas-vindas; gêneros em inglês | absorvido | COM-04 (congelado) |
| Proxy de imagens com 502 | absorvido | OPS-05 |
| Mangago detecta 404 e não grava | absorvido | CAD-08 |
| Desvio de documentação | absorvido | OPS-04 |
| Ferramentas do banco local; `smoke:logado` vermelho | absorvido | OPS-03 |
| Melhorias pequenas de UI/infra (22/08) | absorvido | UX-17 e NOV-08 |
| Limpezas | absorvido | OPS-06; `work_tags.source` nulo em CAD-04 |
| Previsão de Interesse abaixo da nota | absorvido | REC-08 |
| "R19" falso na sinopse | absorvido | CAD-05 |
| Conflitos de classificação etária | absorvido | AVA-03 |
| `scripts/egress-baseline.mjs` quebrado | movido | riscos latentes |
| Limite de 30 reviews | absorvido | AVA-08 |
| Ilustrações de Época e Angústia | absorvido | UX-16 |
| Deferidos: gate de 18+ (`unknown`), backup gerenciado, SMTP, multiuser, pedidos de curadoria, crédito do leitor, compilador e eixo de trope, Chance e Bússola, paleta do `WorkQueueCard` | absorvidos | AVA-05, DAD-05, COM-05, COM-06, COM-07, COM-01, NOV-07, REC-12 e DV-04 |

## Riscos latentes

> 31/12/2026: revistos só quanto à aposentadoria da v32 (marcas [31/12] abaixo); o resto é o texto de 23/12.

Existem, mas não justificam frente agora. Corrigir quando o código for tocado ou o gatilho disparar.

- **Inferência estrutural por versão (15/10), quatro pontas conhecidas:** [fato] (1) não há interface para
  devolver à automação uma versão que a curadoria marcou "sem nota" — só dando uma nota (o override
  humano é respeitado pela reconciliação; o que falta é o caminho de volta); (2) com erro na
  reconciliação, o recálculo mantém a pendência e reinicia a janela de 1h — a retentativa espera até 1h,
  de propósito, para não virar laço; (3) reclassificar o nível de uma tag (`server/actions/tag-review.ts`)
  não marca recálculo, então a inferência só acompanha no próximo recálculo por outro motivo; (4) o mesmo
  vale para a avaliação de IA que confirma a R18 (#616): `triggerAiEvaluation` não marca recálculo, só
  aceitar a revisão (`submitAiReview`) ou o "Gerar tudo" marcam. [31/12] A ponta (4) perdeu o objeto: a avaliação v32 foi aposentada, e a confirmação da R18 por avaliações novas é a pendência AVA-04.

- **Apagar conta deixa linhas órfãs:** [fato] 17/11, ao apagar a conta de teste: só `user_settings` tem FK
  com cascade para `auth.users`; as 21 tabelas com `user_id` não têm FK nenhuma. Apagar pelo painel do
  Supabase ou pela admin API deixaria 1.101 linhas soltas daquela conta (1.085 em `user_calculated_scores`).
  Não há "excluir conta" no app. Ao criar, apagar em transação varrendo toda tabela com `user_id`
  (derivada do `information_schema`, não lista fixa) — `work_list_items` e `import_rows` escopam pelo
  pai — ou ligar FKs com cascade.
- **Paginação em scripts:** app, backup (#546) e `ai-review-adult-uncertain` (#547) protegidos; ~39
  scripts com `.range()` sem `.order()` (contagem grosseira). Corrigir quando cada um for tocado; não
  abrir campanha.
- **Bypasses pagos em scripts manuais:** `synopsis-prompt-lab`, `piloto-flashforward` (os dois com alvo
  LOCAL), os 6 que usam `scripts/lib/ai-log.js` (registram custo, sem guarda; usados 1× em 07/2026) e
  os 2 do Pilot 2 (legado, com `--execute` + assinatura + teto). Corrigir quando tocados.
- **Transição Fantasy/Nobility** ([31/12] precisa verificar se ainda vale com os níveis, que avaliam Fantasia direto): o slot `fantasy` lê `fantasy_nobility` quando existe (Strategy B);
  obra nova usa `fantasy` real como fallback → pequeno viés em obra nova com nobreza forte. Impacto
  medido não justificou mudança. A Strategy B sai quando as rotuladas tiverem `fantasy` real
  ([fato] hoje 36 de 238).
- **"Não avaliado" por edição sem atomicidade de banco:** [fato] o controle "Edições da obra" troca
  nota → `not_rated` com DELETE…RETURNING + INSERT e, se o INSERT falha, reinsere a linha apagada
  (testado com falha real no banco local). Se a reinserção também falhar, a edição fica sem linha —
  erro explícito na tela e a linha inteira no log. Atomicidade de verdade = função SQL/RPC
  (migration); hardening futuro, não bloqueador (decisão de 12/10).
- **User-Agent fixo de Chrome 124 em 8 lugares:** [fato] ComicK, Anime-Planet, Mangago, Comix, reviews
  do MAL, política de capas (`cover-host-policy.ts`), `scripts/resolve-comix-hids.mjs` e o sidecar
  (`services/comix-render/src/config.ts`). Hoje funcionam; o MangaUpdates passou a recusar exatamente
  esse UA em ~06/2026, e outro site pode adotar a mesma regra. [fato] Adotou: o fórum do MangaDex passou a recusar QUALQUER UA de navegador (`Mozilla/5.0` → 403, desafio anti-robô) por volta de 23/10, e as reviews do MangaDex viraram zero sem aviso até 14/11, quando o fetch passou a ir sem o cabeçalho. [inferência, não testada] o sidecar roda
  um Chromium moderno (Playwright 1.61) declarando ser Chrome 124 — UA × client hints incoerentes é
  sinal clássico de robô e pode explicar por que ele não atravessa a Comix desde 29/07.
- **Tooltip do Radix sem `TooltipProvider` global:** só providers locais; esquecer um derruba a página.
- **`contentRatings` sem coluna própria:** o valor só fica no `raw_response` das avaliações que o registraram; mudança em `CONTENT_RATING_BOUNDS` não tem backfill pronto.
- **Migrations não reconstroem o banco** (sem `CREATE TABLE` de `criteria` etc.; dois `132_*`).
  Mitigado pelo `schema.sql.gz` do backup semanal.
- **Comix só se descobre por cross-ID:** [fato] o `/resolve` do sidecar acha a obra (8 de 8 em
  12/11, todas em 1º lugar) e o app casa por AniList, MAL ou MangaUpdates — este último só desde
  12/11, quando o código da URL passou a ser convertido em número. Obra que a Comix não liga a
  nenhum dos três segue precisando do hid colado (campo sempre visível na criação e no "Atualizar
  dados") ou de ausência declarada (aba Fontes), senão "Preparar e avaliar" bloqueia.
- **Tamanho do banco no plano free:** [fato] 227,5 MB de 500 (≈45%) com 1.065 obras ativas — igual a
  22/08. Teto estimado em ~2.500 obras.
- **Dados só-locais (P4 da auditoria de 23/09):** `ai_api_calls` de experimento já sincronizado;
  reviews só-locais nunca provadas por linha. Não rodar `db:pull` sem comparar antes.
- **Arte por IA** ([31/12] obsoleto para as obras avaliadas: Arte é um dos 15 atributos em níveis; a tabela `ai_evaluation_art` é da v32): a metade negativa da escala (`BELOW_AVERAGE`) nunca apareceu na amostra validada, e
  nenhuma tela lê `ai_evaluation_art` ainda. Sem efeito hoje; pesa no dia em que a Arte for exibida.
- **Advisories transitivos de build:** [fato] `nanoid` e `source-map-js` seguem com advisory **high**
  (via `postcss`/`@tailwindcss/postcss`) e não entram no standalone de runtime. Risco baixo; corrigir
  oportunisticamente.
- **Gatilho — patch de segurança do Next anunciado para 14/10/2026:** quando sair, rodar
  `npm audit --omit=dev`; abrir frente só se houver patch aplicável ao SatorIA.
- **`scripts/egress-baseline.mjs` quebrado** (movido do backlog em 31/12): `logs.all` foi removido pelo Supabase (410). Só importa se a frente de egress reabrir.

## Encerrados recentemente

Não reabrir sem evidência nova e concreta.

- **Atributos em níveis em produção (30–31/12/2026, #685–#688, no ar em `412c4019`):** os 15 atributos avaliados em
  níveis (configuração B) substituíram a v32, aposentada com barreira antes do provider; Chance pela configuração E;
  Veredito fora da Prioridade; vetores refeitos sem as notas da v32; etapa prioritária paga concluída e importada
  (275 de 278 válidas) e recálculo; pendentes de volta no Ranking com a Nota Prevista anterior (migration 235) e coluna
  "Atrib." (#688); avaliador pelo app só na 3000 (#686); inferência de tags com resposta cortada vira falha (#687).
  Decisões: PUB-D1 a PUB-D8 e DA-10 a DA-12 em `Auditoria/planejamento-2026-12-31/DECISOES.md`. #689–#693 seguem em
  OPS-01.
- **No `main` em 21/12, publicados depois (#678–#680; no ar em `412c4019`):** "Criar como obra
  separada" quando a obra nova divide só títulos alternativos com outra, e a tela de duplicata passou a dizer qual
  nome bateu (#678, régua em `lib/titles/name-collisions.ts`); embeddings gravados em lotes de 5, repetindo só o
  tempo esgotado sem chamar a OpenAI de novo (#679: um comando com 24 vetores passava dos 8 s do PostgREST e nada
  era gravado); a `/reading` agrupa pelo relógio que a página recebe (#680, teste).
- **Tags declaradas fora da Nota Prevista (encerrado em 20/12/2026, #677, no ar):** as declaradas levavam o grupo
  como UUID e as tags da obra como slug, então nenhuma casava, e a mescla ainda apagava a versão aprendida da mesma
  tag. Recálculo de 1.139 obras; erro da validação cruzada 0,669 → 0,661. Alinhamento e Chance não eram afetados
  (casam só pelo nome). Dono: `tagGroupKeyFromId`.
- **Nota das categorias com o Final, e a revisão das notas incorporada (encerrado em 20/12/2026, #674–#676, no
  ar):** o Final entra na média quando avaliado (#674, 18/12; 64 notas alinhadas no mesmo dia, com backup completo
  antes e recálculo); Final novo só em obra "Completed" lida até o fim, e o já dado fica na nota (#675, 19/12);
  incorporação da revisão por categoria de 56 obras (lote 1) executada em 20/12, com backup completo antes
  (`2026-12-20T18-06-37-958Z`) e recálculo de 1.139 obras. O #676 endureceu o script: só grava com a opção exata e
  sai com 3 quando grava as notas sem conseguir marcar o recálculo.
- **Perfil de gosto e Deep Dive leem as categorias de gosto (encerrado em 17/12/2026, #673, no ar):** um dono só
  para a avaliação pessoal (`own-assessment.ts`); a avaliação antiga de qualidade vai só como reserva, rotulada como
  outra régua; 4º gatilho de defasagem do perfil, "obras reavaliadas" (15%); `TASTE_PROFILE_PROMPT_VERSION` v8.
- **Comix no domínio novo (encerrado em 09/12/2026, #672, no ar):** `comix.to` passou a servir só a lista de
  domínios oficiais. Dono do endereço: `COMIX_ORIGIN = https://comix.li`; a página da lista conta como
  "indisponível", nunca como código morto; os links gravados com o domínio antigo são reescritos na leitura.

- **Correção de nota pela curadoria e fim da revisão por critério (encerrado em 05/12/2026, #663–#666 e o
  PR 4):** a avaliação de IA entra inteira (migration 231), com "Desfazer esta avaliação"; a curadoria corrige um
  critério com motivo obrigatório (migration 230; as 76 notas da revisão antiga viraram correções); sinais da
  avaliação em vigor informam sem bloquear (migration 232); os instrumentos de qualidade da IA leem a sugestão, não a
  nota corrigida. Plano: `PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md`. O registro de correções alimenta a revisão do prompt
  (P1–P5).
- **Guarda nos embeddings da OpenAI e proveniência do Fly (encerrado em 05/12/2026, #654):** `embedTexts` chama
  `assertPaidCallAllowed()` antes do `fetch` (o gasto da OpenAI segue fora de `ai_api_calls`, de propósito: o saldo
  da Anthropic soma tudo o que está lá); o `deploy.sh` passa `GIT_SHA` à imagem, as chamadas pagas e os recálculos no
  Fly registram `sha` e `image`, e o smoke confere o commit no ar. Conferido: `/api/health` devolve `sha` `a7acbb13`.
- **Nota das categorias, "Dar notas" e ruído da suíte (encerrado em 23/11/2026, #641–#646 e o PR seguinte):**
  categorias de gosto completas com a leitura liberada viram a nota da obra e vencem toda outra fonte, decidido no
  escritor (`writeByTasteLabel`); passivo de 8 notas e 27 linhas de previsão corrigido em produção com cópia. No PR
  seguinte: "Aplicar pesos" da pós-leitura (Preferências) gravava na view `works_owner`, que não aceita escrita, e
  falhava em toda aplicação que mudasse nota (hoje grava pelo espelho; o teste da view reprova escrita); o "Salvar"
  do Meu Status acendia o aviso de recalcular quando as categorias venciam sem a nota mudar (o diff passou a ser
  contra o gravado); `scrollIntoView` ganhou substituto no setup da suíte e `Auditoria/` saiu da descoberta do
  vitest (eram as linhas "Erro não tratado de `scrollIntoView`" e "Suíte local vermelha por teste de `Auditoria/`").

- **Conta nova: nada levava a pessoa até as 20 notas (encerrado em 20/11/2026):** a página "Dar notas" (`/rate`)
  continua o deck das boas-vindas e lista todas as obras lidas sem nota; o card "Primeiros passos" da home passou
  a 4 passos, um deles dar as 20 notas, com importar como atalho (não passo) e "Esconder" (cookie). As duas telas
  usam as mesmas peças das boas-vindas (`components/onboarding/`).

- **Ordenação de quem não tem 20 notas vinda da URL (encerrado em 17/11/2026):** com `sort=expected_score` no
  endereço, o painel dizia "N. Prevista" e a tabela agrupava em tiers pela Prevista (um "Tier 1" com as 40 obras)
  sobre uma lista ordenada pelo Alinhamento. Hoje painel e tabelas mostram o campo que ordena de fato e não
  oferecem campo que ordenaria por outro. Com isso o modo Agrupar não liga para quem não tem modelo e a coluna
  do Alinhamento aparece (era a outra linha aberta, "Modo Agrupar sem a coluna do Alinhamento").
- **Pendências de interface da lista de 16/11 (encerrado em 16/11/2026, #618–#626):** toast de reviews,
  votos do comparador, contagem e "Pular" da `/my-ai-scores`, erro do Interesse, rótulo de faixa em "Meu Status",
  diagnóstico da Comix (#618); criação em lote e enriquecimento que não esperava as reviews (#622); busca, console,
  data das reviews, Arte no comparador e pular em lote (#623); lotes de Fontes com N obras (#624); filtro padrão da
  aba Fontes = obras da sua lista (#625; Tags & Reviews e Digests sem padrão, por decisão); justificativa da Nota
  Prevista, "Por que esta nota?" (#626): mig 224 aplicada na nuvem antes do deploy de `01f255a4`, recálculo em
  seguida — **1.070 de 1.076 obras com nota têm a justificativa, 0 divergem da nota**; as 6 sem são arquivadas
  com nota antiga (o recálculo não passa por arquivadas).
- **Status de publicação pela TRADUÇÃO (encerrado em 16/11/2026, #619):** [decisão] status e capítulos são os
  da tradução disponível. Deploy de `10b403ed`, 3000 refeita, `scripts/status-pela-traducao.ts --execute` na nuvem:
  1.085 ativas → 1.070 com MangaUpdates → 1.053 lidas → **83/83 gravadas** (66 Completed → Ongoing, 10 Hiatus →
  Ongoing, 3 Cancelled → Completed, 2 Cancelled → Ongoing, 1 Ongoing → Completed, 1 Ongoing → Hiatus), estado
  anterior em `.backups/status-pela-traducao-2026-11-16T04-58-23-923Z/`, recálculo da nuvem concluído (1.085).
  Das 11 a 1 capítulo do original, a regra de tolerância (#621: total final no MangaUpdates + 90 dias sem
  lançamento) concluiu 1; 4 lançaram há pouco ou estão em hiato no MangaUpdates e seguem em andamento; **5 não
  têm a data do último lançamento** e só se resolvem quando o lote "Capítulos e status" as checar.

- **Servidor de desenvolvimento esquecido na 3001 (encerrado em 16/11/2026):** a porta estava livre na
  conferência de 16/11, sem processo escutando. O laço de recarregamento (HMR) de 11/11 não foi investigado;
  reabrir só se voltar a aparecer.
- **Mixed com R18 só nos extras abriam na normal para quem vê 18+ (encerrado em 16/11/2026, #616):** a regra
  de 12/10 contradizia a `read_edition = r18` gravada nas avaliações da conta principal. Hoje os extras só viram
  uma frase no seletor. No mesmo PR, a avaliação de IA mais recente com prompt v32, Conteúdo Adulto ≥ 9 e sem
  piso de tag ≥ 9 passou a confirmar a natureza sexual da R18. Deploy e recálculo em 16/11: a inferência gravou 1
  nota (*I Failed to Oust the Villain!*, R18 → 9) e 7 das 10 obras com R18 só nos extras ganharam previsão
  principal.

- **"Comix com problemas" no "Testar agora" e "Nenhuma novidade" com 53 de 55 obras não verificadas (encerrado
  em 15/11/2026, #613 e #614):** a Comix funcionava. (1) O `poster` passou a vir como caminho
  (`/images/covers/…`, servido por `comix.to`); repassado cru, derrubava a checagem de imagem do canário e
  gravou capa relativa em 5 obras de 12 a 14/11, corrigidas na nuvem no mesmo dia. Dono: `comixCoverUrl`.
  (2) A checagem de capítulos rodou em produção, onde a Comix barra o Fly com 403 e o Mangago não tem desvio
  do Cloudflare; do Mac, as mesmas páginas respondem 200 sem desvio nenhum. O aviso passou a só dizer
  "nenhuma novidade" sobre o que foi verificado (`checkOutcomeHeadline`), e sem desvio o botão fica
  desabilitado com o motivo (`hasCfBypassConfigured`). Junto, saiu do item "Desvio de documentação" a
  contradição do `CLAUDE.md` sobre a Comix.

- **Mangago estourando o tempo no lote "Reviews do catálogo" (encerrado em 14/11/2026):** na 1ª rodada longa do
  lote ele excedeu os 60 s em 91 de 152 obras, e o estouro descartava todas as reviews dele. Medido: 1,58 s por
  página (mediana de 2.893), ~70 s para 40 tópicos. Hoje `collectMangagoReviews` tem orçamento de 50 s
  (`MANGAGO_REVIEWS_BUDGET_MS`), cada página leva no máximo o que sobra dele, e o parcial volta como
  `partialFailure` (não é fonte em falha). Conferido no Mangago real: 27 reviews em 50,0 s numa obra com 40+
  tópicos, que antes entregava zero. O teto da orquestração seguiu em 60 s.
- **Códigos da Comix com 404 (encerrado em 14/11/2026):** a linha dizia "12 vínculos", que era o que o lote de
  capítulos de 11/11 tinha visto. A conferência de 12/11 (`scripts/conferir-links-comix.ts --execute`) marcou **23**.
  [fato] Em 14/11 os 23 têm código novo e nenhum código vinculado está marcado como morto
  (`not_found_external_id = external_id`: 0). A marca da migration 222 segue sendo gravada pelos lotes de
  capítulos e de reviews; código que voltar a dar 404 reaparece na lista "Código não funciona (404)".
- **Tempo do lote "Reviews do catálogo" (medido em 12/11/2026):** na 1ª rodada real, 6 obras levaram
  ~35 s cada (de 6 a 51 s: as com muitas reviews no Mangago ficam perto de 50 s), com 108 reviews úteis
  novas e zero chamada de IA. A estimativa do painel (`REVIEW_SECONDS_PER_WORK = 37`) ficou: a diferença
  dá ~30 min em 11 h, abaixo do que 6 obras sustentam.
- **Teste `hiato-tipo-no-badge` (verde desde 02/11/2026):** a linha dizia que a fixture sem `now` fixo caía
  em "frio" pelo relógio. [fato] Desde o #578 (`975c6765`), `classifyOngoing` com `pending: 0` olha só o
  último lançamento, que a fixture não tem, então o resultado não depende mais da data. O teste não mudou.
- **Proteções da resposta da IA (07/11/2026, PR #587, publicadas no mesmo dia por `npm run deploy`):**
  a avaliação deixa de completar critério ausente com nota 5 e "Não avaliado." (piloto de 24/10:
  *Charming* veio com 1 de 11 e teria sido aceita com 10 notas inventadas). Resposta incompleta é recusada
  SEM 2ª chamada paga (decisão da curadora de 23/10), e o recebido fica estruturado em
  `ai_api_calls.metadata.payload_recusado.parcial`. O cache L2 também não serve avaliação gravada
  incompleta. Regra 7 da recuperação: `scores` com aspas escapadas e cruas na mesma string (*Dragondaily*,
  recuperado offline em 24/10, 11/11). Prompt e tool intocados (v32 byte a byte). Dono:
  `lib/ai-evaluation/criteria-completeness.ts`.
- **MangaUpdates religado (05–06/11/2026):** desde ~17/06 o site respondia 429 a navegador antigo e o
  conector devolvia `[]` calado (4,5 meses sem coletar). Comentários pela API oficial com falha que rejeita
  (#583, publicado na v60 em 06/11); rodapé legado de 563 linhas limpo na nuvem em 05/11 (#584). [fato]
  Recoleta em 06/11 (`scripts/backfill-source-reviews.ts --fonte=mangaupdates --escopo=vinculadas`, US$0,
  backup completo antes): 1.062 obras, 0 falhas, **1.694 reviews novas em 495 obras** (MU 2.766 → 4.460),
  `reviews_hash` em dia nas 495, nenhuma duplicata nova; **239 obras entraram em "Reviews novas"**. Fazer as
  reviews chegarem às notas exige reavaliar (pago) e é decisão da frente de qualidade das avaliações por IA.
  Sobram 5 pares idênticos antigos (mai/jun) no MU, que a seleção W3 colapsa.
- **`tsx` fixado nas dependências (06/11/2026):** `tsx` **4.23.15** exato em `devDependencies`. Antes, 35
  npm scripts (inclusive `recalc:scores:cloud`) e ~90 cabeçalhos de script chamavam `npx tsx`, que
  baixava `tsx@latest` do registro e o rodava com as chaves de produção. O npx prefere o binário local,
  então nenhum comando mudou. [fato] A versão é a que já tinha rodado aqui em 02/11; assinatura e
  procedência conferidas (`npm audit signatures`); `npm audit` igual antes e depois (26). Guardado por
  `tests/unit/orchestration/npx-nao-baixa-pacote.test.ts`: todo `npx <comando>` do `package.json`, dos
  scripts e do `CLAUDE.md` tem de sair de dependência DIRETA do lockfile.
- **Proxies sem sessão (`/api/animeplanet`, `/api/comick/search`, `/api/comick/[hid]`) (20/10/2026):** PR #574 (`3c4e3f60`) — `gateCuradorDaRota()` antes de qualquer busca externa (sem sessão → 401, sem papel de curador → 403). [fato] Em `main` e no deploy de `7d2c13be` de 20/10 (rota anônima responde `{"error":"unauthenticated"}`, artefato local do deploy). Conferido em 21/10.
- **Inferência estrutural por versão das mixed (17/10/2026):** legado aplicado por `scripts/reconciliar-inferencia-estrutural.ts`, em etapas, cada uma com backup e dry-run: R18 (43 → 9,0 `piso_adulta_sexual`) e normal (116 → 6,0 `base_padrao_r15`, `evidence.anterior` = a base 5,0 em 116/116); recálculo depois de cada uma. No final: treino 242, cvMAE 0,6590 (inalterado), nenhuma previsão principal mudou, a normal das 116 caiu 0,02–0,03. `STRUCTURAL_INFERENCE_AUTO_APPLY` ligado no código (branch `feat/ativar-inferencia-estrutural`; vale em produção a partir do deploy dela). O que sobra é curadoria — linha "Mixed ainda sem Nota Prevista principal". Registros: `Auditoria/edicoes-mixed-2026-10-15/` (`pre-legado-*`, `execucao-*`, `recalc-*`, `gate-*`).
- **Fase 2 das obras mixed (13/10/2026):** #562 publicado (Fly **v49**); migs 216 (`read_edition`; as 55 avaliações mixed da conta principal → R18) e 217 aplicadas; `attribute_bias` da dona recalculado; recálculo global v2 (1.065 linhas `edicao-v2` em `calculated_scores` e no espelho da dona; 47 mixed perderam a Nota Prevista por R18 `not_rated`, sem fallback — 59 ficam sem). **Mig 218 aplicada (05:42Z): o banco aceita só `s9-fantasy-b-edicao-v2`**; v1 e edicao-v1 bloqueados; linhas históricas com contrato NULO preservadas. 🔴 Voltar o app para a v48 ou anterior exige `scripts/rollback/218_rollback.sql` ANTES. Registros em `Auditoria/edicoes-mixed-fase2b-2026-10-11/publicacao/`.
- **Segurança do Next (09/10/2026):** `next` 16.2.11 → 16.4.0 e `eslint-config-next` 16.2.4 →
  16.4.0 (PR #548, merge `04884c2`), publicado na **v38**. Zero advisories críticos conhecidos do
  Next após o bump; `postcss` e `sharp` também saíram. O mesmo deploy publicou o #544 e o #545 — o
  Fly deixou de estar atrás do `main`.
- **Recalc/scoring:** guarda canônica do recalc (#545) e das chamadas pagas (#520); `recalc_pending`;
  contrato canônico `s9-fantasy-b-edicao-v2`, o único aceito (migs 202/217/218, `enforce=true`; v1 e edicao-v1 recusados desde 13/10); Nota.Calc aposentada
  (não é calculada nem gravada; colunas legadas ficam — ver Limpezas).
- **Egress:** encerrado em 05/10 (#525–#532, −59%). P4c/P3b/cache são opcionais.
- **Fontes:** provenance e false-zero do Mangago (#542), falhas da Comix (#543), `qejnx → 206ek`,
  `3ey50` validado, FlareSolverr GRU/min0/watchdog, local-first na curadoria.
- **Segurança/operação:** `SUPABASE_ACCESS_TOKEN` antigo revogado (novo, escopado e só-leitura; o Fly
  não usa esse token); `backup-db.mjs` com paginação pela PK (#546); `ai-review-adult-uncertain` exige
  `--execute`, passa pelo wrapper central e pagina pela PK (#547).
- **`/ranking` `.limit(2000)`:** resolvido em `68a1bba` (08/09) — leitura paginada.
- **Auditoria inicial (23/09):** P2 encerrado (producer de 11 rodou; comparação 9×11 feita em 24–25/09).
  P5 encerrado no app (G-ORD, 26/09). **P7 eram 2 avaliações `failed` de *Lift My Curse, Sir Knight*,
  não testes** — a obra foi reavaliada na v30. P3 e P6: ver acima.
- **Plano integrado de 22/08:** A1a/A1b (modelo e registry), A2/E2 (cascata de recalc), D3, B5.4
  (fronteira textual de reviews) e A3 parcial (telas de erro + `onRequestError`) feitos; `xlsx`/
  `papaparse` removidos. P1 (Onda B) superseded pelo caminho v32; o que sobrou está nas tabelas acima.
- **Docs superseded:** `STATUS-2026-06-28`, `STATUS-UNIFICADO-2026-07-11`, `AUDIT_REPORT*`,
  `PLANO_INTEGRADO_SATORIA_2026-08-22` e as notas locais `PROMPT-PROXIMA-SESSAO*` (executadas antes de
  23/09) — ficam como história.
