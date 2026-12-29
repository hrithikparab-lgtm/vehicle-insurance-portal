FROM node:22-alpine
COPY server.js /app/server.js
ARG VERSION MODE=ok
ENV VERSION=$VERSION MODE=$MODE
USER node
CMD ["node", "/app/server.js"]
