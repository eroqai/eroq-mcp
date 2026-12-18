# stdio MCP server (the same code as `npx -y @eroq/cli mcp`), no dependencies.
# Tools need an API key at call time: docker run -i -e EROQ_API_KEY=eroq_sk_... <image>
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY bin ./bin
ENTRYPOINT ["node", "bin/eroq.mjs", "mcp"]
