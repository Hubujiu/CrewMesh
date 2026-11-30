FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json tsconfig.team.json ./
COPY src ./src
RUN npm run team:build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 700 /data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/out/team-server ./out/team-server
USER node
ENV CREWMESH_TEAM_HOST=0.0.0.0 CREWMESH_FILES_DIR=/data
EXPOSE 4718
CMD ["node", "out/team-server/team/server.js"]
