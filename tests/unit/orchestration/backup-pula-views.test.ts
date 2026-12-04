import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

/**
 * O backup lê a lista do PostgREST, que mistura tabela e view. View não tem o que restaurar (deriva
 * de tabelas, e o `schema.sql.gz` já a recria), então o `backup-db.mjs` a pula por uma lista escrita
 * à mão. `works_owner` (migration 152) ficou fora dela e cada backup levava uma cópia de `works`.
 *
 * A lista de views sai das MIGRATIONS, não de outra lista: é assim que a próxima view reprova aqui
 * em vez de entrar no backup sem ninguém decidir.
 */

const MIGRATIONS = "supabase/migrations"

function viewsDasMigrations(): Set<string> {
  const nomes = new Set<string>()
  for (const arq of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql"))) {
    const sql = readFileSync(join(MIGRATIONS, arq), "utf8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
    for (const m of sql.matchAll(/\bcreate\s+(?:or\s+replace\s+)?view\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)) {
      nomes.add(m[1].toLowerCase())
    }
  }
  return nomes
}

function viewsPuladasNoBackup(): Set<string> {
  const src = readFileSync("scripts/backup-db.mjs", "utf8")
  const m = src.match(/const VIEWS = new Set\(\[([^\]]*)\]\)/)
  if (!m) throw new Error("não achei `const VIEWS = new Set([...])` no backup-db.mjs")
  return new Set([...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]))
}

describe("o backup pula as views", () => {
  it("as migrations criam views (a varredura não está cega)", () => {
    expect(viewsDasMigrations().size).toBeGreaterThanOrEqual(2)
  })

  it("toda view criada nas migrations está na lista que o backup pula", () => {
    const pulo = viewsPuladasNoBackup()
    const faltando = [...viewsDasMigrations()].filter((v) => !pulo.has(v))
    expect(faltando, `views que entrariam no backup como tabela: ${faltando.join(", ")}`).toEqual([])
  })

  it("a lista não pula TABELA: todo nome dela é view de alguma migration", () => {
    const views = viewsDasMigrations()
    const naoSaoView = [...viewsPuladasNoBackup()].filter((v) => !views.has(v))
    expect(naoSaoView, `nomes na lista que não são view (o backup perderia a tabela): ${naoSaoView.join(", ")}`).toEqual([])
  })
})
