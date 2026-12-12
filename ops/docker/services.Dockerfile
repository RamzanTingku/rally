# One image with the gateway, every service and the bundle (TDD §2.5). Compose runs one container per
# service from it, each with its own command; a host can run a single service the same way.
FROM node:22-alpine AS build
ENV CI=true
RUN corepack enable
WORKDIR /repo
COPY . .
# No `pnpm prune --prod`: it drops the workspace links the services import each other through.
RUN pnpm install --frozen-lockfile && pnpm turbo build --filter="./services/*"

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build /repo /repo
USER node
# Compose sets the working directory to services/<name>.
CMD ["node", "--import", "@rally/service-kit/instrument", "dist/main.js"]
