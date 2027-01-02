// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import {
  DEFAULT_COLUMN_WIDTHS,
  WORK_TABLE_COLUMNS,
  WORK_TABLE_COLUMN_CONFIG_STORAGE_KEY,
  getConfiguredWorkColumns,
  getDefaultWorkColumnConfig,
  readWorkColumnConfig,
  writeWorkColumnConfig,
} from "@/components/titles/work-table-config"

/**
 * Coluna "Data de criação" (pedido da curadora, 01/01/2027): quando a obra entrou no catálogo.
 * Fica ao lado da "Atual.", visível por padrão só no Catálogo; nas outras telas, no seletor.
 */
afterEach(() => window.localStorage.clear())

const keys = () => WORK_TABLE_COLUMNS.map((c) => c.key)

describe("a coluna \"Data de criação\"", () => {
  it("existe logo depois da \"Atual.\", com nome e largura próprios", () => {
    const i = keys().indexOf("created_at")
    expect(i).toBe(keys().indexOf("updated_at") + 1)
    const col = WORK_TABLE_COLUMNS[i]
    expect(col.configLabel).toBe("Data de criação")
    expect(col.headerForms?.full).toBe("Data de criação")
    expect(DEFAULT_COLUMN_WIDTHS.created_at).toBeGreaterThan(0)
  })

  it("visível por padrão no Catálogo; oculta (no seletor) em Favoritos, Ranking e Recomendações", () => {
    expect(getDefaultWorkColumnConfig("titles").hidden).not.toContain("created_at")
    for (const ns of ["favorites", "ranking", "recommendations"] as const)
      expect(getDefaultWorkColumnConfig(ns).hidden, ns).toContain("created_at")
  })

  it("config do Catálogo salva antes da coluna existir a recebe visível, ao lado da \"Atual.\"", () => {
    const antiga = {
      order: keys().filter((k) => k !== "created_at"),
      hidden: getDefaultWorkColumnConfig("titles").hidden.filter((k) => k !== "updated_at" && k !== "created_at"),
    }
    window.localStorage.setItem(WORK_TABLE_COLUMN_CONFIG_STORAGE_KEY, JSON.stringify(antiga))
    const visiveis = getConfiguredWorkColumns(readWorkColumnConfig("titles")).map((c) => c.key)
    expect(visiveis).toContain("created_at")
    expect(visiveis.indexOf("created_at")).toBe(visiveis.indexOf("updated_at") + 1)
  })

  it("config do Ranking salva antes da coluna existir a recebe OCULTA (sem bump de versão)", () => {
    // A chave da tela sai da própria escrita, não de um literal que envelhece no próximo bump.
    writeWorkColumnConfig(getDefaultWorkColumnConfig("ranking"), "ranking")
    const chave = Object.keys(window.localStorage).find((k) => k.startsWith("ranking_col_config_"))!
    const antiga = {
      order: keys().filter((k) => k !== "created_at"),
      // "Atual." ligada à mão: prova que a config salva foi LIDA (no padrão ela é oculta).
      hidden: getDefaultWorkColumnConfig("ranking").hidden.filter((k) => k !== "updated_at" && k !== "created_at"),
    }
    window.localStorage.setItem(chave, JSON.stringify(antiga))
    const visiveis = getConfiguredWorkColumns(readWorkColumnConfig("ranking")).map((c) => c.key)
    expect(visiveis).toContain("updated_at")
    expect(visiveis).not.toContain("created_at")
  })
})
