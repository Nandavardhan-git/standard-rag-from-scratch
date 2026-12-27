import test from "node:test";
import assert from "node:assert/strict";
import { local, retrieve, isOverview } from "../web/retrieval.mjs";
import { explain, generate, connect } from "../web/gemini.mjs";
const docs = ["one", "two"].map((name) => ({
  parts: Array.from({ length: 10 }, (_, i) => ({
    page: i + 1,
    name,
    text:
      "This section covers the importance of listening to others. Topic " +
      i +
      ".",
    vector: [0, 1],
  })),
}));
test("overview works before embeddings and includes both files", () => {
  const question = "tell me about this book";
  const hits = retrieve(docs, question, 5);
  assert.ok(isOverview(question));
  assert.equal(hits.length, 5);
  assert.equal(new Set(hits.map((h) => h.name)).size, 2);
  assert.match(local(hits, question), /listening/);
  assert.equal(isOverview("Tell me about the book sales in July"), false);
});
test("top K vector selection and local fallback", () => {
  const example = [
    {
      parts: [
        { text: "Travel costs are limited to $20.", vector: [1, 0] },
        ...docs[0].parts,
      ],
    },
  ];
  assert.equal(
    retrieve(example, "travel", 1, [1, 0])[0].text,
    "Travel costs are limited to $20.",
  );
  assert.match(
    local(retrieve(example, "travel costs", 3), "travel costs"),
    /20/,
  );
});
test("HTTP codes and timeouts have distinct messages", () => {
  for (const code of [400, 401, 403, 404, 429, 500, 503, 504])
    assert.match(explain(Error(String(code))), new RegExp(code));
  assert.match(explain(new DOMException("", "TimeoutError")), /time/);
});
test("model listing alone cannot connect and a split stream works", async (t) => {
  const models = [
    {
      name: "models/gemini-2.5-flash",
      supportedGenerationMethods: ["generateContent"],
    },
  ];
  let reject = true;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.ok(!url.includes("dummy"));
    assert.equal(opts.headers["x-goog-api-key"], "dummy");
    if (!opts.body) return Response.json({ models });
    if (reject) return new Response("", { status: 503 });
    return new Response(
      new ReadableStream({
        start(c) {
          for (const text of [
            "da",
            'ta: {"candidates":[{"content":{"parts":[{"text":"OK"}]},"finishReason":"STOP"}]}\n\n',
          ])
            c.enqueue(new TextEncoder().encode(text));
          c.close();
        },
      }),
    );
  });
  await assert.rejects(connect("dummy", new AbortController()), /503/);
  reject = false;
  assert.equal(
    (await connect("dummy", new AbortController())).model,
    "gemini-2.5-flash",
  );
});
