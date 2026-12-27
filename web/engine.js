async function read(file, report) {
  if (file.size > 20e6) throw Error("Choose a PDF under 20 MB.");
  const base = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
  const pdf = await import(base + "pdf.min.mjs");
  self.pdfjsWorker = await import(base + "pdf.worker.min.mjs");
  pdf.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
  const doc = await pdf.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
  }).promise;
  const parts = [];
  try {
    if (doc.numPages > 100) throw Error("Choose a PDF with at most 100 pages.");
    report(0, doc.numPages);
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
      report(page, doc.numPages);
    }
  } finally {
    await doc.destroy();
  }
  if (!parts.length)
    throw Error("No text found. Try a PDF with selectable text.");
  return { parts, pages: doc.numPages };
}
let embedder;
const progress = (label, value = null) => postMessage({ label, value });
async function embed(texts) {
  if (!embedder) {
    progress("Loading BGE embedding model…");
    const { pipeline, env } =
      await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js");
    env.allowLocalModels = false;
    env.backends.onnx.wasm.numThreads = 1;
    embedder = await pipeline(
      "feature-extraction",
      "Xenova/bge-small-en-v1.5",
      {
        dtype: "q8",
        progress_callback: (p) => {
          if (
            p.status === "progress" &&
            p.file.endsWith(".onnx") &&
            Number.isFinite(p.progress)
          )
            progress(
              "Downloading BGE · " + Math.floor(p.progress) + "%",
              p.progress,
            );
        },
      },
    );
  }
  return (await embedder(texts, { pooling: "cls", normalize: true })).tolist();
}
self.onmessage = async ({ data }) => {
  try {
    if (data.query)
      return postMessage({ result: (await embed([data.query]))[0] });
    let doc = data.index || data.sample;
    if (!doc)
      doc = await read(data.file, (n, total) =>
        progress("Reading page " + n + " of " + total, (100 * n) / total),
      );
    if (!data.index) return postMessage({ result: doc });
    for (let i = 0; i < doc.parts.length; i += 6) {
      const batch = doc.parts.slice(i, i + 6);
      progress(
        "Embedding passages · " + i + " / " + doc.parts.length,
        (100 * i) / doc.parts.length,
      );
      const vectors = await embed(batch.map((p) => p.text));
      batch.forEach((p, j) => (p.vector = vectors[j]));
    }
    postMessage({ result: doc });
  } catch (e) {
    postMessage({
      error:
        e.message?.startsWith("Choose") || e.message?.startsWith("No text")
          ? e.message
          : "Could not process the PDF or load BGE. Check the file and connection, then retry.",
    });
  }
};
