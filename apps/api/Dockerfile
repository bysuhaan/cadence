FROM node:24-alpine AS base
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/

COPY apps/web/package.json ./apps/web/
RUN npm ci --ignore-scripts --no-fund --no-audit

COPY packages/shared/src ./packages/shared/src
COPY apps/api/src ./apps/api/src
COPY apps/extension ./apps/extension

RUN npm run build --workspace=packages/shared && npm run build --workspace=apps/api

ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
