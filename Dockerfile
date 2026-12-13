# ─────────────────────────────────────────────────────────────────────────────
# Campus Mobility — production image (multi-stage build)
#   Stage 1 builds the React client; stage 2 is a small runtime with only
#   production dependencies, running as a non-root user.
#   Build:  docker build -t campus-mobility .
#   Run:    docker run -p 3000:3000 --env-file .env campus-mobility
# ─────────────────────────────────────────────────────────────────────────────

# Stage 1: build the React client
FROM node:22-alpine AS client
WORKDIR /client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: the API (also serves the built client, handy for single-box runs)
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY --from=client /client/dist ./client/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:3000/api/v1/health || exit 1
CMD ["node", "src/server.js"]
