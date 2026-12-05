// @vitest-environment node
import { readFileSync } from "node:fs"
import { execSync } from "node:child_process"
import { resolve } from "node:path"
import { describe, it, expect } from "vitest"

/**
 * A avaliação de IA entra INTEIRA (migration 231, PLANO-REVISAO-E-CORRECAO-DE-NOTAS.md, PR 3).
 *
 * Quem aplica é o banco (gatilho ao concluir), não cada escritor — escritor que esquece é o modo de
 * falha desta base. Estes testes travam as três metades que regridem caladas:
 *
 * 1. nenhum código volta a GRAVAR `review_pending` (o banco o troca por `done`, mas um escritor
 *    novo escreveria um estado que a tela não oferece mais como resolver);
 * 2. a revisão por critério não volta (`submitAiReview` gravava `ai_edited` e misturava avaliações);
 * 3. as funções SECURITY DEFINER da 231 não ficam expostas como RPC para anon/authenticated.
 */
const ROOT = resolve(__dirname, "../../..")
const src = (p: string) => readFileSync(resolve(ROOT, p), "utf8")
const semComentario = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")

const arquivosDoApp = execSync("git ls-files -- server lib app components", { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.(ts|tsx)$/.test(f))

describe("a avaliação entra inteira (migration 231)", () => {
  it("nenhum arquivo do app grava review_pending", () => {
    const gravam = arquivosDoApp.filter((f) => {
      const codigo = semComentario(src(f))
      return /ai_eval_status\s*:\s*[^,}\n]*["']review_pending["']/.test(codigo)
    })
    expect(gravam).toEqual([])
  })

  it("a revisão por critério não volta (submitAiReview / loadAiEvaluationForReview)", () => {
    const usam = arquivosDoApp.filter((f) => /\b(submitAiReview|loadAiEvaluationForReview)\b/.test(semComentario(src(f))))
    expect(usam).toEqual([])
  })

  const sql = src("supabase/migrations/231_aceite_automatico_e_desfazer.sql").replace(/--.*$/gm, "")

  it("o gatilho aplica ao CONCLUIR (UPDATE de status), não no INSERT do cadastro", () => {
    expect(sql).toMatch(/CREATE TRIGGER trg_apply_ai_evaluation_on_complete\s+AFTER UPDATE OF status ON public\.ai_evaluations/)
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS trg_mark_work_review_pending_after_completed_ai_eval/)
  })

  it("nota manual não é sobrescrita pela avaliação", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION public.apply_ai_evaluation("), sql.indexOf("COMMENT ON FUNCTION public.apply_ai_evaluation"))
    expect(fn).toMatch(/m\.source = 'manual'/)
    expect(fn).toMatch(/WHERE public\.category_scores\.source <> 'manual'/)
  })

  it("as duas funções só rodam pela service role", () => {
    for (const assinatura of ["apply_ai_evaluation(uuid, numeric)", "undo_ai_evaluation(uuid, uuid, text, numeric)"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${assinatura} FROM PUBLIC, anon, authenticated`)
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${assinatura} TO service_role`)
    }
  })

  it("o desfazer recusa a avaliação que não é a em vigor", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION public.undo_ai_evaluation("), sql.indexOf("COMMENT ON FUNCTION public.undo_ai_evaluation"))
    expect(fn).toMatch(/só a avaliação em vigor/)
  })
})
