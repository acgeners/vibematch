/**
 * "Criar como obra separada": qual nome da obra nova já é de outra obra, e quando dá para
 * criá-la sem ele. Dono: `lib/titles/name-collisions.ts`.
 *
 * O caso que originou isto (21/12/2026): "Contract Marriage: Rewritten" barrada por dividir um
 * título alternativo com "It Was Just a Contractual Marriage". A tela não dizia qual nome era, e
 * a única saída oferecida era atualizar a obra existente.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  describeSharedRoles,
  exactSharedNames,
  findNameCollisions,
  planSeparateWork,
} from "@/lib/titles/name-collisions"
import type { ExistingWorkNames } from "@/lib/titles/name-collisions"

const existente: ExistingWorkNames = {
  id: "w-1",
  title: "It Was Just a Contractual Marriage",
  original_title: "계약 결혼일 뿐이었다",
  alternative_titles: ["Just a Contract Marriage", "Fue sólo un matrimonio por contrato"],
}

describe("findNameCollisions", () => {
  it("acusa o alternativo em comum, com a grafia de cada lado", () => {
    const colisoes = findNameCollisions(
      {
        title: "Contract Marriage: Rewritten",
        original_title: null,
        alternative_titles: ["Just a Contract-Marriage!", "Rewritten Vows"],
      },
      [existente],
    )
    expect(colisoes).toHaveLength(1)
    expect(colisoes[0]).toMatchObject({
      workId: "w-1",
      workTitle: "It Was Just a Contractual Marriage",
      incomingName: "Just a Contract-Marriage!",
      incomingRole: "alternative",
      existingName: "Just a Contract Marriage",
      existingRole: "alternative",
      aliasOnly: true,
    })
  })

  it("título da obra nova igual a alternativo da existente NÃO é só alternativo", () => {
    const [colisao] = findNameCollisions({ title: "Just a Contract Marriage" }, [existente])
    expect(colisao).toMatchObject({ incomingRole: "title", existingRole: "alternative", aliasOnly: false })
  })

  it("alternativo da obra nova igual ao título da existente NÃO é só alternativo", () => {
    const [colisao] = findNameCollisions(
      { title: "Outra Coisa", alternative_titles: ["It Was Just a Contractual Marriage"] },
      [existente],
    )
    expect(colisao).toMatchObject({ incomingRole: "alternative", existingRole: "title", aliasOnly: false })
  })

  it("alias fraco (\"English\") não colide, como no createWork", () => {
    expect(
      findNameCollisions(
        { title: "A", alternative_titles: ["English"] },
        [{ id: "w-2", title: "B", alternative_titles: ["English"] }],
      ),
    ).toEqual([])
  })

  it("sem nome em comum, lista vazia", () => {
    expect(findNameCollisions({ title: "Nada a Ver" }, [existente])).toEqual([])
  })
})

describe("planSeparateWork", () => {
  it("tira só o alternativo em comum e diz de quem ele é", () => {
    const plano = planSeparateWork(
      {
        title: "Contract Marriage: Rewritten",
        alternative_titles: ["Just a Contract Marriage", "Rewritten Vows"],
      },
      [existente],
    )
    expect(plano).toEqual({
      alternativeTitles: ["Rewritten Vows"],
      removed: [{ name: "Just a Contract Marriage", workTitle: "It Was Just a Contractual Marriage" }],
    })
  })

  it("tira toda grafia que dobra para o mesmo nome", () => {
    const plano = planSeparateWork(
      { title: "Nova", alternative_titles: ["Just a Contract Marriage", "Just a Contract-Marriage!"] },
      [existente],
    )
    expect(plano?.alternativeTitles).toEqual([])
    expect(plano?.removed.map((item) => item.name)).toEqual([
      "Just a Contract Marriage",
      "Just a Contract-Marriage!",
    ])
  })

  it("não oferece separar quando o nome em comum é título (de qualquer lado)", () => {
    expect(planSeparateWork({ title: "Just a Contract Marriage" }, [existente])).toBeNull()
    expect(
      planSeparateWork(
        { title: "Outra Coisa", alternative_titles: ["It Was Just a Contractual Marriage"] },
        [existente],
      ),
    ).toBeNull()
  })

  it("repete até não sobrar colisão: tirar um nome longo pode soltar o fragmento dele", () => {
    // "Your Majesty" é fragmento curto de "Your Majesty Forever" e por isso não é chave enquanto o
    // longo existe. Tirado o longo, ele volta a ser chave — e colide com outra obra.
    const obras: ExistingWorkNames[] = [
      { id: "b", title: "Obra B", alternative_titles: ["Your Majesty Forever"] },
      { id: "c", title: "Obra C", alternative_titles: ["Your Majesty"] },
    ]
    const entrada = { title: "Obra Nova", alternative_titles: ["Your Majesty Forever", "Your Majesty", "Fica"] }
    expect(findNameCollisions(entrada, obras).map((c) => c.workId)).toEqual(["b"])

    const plano = planSeparateWork(entrada, obras)
    expect(plano).toEqual({
      alternativeTitles: ["Fica"],
      removed: [
        { name: "Your Majesty Forever", workTitle: "Obra B" },
        { name: "Your Majesty", workTitle: "Obra C" },
      ],
    })
    // E o que sobra não colide com nada: é o que o createWork vai conferir.
    expect(findNameCollisions({ ...entrada, alternative_titles: plano!.alternativeTitles }, obras)).toEqual([])
  })
})

describe("exactSharedNames (aviso do Buscar dados, régua do SQL da migration 015)", () => {
  it("diz qual nome casou e em que papel de cada lado", () => {
    expect(
      exactSharedNames(
        { title: "Contract Marriage: Rewritten", alternativeTitles: ["  just a contract marriage "] },
        {
          title: existente.title,
          originalTitle: existente.original_title,
          alternativeTitles: existente.alternative_titles,
        },
      ),
    ).toEqual([{ name: "just a contract marriage", incomingRole: "alternative", existingRole: "alternative" }])
  })

  it("compara só caixa e espaço das pontas, como o SQL (pontuação diferente não casa)", () => {
    expect(
      exactSharedNames(
        { title: "X", alternativeTitles: ["Just a Contract-Marriage!"] },
        { title: existente.title, alternativeTitles: existente.alternative_titles },
      ),
    ).toEqual([])
  })
})

describe("describeSharedRoles", () => {
  it("junta os lados quando o papel é o mesmo e separa quando difere", () => {
    expect(describeSharedRoles("alternative", "alternative")).toBe(
      "título alternativo desta obra e da obra existente",
    )
    expect(describeSharedRoles("title", "alternative")).toBe(
      "título desta obra, título alternativo da obra existente",
    )
  })
})

describe("uma régua só (arquitetura)", () => {
  const fonte = readFileSync("server/actions/works.ts", "utf8")
  // O corpo vai até a próxima declaração de topo (função ou const), para não emprestar a chamada
  // de uma função vizinha.
  const corpo = (nome: string) => {
    const inicio = fonte.indexOf(nome)
    expect(inicio, `${nome} sumiu de server/actions/works.ts`).toBeGreaterThan(-1)
    const depois = fonte.slice(inicio + nome.length)
    const fim = depois.search(/\n(?:export )?(?:async )?function |\n(?:export )?const /)
    return fim === -1 ? depois : depois.slice(0, fim)
  }

  it("o createWork e a tela de duplicata leem o mesmo dono, sobre o mesmo universo", () => {
    for (const nome of ["async function persistNewWork(", "export async function describeNameCollisions("]) {
      const trecho = corpo(nome)
      expect(trecho.includes("findNameCollisions("), `${nome} não chama findNameCollisions`).toBe(true)
      expect(trecho.includes("fetchExistingWorkNames("), `${nome} não chama fetchExistingWorkNames`).toBe(true)
    }
  })
})
