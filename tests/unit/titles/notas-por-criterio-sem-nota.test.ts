import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, it, expect } from "vitest"

/**
 * O card "Notas por critério" só existe quando a obra TEM nota (2026-08-20).
 *
 * 🔴 Sem nota nenhuma o bloco não era feio, era MENTIROSO: a grade compacta desenha as 9
 * linhas com "–" e a barra de faixa vazia, e o painel abre no primeiro critério com só o
 * ícone e o nome. A tela afirmava que a obra foi analisada e não pontuou, quando o que
 * houve é que ninguém avaliou — e é o estado por onde TODA obra nova passa. Medido na
 * nuvem em 20/08/2026: 3 obras ativas sem nota (as três `skipped`).
 *
 * Teste de ARQUITETURA porque a página é um server component async de ~2.000 linhas que
 * não renderiza em jsdom. O que regride não é comportamento, é a GUARDA sumir num
 * refactor — e sem ela nada quebra: o card volta a desenhar nove traços, sem erro.
 *
 * ⚠️ Ele casa o FATO ("a guarda deriva de `scoreMap`"), nunca o NOME da variável: renomear
 * a const é mudança inocente e não pode pintar a suíte de vermelho. O que reprova é a
 * guarda sumir, ou passar a derivar da existência de uma AVALIAÇÃO — nota também vem de
 * import e de edição manual, e um card que sumisse por falta de `ai_evaluations`
 * esconderia número que a obra tem.
 */

const RAW = readFileSync(resolve(__dirname, "../../../app/catalog/[id]/page.tsx"), "utf8")
/** Sem comentários: eles citam "Notas por critério" ao explicar a mudança, e a 1ª versão
 *  do teste vizinho (`abas-da-obra`) reprovou acusando a própria explicação. */
const SOURCE = RAW.replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "")

describe("modo dos níveis (mig 233): o card da v32 saiu, e o dos níveis cobre a pendente", () => {
  // O "Notas por critério" (as 9 notas da v32) deu lugar ao cartão "Atributos" em níveis. A regra
  // deste arquivo continua valendo na forma nova: obra SEM avaliação não pode parecer avaliada — o
  // cartão dos níveis mostra o aviso discreto de "avaliação pendente", nunca a grade vazia nem a v32.
  it("a página não desenha mais o card das notas da v32", () => {
    expect(SOURCE).not.toMatch(/>Notas por critério</)
  })

  it("o cartão dos níveis recebe os níveis da obra (null = pendente) e não as notas da v32", () => {
    const m = SOURCE.match(/<AttributeLevelsCard[\s\S]*?\/>/)
    expect(m, "a página não monta o cartão dos níveis").toBeTruthy()
    expect(m![0]).toMatch(/levels=\{/)
    expect(m![0]).not.toMatch(/scoreMap|category_scores|categoryRows/)
  })

  it("o aviso de pendente mora no próprio cartão", () => {
    const card = readFileSync(resolve(__dirname, "../../../components/titles/attribute-levels-card.tsx"), "utf8")
    expect(card).toMatch(/[Aa]valiação pendente/)
  })
})
