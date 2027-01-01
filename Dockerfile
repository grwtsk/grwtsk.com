FROM rust:bookworm AS generator
WORKDIR /app
RUN rustup target add wasm32-unknown-unknown
COPY source/generator source/generator
RUN cargo build --locked --release --manifest-path source/generator/Cargo.toml
RUN mkdir -p source/web && source/generator/target/release/site-generator --homepage source/web/.generated
# Generate the numerical spectrum from scratch in a layer with no reference data.
COPY source/web/scripts/prime-ordinates.cpp /app/
RUN g++ -O3 -std=c++17 -ffp-contract=off prime-ordinates.cpp -o prime-ordinates && \
    ./prime-ordinates > source/web/.generated/prime-ordinates.bin
COPY source/affine source/affine
RUN cargo build --locked --release --target wasm32-unknown-unknown --manifest-path source/affine/Cargo.toml
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY source/web/kernels source/web/kernels
COPY source/web/scripts/build-kernels.mjs source/web/scripts/
RUN node source/web/scripts/build-kernels.mjs

FROM node:22-bookworm-slim AS vite
WORKDIR /app/source/web
COPY source/web/package.json source/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY source/web/vite.config.mjs source/web/spec-pages.mjs ./
COPY source/web/scripts/compile-colony.mjs ./scripts/
COPY source/web/src ./src
COPY --from=generator /app/source/affine/target/wasm32-unknown-unknown/release/affine.wasm ./public/affine.wasm
COPY --from=generator /app/source/web/.generated .generated
RUN node scripts/compile-colony.mjs && npm run build:static && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000 COLONY_VOLUME=1
WORKDIR /app
COPY --from=vite /app/source/web/dist ./dist
COPY --from=vite /app/source/web/node_modules ./node_modules
COPY --from=vite /app/source/web/.generated/colony.json ./.generated/colony.json
COPY source/web/src/colonization ./src/colonization
COPY source/web/src/chamber/voices.js ./src/chamber/
COPY source/web/studies.mjs source/web/spec-pages.mjs ./
COPY source/web/src/k-theory ./src/k-theory
COPY source/web/src/domain/spectral-prefix.js ./src/domain/
COPY source/web/package.json source/web/server.mjs source/web/collective.mjs source/web/memory-http.mjs source/web/daily-traffic.mjs source/web/traffic-snapshot.json ./
# The Railway mount exists only at startup. server.mjs creates its own
# subdirectory, then switches to uid/gid 10001 before listening.
RUN mkdir -p /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
