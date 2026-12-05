FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 DATABASE_PATH=/data/zhijian.sqlite
COPY --chown=node:node server.mjs ./
COPY --chown=node:node lib ./lib
COPY --chown=node:node dist ./dist
COPY --chown=node:node scripts/database.mjs scripts/healthcheck.mjs ./scripts/
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
USER node
VOLUME ["/data"]
EXPOSE 4173
CMD ["node", "server.mjs"]
