/**
 * Modo dos níveis (mig 233): a avaliação v32 está aposentada no app (`lib/attributes/v32-retired.ts`), mas a
 * maquinaria dela segue no código — é o plano de volta — e os testes dela continuam valendo. Eles rodam com
 * a liberação de PESQUISA declarada aqui. Os testes da APOSENTADORIA limpam a variável (`vi.stubEnv`) e
 * conferem a recusa; o servidor do app ignora a liberação (`NEXT_RUNTIME`).
 */
process.env.PERMITIR_AVALIACAO_V32 ??= "testes da maquinaria da v32 mantida para o plano de volta"
