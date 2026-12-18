#!/usr/bin/env bash
# List the tools eroq's MCP server gives your key. Free: no credits spent.
#   export EROQ_API_KEY=eroq_sk_...   (create one at https://eroq.ai/dashboard/keys)
#   ./scripts/list-tools.sh
set -euo pipefail
: "${EROQ_API_KEY:?Set EROQ_API_KEY (create a key at https://eroq.ai/dashboard/keys)}"
curl -sS https://eroq.ai/mcp \
  -H "Authorization: Bearer $EROQ_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' \
  | jq -r '.result.tools[] | "\(.name)\t\(.title)"'
