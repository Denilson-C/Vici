FROM node:22-alpine

WORKDIR /app
COPY server.js /app/server.js

ENV PORT=8787
ENV DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8787

CMD ["node", "/app/server.js"]
