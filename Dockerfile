# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
# Lacre dos atributos protegidos dos níveis (embutido no build): quem decide é o fly.toml ([build.args] e [env],
# os dois iguais — servidor e navegador precisam concordar). Fim do lacre na publicação: D6, 30/12/2026.
ARG NEXT_PUBLIC_NIVEIS_LACRE
ENV NEXT_PUBLIC_NIVEIS_LACRE=$NEXT_PUBLIC_NIVEIS_LACRE
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# O commit publicado, para a proveniência das chamadas pagas e o /api/health (lib/ai/code-provenance.ts).
# A imagem não leva o repositório; quem passa o valor é o scripts/deploy.sh (--build-arg). Fica no FIM do estágio
# para não invalidar o cache das camadas acima a cada deploy. Sem o argumento, fica vazio e o app
# registra `sha: null` — a verdade quando o deploy foi um `flyctl deploy` direto.
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
