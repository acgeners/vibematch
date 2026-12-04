import "server-only"
import { createClient } from "@supabase/supabase-js"

// Cliente com service role — SOMENTE server-side. O `server-only` faz o build FALHAR se um componente
// client o importar (o comentário sozinho não impedia). Os scripts que o usam rodam com
// `--tsconfig tsconfig.smoke.json`, que troca o pacote por um stub.
export function createAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  )
}
