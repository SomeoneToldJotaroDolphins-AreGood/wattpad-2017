FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/relay/package.json apps/relay/tsconfig.json ./apps/relay/

RUN pnpm install --frozen-lockfile

COPY packages/shared/src ./packages/shared/src
COPY apps/relay/src ./apps/relay/src
COPY apps/relay/api ./apps/relay/api

RUN pnpm --filter @wattpad2017/shared build && pnpm --filter @wattpad2017/relay build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/relay/package.json ./apps/relay/package.json
COPY --from=builder /app/apps/relay/node_modules ./apps/relay/node_modules
COPY --from=builder /app/apps/relay/dist ./apps/relay/dist

EXPOSE 8080
CMD ["node", "apps/relay/dist/src/server.js"]
