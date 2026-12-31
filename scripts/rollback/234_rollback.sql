-- Rollback da 234: devolve os dois textos de `ui_labels` de antes (o Veredito volta a ajustar a Prioridade).
-- Rodar junto com `VERDICT_ADJUSTS_PRIORITY = true` (lib/calculations/decision.ts) e o `npm run sync-constants`.

begin;

update public.ui_labels
   set tooltip_full = 'Quão provável que você goste — número único (0–10) pra priorizar o que ler primeiro. Ancorado na Nota Prevista (que já embute o Alinhamento) e ajustado pelo Veredito IA quando existe. É PRIORIDADE, não previsão de nota.'
 where field = 'decision';

update public.ui_labels
   set tooltip_full = 'Veredito do consultor IA (0–100), gerado sob demanda pelo Rankear. Reordena as recomendações e ajusta a Prioridade: entra como desvio da própria média do catálogo, ponderado pela confiança, e vale meio peso quando está desatualizado. Onde ele falta, a Prioridade é a Nota Prevista intacta — não ter passado pelo Rankear não penaliza a obra.'
 where field = 'alignment_score';

commit;
