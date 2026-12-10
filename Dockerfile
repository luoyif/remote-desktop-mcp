FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/app/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir -m 700 data && chown node:node data
COPY hub ./hub
COPY agent ./agent
USER node
EXPOSE 8787
CMD ["node", "hub/server.mjs"]
