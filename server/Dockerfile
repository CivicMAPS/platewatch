# syntax=docker/dockerfile:1.7
# Build from the repository root: docker build -f server/Dockerfile -t platewatch-server .
FROM node:22-bookworm-slim AS build
WORKDIR /app
ARG VITE_GOOGLE_MAPS_API_KEY
ARG VITE_GOOGLE_MAPS_MAP_ID
COPY . .
# Keep development dependencies in the build step and copy only the assembled runtime tree.
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi && \
    npm ci --no-audit --no-fund && npm run build && npm run server:build && npm run console:build && \
    mkdir /out && mv dist dist-server /out/ && \
    cp -r server/console /out/dist-server/console && \
    cp -r dist-console /out/dist-server/console-next && \
    cp -r server/pay/public /out/dist-server/pay && \
    cp -r server/public /out/dist-server/public && \
    cp -r src/styles/civicmaps /out/dist-server/civicmaps && \
    cp server/runtime-package.json /out/package.json && \
    rm -rf node_modules && npm cache clean --force

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/ ./
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi && \
    npm install --omit=dev --no-audit --no-fund && npm cache clean --force && \
    chmod -R a+rX /app/dist-server && \
    mkdir /app/platewatch-photos && chown node:node /app/platewatch-photos
# Amazon RDS certificate authorities (used when PLATEWATCH_DB_CA_FILE points here: deploy/aws).
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/rds-ca.pem
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist-server/server.mjs"]
