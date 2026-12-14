FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.json tsconfig.server.json ./
RUN npm ci --no-audit --no-fund

COPY server ./server
COPY web ./web
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates tar gzip \
  && rm -rf /var/lib/apt/lists/*

# Install official Linux x86_64 Nervos Fiber v0.10.1 and CKB v0.210.0 portable binaries
ARG FNN_VERSION=v0.10.1
ARG CKB_VERSION=v0.210.0

RUN curl -sSfL "https://github.com/nervosnetwork/fiber/releases/download/${FNN_VERSION}/fnn_${FNN_VERSION}-x86_64-linux-portable.tar.gz" \
    | tar -xz -C /tmp \
  && find /tmp -maxdepth 3 -name fnn -type f -exec mv {} /usr/local/bin/fnn \; \
  && chmod +x /usr/local/bin/fnn \
  && rm -rf /tmp/fnn*

RUN curl -sSfL "https://github.com/nervosnetwork/ckb/releases/download/${CKB_VERSION}/ckb_${CKB_VERSION}_x86_64-unknown-linux-gnu-portable.tar.gz" \
    | tar -xz -C /tmp \
  && find /tmp -maxdepth 3 -name ckb -type f -exec mv {} /usr/local/bin/ckb \; \
  && chmod +x /usr/local/bin/ckb \
  && rm -rf /tmp/ckb*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
COPY scripts ./scripts
RUN chmod +x /app/scripts/start-container.sh /app/scripts/fiber-devnet.sh

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
EXPOSE 3000

CMD ["/app/scripts/start-container.sh"]
