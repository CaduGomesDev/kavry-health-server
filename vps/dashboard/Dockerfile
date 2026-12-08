# Contexto de build: a raiz do repositorio (o painel serve os arquivos do agente em /agent).
# 1) build do front (React + Vite) direto em public/
FROM node:24-alpine AS web
WORKDIR /build/web
COPY vps/dashboard/web/package.json vps/dashboard/web/package-lock.json ./
RUN npm ci
COPY vps/dashboard/web ./
COPY vps/dashboard/public /build/public
RUN npm run build

# 2) servidor
FROM node:24-alpine
WORKDIR /app
COPY vps/dashboard/package.json vps/dashboard/package-lock.json ./
RUN npm ci --omit=dev
COPY vps/dashboard/*.js ./
COPY --from=web /build/public ./public
COPY agent/package.json agent/package-lock.json agent/agent.js agent/install.sh agent/install.ps1 ./agent/
COPY agent/src ./agent/src
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data NODE_OPTIONS=--disable-warning=ExperimentalWarning
VOLUME /data
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.js"]
