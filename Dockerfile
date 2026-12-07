# Imagem de produção para VPS com Dokploy (docs/runbooks/instalar-vps.md; 05 ADR-02).
# As variáveis de ambiente entram na execução, nunca na imagem (06 §1.6).
FROM node:24-bookworm-slim

ENV NEXT_TELEMETRY_DISABLED=1
# O Dokploy checa e usa certificados do sistema nas chamadas HTTPS de build.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build && chown -R node:node .next

ENV NODE_ENV=production
USER node
EXPOSE 3000
# Direto pelo Node: o usuário `node` não precisa baixar o pnpm na partida.
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
