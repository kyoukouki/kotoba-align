FROM node:22-bookworm-slim AS runtime

WORKDIR /app
COPY dist ./dist
COPY server.mjs ./server.mjs

ENV NODE_ENV=production
ENV PORT=3000

USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
