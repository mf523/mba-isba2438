FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts tsconfig.json next.config.ts ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY src ./src
COPY public ./public
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --retries=12 CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server.js"]

FROM deps AS worker
WORKDIR /app
COPY prisma.config.ts tsconfig.json next.config.ts ./
COPY src ./src
ENV NODE_ENV=production
CMD ["./node_modules/.bin/tsx", "src/worker.ts"]

FROM worker AS migrate
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && ./node_modules/.bin/tsx prisma/seed.ts"]

FROM deps AS migrate-test
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]
