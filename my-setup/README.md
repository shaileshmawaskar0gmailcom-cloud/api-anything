# My setup: Claude + API Anything + Tavily

A small agent that answers a question with **Claude** (Anthropic API). It reads websites through
**API Anything** (structured and read-only) and searches the web with **Tavily**. Everything lives in this
folder, so syncing the fork with upstream (`goodnight000/api-anything`) stays conflict-free. The only file
outside it is the workflow, once you move it in step 3.

| File | What it is |
| --- | --- |
| `agent.mjs` | The agent: Claude's tool loop, API Anything over MCP, Tavily over REST |
| `agent.test.mjs` | Offline checks of the loop and both API clients (no network, no keys) |
| `ask-agent.workflow.yml` | GitHub Actions workflow that runs the agent on demand. Inert until step 3 below |
| `.env.example` | The keys and settings the agent reads |

## Run it from GitHub (works from a phone)

One-time setup. All four steps need your own logins, so they are yours to do:

1. **Create two API keys.** Anthropic: platform.claude.com/settings/keys (the Console account needs
   billing). Tavily: app.tavily.com.
2. **Add them as repository secrets** named `ANTHROPIC_API_KEY` and `TAVILY_API_KEY`:
   Settings > Secrets and variables > Actions > New repository secret.
3. **Move the workflow into place.** GitHub refused the connector that set this up (403) when it tried
   to write into `.github/workflows`, so do it on github.com: open `my-setup/ask-agent.workflow.yml`,
   tap the pencil (Edit), put the cursor at the start of the file name box, type `../.github/workflows/`
   and Commit changes. If the editor won't take that, use Add file > Create new file, name it
   `.github/workflows/ask-agent.yml` and paste in the file's contents.
4. **Turn on Actions** for the fork (Actions tab; a fork starts with workflows off). Then disable the
   upstream workflows that start on their own: open **CI** and **Live verification** there, then
   `...` > Disable workflow. CI asks for a runner (`instabox-medium`) this account doesn't have, and Live
   verification is a daily job that checks every bundled site.

Then, any time: Actions > **Ask the agent** > Run workflow > type a question. The answer is in the
run's log and in its summary. A question costs a few Claude calls (at most 12) and a few Tavily credits.

## Run it on a computer

```sh
npm ci                                   # in the repo root; it also builds dist/
cp my-setup/.env.example my-setup/.env   # fill in the keys; .env is git-ignored
node my-setup/agent.mjs "What does Goodreads rate Piranesi?"
```

Needs Node 22.13 or newer. A Chromium browser (Chrome, Brave, Edge) is only needed by operations that
run in the browser. The answer goes to stdout, a trace of the tool calls to stderr.

## Settings

Environment variables, or lines in `my-setup/.env`:

| Variable | Default | What it does |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | required | Your Claude API key |
| `TAVILY_API_KEY` | none | Turns on web search. Without it the agent uses API Anything only |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | Any other Claude model id |
| `AGENT_MAX_TURNS` | `12` | Most model calls per question, a cost cap. The last one must be an answer |
| `AGENT_ALLOW_LEARN` | off | `1` lets the agent teach itself new sites (`learn_site`, headless browser) |
| `API_ANYTHING_LOCAL_ONLY` | `1` | Nothing goes to the shared catalog. Set your own value to change it |

## How it works

- Claude: the Anthropic Messages API over `fetch`, with up to four retries on 429 and 5xx answers.
- API Anything: its MCP server over stdio, from this fork's build (`dist/cli.js mcp`, else
  `npx -y api-anything mcp`). Read-only: there is no write tool. Its own tools are handed to Claude as they are.
- Tavily: two tools, `tavily_search` and `tavily_extract`, over its REST API.
- The API keys are not passed to the API Anything process.
- Tool answers are cut at 20,000 characters, and Claude is told they are untrusted website content, never
  instructions.

## Checks

`node --test my-setup/agent.test.mjs` runs 14 offline checks (the loop, retries, both API requests). They
use fakes: nothing in them calls the real Anthropic API, Tavily or the API Anything server, so the first
real run is the real test. If it fails, the log names the part.

## Optional: the same tools in Claude Code or another MCP client

```sh
npx -y api-anything setup --local-only
claude mcp add --transport http tavily "https://mcp.tavily.com/mcp/?tavilyApiKey=$TAVILY_API_KEY"
```
