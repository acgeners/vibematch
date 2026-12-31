import { describe, expect, it } from "vitest"
import { createHash } from "node:crypto"
import { EMBEDDING_SEM_CRITERIOS, buildEmbeddingInput, montarTexto } from "@/lib/ml/embedding-input"

/**
 * D3 (30/12/2026): o texto dos vetores perde as notas da v32 e a versão vira v4 — o catálogo inteiro fica
 * desatualizado e o "Atualizar embeddings" o refaz na publicação (teto rígido de US$0,10). Desligar volta à v3 byte a
 * byte (o hash antigo), o plano de volta.
 */
const obra = {
  synopsis: "Uma duquesa planeja escapar do destino.",
  tags: [{ name: "Regression", group: "plot" }, { name: "Kiss", group: "romance" }],
  categoryScores: { romance: 7.5, drama: 4 } as never,
  reviewContext: "Leitores elogiam a arte.",
}
const hash = (versao: string, text: string) => createHash("sha256").update(`${versao}\n${text}`).digest("hex")

describe("vetores de semelhança sem as notas da v32 (D3)", () => {
  it("o interruptor está LIGADO (decisão da curadora)", () => {
    expect(EMBEDDING_SEM_CRITERIOS).toBe(true)
  })
  it("ligado: o texto não traz as notas da v32 e o hash é o da v4", () => {
    const b = buildEmbeddingInput(obra)
    expect(b.text).not.toContain("Critérios")
    expect(b.text.split("\n").map((l) => l.split(":")[0])).toEqual(["Sinopse", "Tags", "Reviews"])
    expect(b.hash).toBe(hash("v4", b.text))
  })
  it("obra com e sem notas da v32 ficam com o MESMO texto (o bloco vazio deixa de ser sinal de semelhança)", () => {
    expect(buildEmbeddingInput({ ...obra, categoryScores: {} as never }).text).toBe(buildEmbeddingInput(obra).text)
  })
  it("desligado (plano de volta): texto e hash idênticos aos da v3", () => {
    const p = { synopsis: obra.synopsis, tagsSorted: ["plot::Regression", "romance::Kiss"], criteria: ["drama=4.0", "romance=7.5"], reviews: obra.reviewContext }
    const v3 = montarTexto(p, false)
    expect(v3.text).toContain("Critérios: drama=4.0, romance=7.5")
    expect(v3.hash).toBe(hash("v3", v3.text))
    expect(montarTexto({ ...p, criteria: [] }, false).text).toContain("Critérios: (nenhum)")
  })
})
