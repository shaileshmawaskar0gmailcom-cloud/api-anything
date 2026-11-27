# My setup: API Anything + LLM + Tavily

This folder is my own addition to the fork. Nothing outside `my-setup/` is changed, so syncing
with upstream (`goodnight000/api-anything`) stays conflict-free.

## The stack

| Piece | What it does |
| --- | --- |
| API Anything | Turns websites into JSON operations an agent can call (MCP, CLI, TypeScript, Python, HTTP). Runs on my machine. No API key needed. |
| An LLM | The agent's brain. Claude Code, Codex, Cursor and similar clients already include one. For my own scripts I bring a key. |
| Tavily | Web search, extract, map and crawl API for pages API Anything doesn't cover. Needs a Tavily key. |

## 1. Requirements

- Node 22.13 or newer (`node --version`)
- A Tavily API key from https://app.tavily.com
- One LLM API key, only if I write my own scripts

## 2. Install and test API Anything

```sh
git clone https://github.com/shaileshmawaskar0gmailcom-cloud/api-anything.git
cd api-anything
npm ci
npx -y api-anything call hacker-news search query=sqlite --fields title,url --max-tier 1
```

Expect `"ok":true` and `"tier":1` (plain HTTP, no browser).

## 3. Connect it to an agent

```sh
npx -y api-anything setup
```

Pick the client (Claude Code, Codex, Cursor, Claude Desktop, Gemini CLI or VS Code), then restart
it. Add `--local-only` to keep searches off the shared catalog. Details: `docs/QUICKSTART.md`.

## 4. Add Tavily

Load the keys first (they live in `my-setup/.env`, which is git-ignored):

```sh
set -a; source my-setup/.env; set +a
```

Claude Code (remote MCP):

```sh
claude mcp add --transport http tavily "https://mcp.tavily.com/mcp/?tavilyApiKey=$TAVILY_API_KEY"
```

Any other MCP client (local server), with the key filled in on my machine only:

```json
{
  "mcpServers": {
    "tavily-mcp": {
      "command": "npx",
      "args": ["-y", "tavily-mcp@latest"],
      "env": { "TAVILY_API_KEY": "<my-key, never commit>" }
    }
  }
}
```

Tavily then adds `tavily_search`, `tavily_extract`, `tavily_map` and `tavily_crawl` next to the
API Anything tools.

## 5. Keys

Copy `.env.example` to `.env` in this folder and fill it in. Never commit real keys. In GitHub
Codespaces or Actions, use Settings > Secrets and variables instead of a file.
