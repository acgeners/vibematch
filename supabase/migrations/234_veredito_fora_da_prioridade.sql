-- ============================================================
-- 234 — O Veredito IA fica FORA da Prioridade durante a troca para os atributos em níveis (só TEXTO)
--
-- Decisão da curadora (D1, 30/12/2026): todo Veredito em vigor foi feito sobre as notas da v32. O código
-- (`VERDICT_ADJUSTS_PRIORITY = false`, lib/calculations/decision.ts) faz a Prioridade ser a Nota Prevista; os
-- Vereditos ficam guardados e visíveis. Esta migration só troca os dois textos de `ui_labels` que afirmavam o
-- contrário ("ajustado pelo Veredito IA"). Nenhum dado de obra é tocado.
--
-- Ao religar o interruptor, rode `scripts/rollback/234_rollback.sql` (devolve os textos anteriores) e o
-- `npm run sync-constants`.
-- ============================================================

begin;

update public.ui_labels
   set tooltip_full = 'Quão provável que você goste — número único (0–10) pra priorizar o que ler primeiro. Ancorado na Nota Prevista (que já embute o Alinhamento). Durante a troca para os atributos em níveis, o Veredito IA fica fora dela: a Prioridade é a Nota Prevista. É PRIORIDADE, não previsão de nota.'
 where field = 'decision';

update public.ui_labels
   set tooltip_full = 'Veredito do consultor IA (0–100), gerado sob demanda pelo Rankear. Reordena as recomendações. Durante a troca para os atributos em níveis ele não entra na Prioridade: os Vereditos existentes foram feitos sobre as notas antigas e ficam guardados até serem refeitos. A Prioridade é a Nota Prevista intacta, e não ter passado pelo Rankear não penaliza a obra.'
 where field = 'alignment_score';

commit;
