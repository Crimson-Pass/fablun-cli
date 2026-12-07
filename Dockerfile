FROM node:22-alpine

WORKDIR /app

COPY package.json LICENSE README.md ./
COPY bin ./bin
COPY src ./src
COPY skills ./skills

USER 1000:1000
STOPSIGNAL SIGINT

ENTRYPOINT ["node", "bin/fablun.js", "mcp"]
