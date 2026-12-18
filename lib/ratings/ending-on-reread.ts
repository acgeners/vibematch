/**
 * O Final na releitura (decisão da Ana, 18/12/2026).
 *
 * Dar um Final NOVO só vale para obra terminada ("Finished"). Mas o Final já dado fica: quando a obra sai de
 * "Finished" (por exemplo, para "Read Again"), ele continua na avaliação e na nota (a média das 7 e do Final), e
 * segue editável — dá para trocá-lo ou removê-lo explicitamente. Até 18/12 a linha travava e o salvamento
 * seguinte de QUALQUER estrela gravava o Final vazio: com o Final na média, uma troca de status mudava a nota.
 *
 * Dono único da regra nas telas que salvam as categorias (página da obra, `/rate` e `/pilot-taste`).
 */

/** O Final pode receber estrela? Em obra terminada, sempre; fora dela, só para trocar ou remover o que já foi dado. */
export function endingEditable(applicable: boolean, value: number | null | undefined): boolean {
  return applicable || value != null
}

/**
 * O que o salvamento grava do Final: o valor da tela (o já dado continua) e "não se aplica" só quando a obra não
 * terminada está sem Final.
 */
export function endingForSave(applicable: boolean, value: number | null | undefined): { value: number | null; endingNa: boolean } {
  return { value: value ?? null, endingNa: !applicable && value == null }
}
