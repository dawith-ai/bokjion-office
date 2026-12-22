FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node lib/ /app/lib/
COPY --chown=node:node public/ /app/public/
COPY --chown=node:node selfhost/ /app/selfhost/
COPY --chown=node:node drizzle/ /app/drizzle/
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV WELFARE_DB=/app/data/welfare.sqlite WELFARE_PORT=8080 WELFARE_BIND=0.0.0.0
EXPOSE 8080
CMD ["node","selfhost/server.mjs"]
