import { rank } from "./rank.mjs";
const template =
  "\nYou are a helpful assistant answering questions about a document.\nUse the provided context to answer the user's question.\nYou may summarize or reasonably infer the answer from the information\ncontained in the context.\nIf the context genuinely does not contain enough information,\nsay that the information is not available in the provided context.\nContext:\n@context\nQuestion:\n@question\nAnswer:\n";
const $ = (s) => document.querySelector(s),
  status = $("#status"),
  results = $("#results");
let model,
  chunks = [];
function card(title, body) {
  const article = document.createElement("article"),
    b = document.createElement("b");
  b.textContent = title;
  article.append(b, "\n" + body);
  results.append(article);
}
async function read(file) {
  if (file.size > 20e6) throw Error("Choose a PDF under 20 MB.");
  const base = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
  const pdf = await import(base + "pdf.min.mjs");
  pdf.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
  const doc = await pdf.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
  }).promise;
  const parts = [];
  try {
    if (doc.numPages > 100) throw Error("Choose a PDF with at most 100 pages.");
    for (let page = 1; page <= doc.numPages; page++) {
      const content = await (await doc.getPage(page)).getTextContent();
      const t = content.items
        .map((i) => i.str + (i.hasEOL ? "\n" : " "))
        .join("")
        .replace(/-\n/g, "")
        .replace(/\s+(?=\d+(?:\.\d+)?%\s)/g, "\n")
        .replace(/[ \t]+/g, " ")
        .replace(/\n(?!\d+(?:\.\d+)?%\s)/g, " ")
        .trim();
      for (let i = 0; i < t.length; i += 800) {
        parts.push({ page, text: t.slice(i, i + 1000) });
        if (parts.length > 500) throw Error("Please choose a shorter PDF.");
        if (i + 1000 >= t.length) break;
      }
    }
  } finally {
    await doc.destroy();
  }
  if (!parts.length)
    throw Error("No text found. Try a PDF with selectable text.");
  return parts;
}
async function search(q) {
  if (!$("#semantic").checked)
    return rank(
      chunks.map(({ page, text }) => ({ page, text })),
      q,
    );

  try {
    status.textContent = "Preparing the search model…";
    if (!model) {
      const { pipeline, env } =
        await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js");
      env.allowLocalModels = false;
      model = await Promise.race([
        pipeline("feature-extraction", "Xenova/bge-small-en-v1.5", {
          dtype: "q8",
        }),
        new Promise((_, reject) => setTimeout(reject, 45000)),
      ]);
    }
    const embed = async (t) =>
      (await model(t, { pooling: "cls", normalize: true })).data;
    const v = await embed(q);
    for (const [i, c] of chunks.entries()) {
      status.textContent =
        "Searching passage " + (i + 1) + " of " + chunks.length;
      c.vector ??= await embed(c.text);
      c.similarity = v.reduce((sum, x, j) => sum + x * c.vector[j], 0);
    }
    return rank(chunks, q);
  } catch {
    status.textContent = "Semantic model unavailable. Using text search.";
    return rank(
      chunks.map(({ page, text }) => ({ page, text })),
      q,
    );
  }
}
const form = $("form");
$("#pdf").onchange = () => {
  chunks = [];
  results.replaceChildren();
  status.textContent = "";
};
form.onsubmit = async (e) => {
  e.preventDefault();
  const q = $("#q").value.trim(),
    key = $("#key").value.trim();
  if (!q) return;
  for (const x of form.elements) x.disabled = true;
  results.replaceChildren();
  status.textContent = "Reading PDF…";
  try {
    if (!chunks.length) chunks = await read($("#pdf").files[0]);
    const hits = await search(q);
    if (!status.textContent.startsWith("Semantic model unavailable"))
      status.textContent = "";
    if (!hits[0]?.confident) {
      status.textContent =
        "I couldn’t find enough evidence in this document. Try rephrasing your question.";
      return;
    }
    const best = hits[0];
    card("Answer · Page " + best.page, best.answer);

    if (key) {
      status.textContent = "Generating with Gemini…";
      const context = hits
        .map((c) => "Page " + c.page + "\n" + c.text)
        .join("\n\n");
      const text = template.replace(/@context|@question/g, (s) =>
        s === "@context" ? context : q,
      );
      try {
        const api = "https://generativelanguage.googleapis.com/v1beta/";
        const catalog = await (
          await fetch(api + "models", {
            headers: { "x-goog-api-key": key },
            signal: AbortSignal.timeout(10000),
          })
        ).json();
        const modelName = catalog.models
          .filter(
            (m) =>
              /^models\/gemini-[0-9.]+-flash$/.test(m.name) &&
              m.supportedGenerationMethods?.includes("generateContent"),
          )
          .map((m) => m.name)
          .sort()
          .pop();
        if (!modelName) throw Error();
        const response = await fetch(api + modelName + ":generateContent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": key,
          },
          body: JSON.stringify({ contents: [{ parts: [{ text }] }] }),
          signal: AbortSignal.timeout(45000),
        });
        const answer = (await response.json()).candidates[0].content.parts
          .map((p) => p.text)
          .join("");
        if (!answer) throw Error();
        card("Gemini answer", answer);
      } catch {
        card(
          "Gemini unavailable",
          "Check your API key, model access and quota. Retrieved passages appear below.",
        );
      }
    }
    if (key) status.textContent = "";
    const sources = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "View supporting passages";
    sources.append(summary);
    for (const hit of hits) {
      if (!hit.confident) continue;
      const passage = document.createElement("article");
      passage.textContent = "Page " + hit.page + "\n" + hit.text;
      sources.append(passage);
    }
    results.append(sources);
  } catch (err) {
    status.textContent = err.message;
  } finally {
    for (const x of form.elements) x.disabled = false;
  }
};
$("#sample").onchange = () => {
  const use = $("#sample").checked;
  $("#pdf").required = !use;
  $("#pdf").parentElement.hidden = use;
  $("#q").value = use ? "How are embeddings stored?" : "";
  chunks = use
    ? [
        {
          page: 1,
          text: "The ingestion script extracts PDF text with PyMuPDF. It cleans line breaks and spacing before splitting the document into chunks of 1,000 characters with 200 characters of overlap.",
        },
        {
          page: 2,
          text: "The Python project converts chunks into embeddings using BAAI/bge-small-en-v1.5. These vectors are stored in a persistent ChromaDB collection alongside the original passages and their chunk indices.",
        },
        {
          page: 3,
          text: "At query time the system retrieves the five nearest passages and passes their text and the question to Gemini. The prompt instructs Gemini to flag missing information.",
        },
      ]
    : [];
  results.replaceChildren();
  status.textContent = "";
};
