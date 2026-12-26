const stop = new Set(
  "a an the how what which who why where when much many long can could would should must does do did are is was were will be been being to for by at of in on about with from through into according we i my you your it its this that there and or as they their have has had me our us tell please document pdf book".split(
    " ",
  ),
);

function terms(text) {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\d]+/gu) || [])
      .filter((w) => !stop.has(w))
      .map((w) =>
        w
          .replace(/(?<=.{3})ies$/, "y")
          .replace(/(?<=.{3})(ing|ed|s)$/, "")
          .slice(0, 5),
      ),
  );
}

// Rank individual sentences, keeping the original passage for verification.
export function rank(chunks, question) {
  const query = terms(question);
  const candidates = [];
  const counts = new Map();
  for (const chunk of chunks) {
    for (const line of chunk.text.split(/\n+/)) {
      for (const match of line.matchAll(/.+?(?:[.!?](?=\s|$)|$)/gu)) {
        const answer = match[0].trim();
        if (!answer) continue;
        const words = terms(answer);
        for (const w of words) counts.set(w, 1 + (counts.get(w) || 0));
        candidates.push({ chunk, answer, words });
      }
    }
  }
  const weight = (w) =>
    1 + Math.log((1 + candidates.length) / (1 + (counts.get(w) || 0)));
  const numeric =
    /\b(how (much|many|long)|percent(age)?|cost|price|amount|year)\b/i.test(
      question,
    );
  const hits = [];
  for (const { chunk, answer, words } of candidates) {
    const matched = [...query].filter((w) => words.has(w));
    if (!matched.length) continue;
    const score =
      matched.reduce((sum, w) => sum + weight(w), 0) / (1 + words.size / 45);
    const number = /\d/.test(answer.replace(/#\d+/g, ""));
    const coverage = matched.length / query.size;
    const tableRow = /^\d+(?:\.\d+)?%/.test(answer);
    const confident =
      (numeric && tableRow && coverage >= 0.25) ||
      coverage >= 0.45 ||
      (matched.length >= 2 && coverage >= 0.3) ||
      (number &&
        numeric &&
        coverage >= 0.2 &&
        matched.some((w) => counts.get(w) === 1));
    if (!confident) continue;
    const boost = numeric && number ? (tableRow ? 5 : 3) : 1;
    hits.push({
      ...chunk,
      answer,
      score: score * boost * (1 + (chunk.similarity || 0)),
      confident,
    });
  }
  return hits
    .sort(
      (a, b) => Number(b.confident) - Number(a.confident) || b.score - a.score,
    )
    .filter((hit, i, list) => list.findIndex((x) => x.text === hit.text) === i)
    .slice(0, 5);
}
