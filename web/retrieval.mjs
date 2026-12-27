import { rank } from "./rank.mjs";

export function isOverview(q) {
  return /^(?:please )?(?:(?:tell me about|summari[sz]e|give me (?:a |an )?(?:summary|overview) of|what is|what's) (?:this |the |these |my )?(?:book|text|document|pdf|paper|documents|pdfs)(?: about)?|summari[sz]e(?: the key points)?|what are the (?:main findings|key points)|overview|summary)[.!? ]*$/i.test(
    q.trim(),
  );
}
function sentences(p) {
  return p.text
    .replace(/\s+/g, " ")
    .replace(/^(?:welcome|introduction|abstract)\s+/i, "")
    .replace(/^([B-HJ-Z]) ([a-z]{3,})\b/, "$1$2")
    .replace(/^.{4,72}?\s\d{1,2}\s+(?=[A-Z])/, "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        /^[A-Z“"‘]/.test(s) &&
        s.length >= 35 &&
        s.length < 360 &&
        /[.!?]$/.test(s) &&
        !/(copyright|download|application|www\.|https?:|all rights reserved)/i.test(
          s,
        ),
    );
}
// Round-robin sections and documents so broad questions include more than the first page.
export function overview(docs, k) {
  const queues = docs.map((d) => {
    const useful = d.parts.filter((p) => sentences(p).length);
    const pool = useful.length ? useful : d.parts;
    const count = Math.min(k, pool.length);
    const toc = d.parts.find((p) => /^(table of )?contents\b/i.test(p.text));
    const selected = Array.from({ length: count }, (_, i) => {
      const start = Math.floor((i * pool.length) / count),
        end = Math.floor(((i + 1) * pool.length) / count);
      const group = pool.slice(start, end);
      return (
        group.find((p) =>
          /^(welcome|introduction|abstract|executive summary|conclusion)\b/i.test(
            p.text,
          ),
        ) || group[Math.floor((group.length - 1) / 2)]
      );
    });
    return [
      ...new Set(
        [selected[0], toc, ...selected.slice(1), ...pool].filter(Boolean),
      ),
    ];
  });
  const hits = [];
  while (hits.length < k && queues.some((q) => q.length)) {
    for (const queue of queues)
      if (queue.length && hits.length < k) hits.push(queue.shift());
  }
  return hits;
}
const tokens = (s) =>
  new Set(
    (s.toLowerCase().match(/[\p{L}\d]+/gu) || [])
      .filter(
        (w) =>
          w.length > 2 &&
          !/^(the|are|and|what|where|was|does|this|that|how|for|who|can|about|from|with|when)$/.test(
            w,
          ),
      )
      .map((w) => w.slice(0, 5)),
  );
export function retrieve(docs, q, k, v) {
  if (isOverview(q)) return overview(docs, k);
  const words = tokens(q);
  return docs
    .flatMap((d) => d.parts)
    .map((p) => {
      const terms = tokens(p.text);
      const coverage =
        [...words].filter((w) => terms.has(w)).length / Math.max(1, words.size);
      const similarity =
        v && p.vector ? v.reduce((s, x, i) => s + x * p.vector[i], 0) : 0;
      return {
        ...p,
        similarity,
        score: similarity + (v ? 0.22 : 1) * coverage,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
export function local(hits, q) {
  if (isOverview(q)) {
    const seen = new Set(),
      lines = [];
    hits.forEach((p, i) => {
      const topics = p.text
        .split(/\s+\d{1,3}\s+(?=[A-Z])/)
        .slice(1)
        .filter((t) => t.length > 6 && t.length < 80);
      const s =
        /^(table of )?contents\b/i.test(p.text) && topics.length >= 3
          ? "Topics include " + topics.slice(0, 5).join(", ") + "."
          : sentences(p).find((t) => !seen.has(t)) ||
            "… " + p.text.slice(0, 180) + " …";
      if (s && !seen.has(s)) {
        seen.add(s);
        lines.push("• " + s + " [" + (i + 1) + "]");
      }
    });
    return lines.join("\n\n");
  }
  const titleWords = new Set(
    hits.flatMap((p) =>
      (p.name || "")
        .toLowerCase()
        .replace(/\.pdf$/, "")
        .split(/\W+/),
    ),
  );
  const specific = q
    .split(/\s+/)
    .filter((word) => !titleWords.has(word.toLowerCase()))
    .join(" ");
  const best = rank(hits, specific)[0] || rank(hits, q)[0];
  return best
    ? best.answer +
        " [" +
        (hits.findIndex((h) => h.text === best.text) + 1) +
        "]"
    : "No clear local match. Try a specific topic or review the retrieved passages.";
}
