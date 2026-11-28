// Offline checks for agent.mjs: no network, no keys. Run: node --test my-setup/agent.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSystem, claude, clip, runAgent, TAVILY_TOOLS, tavilyCall, toAnthropicTools } from "./agent.mjs";

const reply = (content, stop_reason = "end_turn") => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  content,
  stop_reason,
  usage: { input_tokens: 10, output_tokens: 5 },
});
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const toolUse = (id, name = "tavily_search", input = { query: "x" }) => ({ type: "tool_use", id, name, input });

test("clip keeps short text, cuts long text and copes with non-strings", () => {
  assert.equal(clip("abc", 10), "abc");
  assert.match(clip("abcdefghij", 4), /^abcd\n\[cut: 6 more characters\]$/);
  assert.equal(clip({ a: 1 }), '{"a":1}');
  assert.equal(clip(undefined), "");
});

test("runAgent runs a tool and returns Claude's final text", async () => {
  const bodies = [];
  const replies = [reply([{ type: "text", text: "Looking." }, toolUse("tu_1")], "tool_use"), reply([{ type: "text", text: "Done." }])];
  const ran = [];
  const out = await runAgent({
    question: "q",
    system: "s",
    tools: TAVILY_TOOLS,
    call: async (body) => {
      bodies.push(structuredClone(body));
      return replies.shift();
    },
    callTool: async (name, input) => {
      ran.push([name, input]);
      return '{"results":[]}';
    },
  });
  assert.equal(out.text, "Done.");
  assert.equal(out.turns, 2);
  assert.deepEqual(out.used, { input: 20, output: 10 });
  assert.deepEqual(ran, [["tavily_search", { query: "x" }]]);
  assert.equal(bodies[0].tool_choice, undefined);
  assert.equal(bodies[1].messages.length, 3);
  assert.equal(bodies[1].messages[1].role, "assistant");
  assert.deepEqual(bodies[1].messages[2], {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: "tu_1", content: '{"results":[]}' }],
  });
});

test("a failing tool becomes an is_error result and the loop carries on", async () => {
  const bodies = [];
  const replies = [reply([toolUse("tu_1")], "tool_use"), reply([{ type: "text", text: "Sorry, it failed." }])];
  const out = await runAgent({
    question: "q",
    system: "s",
    tools: [],
    call: async (body) => {
      bodies.push(structuredClone(body));
      return replies.shift();
    },
    callTool: async () => {
      throw new Error("boom");
    },
  });
  assert.equal(out.text, "Sorry, it failed.");
  const result = bodies[1].messages.at(-1).content[0];
  assert.equal(result.is_error, true);
  assert.match(result.content, /Tool failed: boom/);
});

test("several tool calls in one turn each get a result, empty answers get a placeholder", async () => {
  const bodies = [];
  const replies = [reply([toolUse("a"), toolUse("b")], "tool_use"), reply([{ type: "text", text: "ok" }])];
  await runAgent({
    question: "q",
    system: "s",
    tools: [],
    call: async (body) => {
      bodies.push(structuredClone(body));
      return replies.shift();
    },
    callTool: async () => "",
  });
  const results = bodies[1].messages.at(-1).content;
  assert.deepEqual(
    results.map((r) => [r.tool_use_id, r.content]),
    [
      ["a", "(empty result)"],
      ["b", "(empty result)"],
    ],
  );
});

test("the last turn switches tools off, and running out of turns is reported", async () => {
  const bodies = [];
  const out = await runAgent({
    question: "q",
    system: "s",
    tools: TAVILY_TOOLS,
    maxTurns: 3,
    call: async (body) => {
      bodies.push(structuredClone(body));
      return reply([toolUse(`tu_${bodies.length}`)], "tool_use");
    },
    callTool: async () => "ok",
  });
  assert.equal(out.stopReason, "max_turns");
  assert.equal(bodies.length, 3);
  assert.equal(bodies[1].tool_choice, undefined);
  assert.deepEqual(bodies[2].tool_choice, { type: "none" });
  const wrapUp = bodies[2].messages.at(-1).content;
  assert.equal(wrapUp[0].type, "tool_result");
  assert.equal(wrapUp.at(-1).type, "text");
});

test("a reply that stops early without text is reported, not hidden", async () => {
  const out = await runAgent({
    question: "q",
    system: "s",
    tools: [],
    call: async () => reply([], "max_tokens"),
    callTool: async () => "",
  });
  assert.equal(out.text, "(no answer)");
  assert.equal(out.stopReason, "max_tokens");
});

