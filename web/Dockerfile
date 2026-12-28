# The web app, for hosts that run containers. Keep /app/data on a permanent disk:
# losing the database means losing track of tips that wait in escrow.

# The full image has the compiler that better-sqlite3 needs.
FROM node:24 AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && rm -rf .next/cache

FROM node:24-slim
WORKDIR /app
COPY --from=build /app .
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# Listens on $PORT, or 3000 if the host doesn't set it.
CMD ["node_modules/.bin/next", "start"]
