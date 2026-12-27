FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY build.mjs LICENSE ./
COPY src/ src/
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production BIND_ADDRESS=0.0.0.0 PORT=8080 ORDER_DB=/data/orders.sqlite
RUN mkdir /data && chown node:node /data
COPY --from=build /app/node_modules/ node_modules/
COPY --from=build /app/dist/ dist/
COPY billing/*.mjs billing/
COPY billing/web/ billing/web/
USER node
EXPOSE 8080
CMD ["node", "billing/start.mjs"]