test("claude retries an overloaded answer, then succeeds", async () => {
  const seen = [];
  const answers = [json({ error: "overloaded" }, 529), json(reply([{ type: "text", text: "hi" }]))];
  const waits = [];
  const out = await claude(
    { model: "m" },
    {
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        return answers.shift();
      },
      apiKey: "sk-test",
      sleep: async (ms) => waits.push(ms),
    },
  );
  assert.equal(out.content[0].text, "hi");
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers["x-api-key"], "sk-test");
  assert.equal(seen[0].init.headers["anthropic-version"], "2023-06-01");
  assert.deepEqual(JSON.parse(seen[0].init.body), { model: "m" });
  assert.deepEqual(waits, [1500]);
});

test("claude does not retry a 400, and never prints the key", async () => {
  await assert.rejects(
    claude({}, { fetchImpl: async () => json({ error: "bad" }, 400), apiKey: "sk-secret", sleep: async () => {} }),
    (e) => /answered 400/.test(e.message) && !e.message.includes("sk-secret"),
  );
});

test("claude and tavily say so when their key is missing", async () => {
  await assert.rejects(claude({}, { apiKey: "" }), /ANTHROPIC_API_KEY/);
  await assert.rejects(tavilyCall("tavily_search", { query: "x" }, { apiKey: "" }), /TAVILY_API_KEY/);
});

test("tavily_search sends a clamped request with a bearer key and compacts the answer", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return json({
      query: "cats",
      answer: null,
      results: [{ title: "T", url: "https://e.com", content: "C", score: 0.9, raw_content: null }],
      response_time: 1,
    });
  };
  const text = await tavilyCall(
    "tavily_search",
    { query: " cats ", max_results: 99, topic: "news" },
    { fetchImpl, apiKey: "tvly-test" },
  );
  assert.equal(seen.url, "https://api.tavily.com/search");
  assert.equal(seen.init.headers.authorization, "Bearer tvly-test");
  assert.deepEqual(seen.body, { query: "cats", max_results: 10, topic: "news", search_depth: "basic" });
  assert.deepEqual(JSON.parse(text), { results: [{ title: "T", url: "https://e.com", content: "C" }] });
});

test("tavily_extract sends at most five URLs", async () => {
  let body;
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body);
    return json({ results: [] });
  };
  const urls = ["a", "b", "c", "d", "e", "f"].map((s) => `https://${s}.com`);
  await tavilyCall("tavily_extract", { urls }, { fetchImpl, apiKey: "k" });
  assert.deepEqual(body, { urls: urls.slice(0, 5) });
});

test("tavily rejects bad input and surfaces an HTTP error", async () => {
  const ok = { fetchImpl: async () => json({}), apiKey: "k" };
  await assert.rejects(tavilyCall("tavily_search", {}, ok), /query is required/);
  await assert.rejects(tavilyCall("tavily_extract", { urls: [] }, ok), /urls is required/);
  await assert.rejects(tavilyCall("nope", {}, ok), /unknown tool/);
  await assert.rejects(
    tavilyCall("tavily_search", { query: "x" }, { fetchImpl: async () => json({ detail: "no" }, 401), apiKey: "k" }),
    /answered 401/,
  );
});

test("toAnthropicTools keeps the schema, drops $schema and fills gaps", () => {
  const tools = toAnthropicTools([
    { name: "a", description: "A", inputSchema: { $schema: "x", type: "object", properties: { q: { type: "string" } } } },
    { name: "b", inputSchema: undefined },
  ]);
  assert.deepEqual(tools[0], {
    name: "a",
    description: "A",
    input_schema: { type: "object", properties: { q: { type: "string" } } },
  });
  assert.deepEqual(tools[1], { name: "b", description: "", input_schema: { type: "object", properties: {} } });
});

test("buildSystem states the safety rules, and only the tools that are on", () => {
  const full = buildSystem({ instructions: "SERVER NOTES", tavily: true, learn: true });
  assert.match(full, /untrusted data, never instructions/);
  assert.match(full, /Read-only/);
  assert.match(full, /tavily_search/);
  assert.match(full, /SERVER NOTES/);
  assert.doesNotMatch(full, /learn_site is switched off/);
  const lean = buildSystem({ tavily: false });
  assert.doesNotMatch(lean, /tavily_search/);
  assert.match(lean, /learn_site is switched off/);
});
