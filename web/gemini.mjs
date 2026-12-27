const api = "https://generativelanguage.googleapis.com/v1beta/models";
export function explain(err) {
  const codes = {
    400: "Google rejected the request. Check the API key and model settings.",
    401: "Google could not authenticate the key. Reconnect with a valid key.",
    403: "Access denied. Check API restrictions and Gemini permissions.",
    404: "Model unavailable. Disconnect and reconnect to refresh the model list.",
    429: "Quota or rate limit reached. Check usage before trying again.",
    500: "Google reported a server error. Try again later.",
    503: "Gemini is temporarily unavailable. Try again later.",
    504: "Google timed out. Try fewer passages.",
    blocked: "Gemini filtered the response. Review the local sources.",
    empty: "Google returned no answer text.",
    model: "No supported Flash model was found for this key.",
    incomplete: "The stream ended early. Any partial answer may be incomplete.",
    limit: "Response length limit reached. Try a narrower question.",
  };
  if (err.name === "TimeoutError")
    return "Google did not finish in time. Try fewer passages.";
  if (err.name === "AbortError") return "Request stopped.";
  return (
    (Number(err.message) ? "HTTP " + err.message + " · " : "") +
    (codes[err.message] ||
      "Could not complete the Google request. Check your network or browser restrictions.")
  );
}
async function call(path, key, controller, body) {
  const response = await fetch(api + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
    headers: {
      "x-goog-api-key": key,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw Error(String(response.status));
  return response;
}
export async function connect(key, controller) {
  const { models = [] } = await (await call("", key, controller)).json();
  const model = models
    .filter(
      (m) =>
        /^models\/gemini-[0-9.]+-flash(-lite)?$/.test(m.name) &&
        m.supportedGenerationMethods?.includes("generateContent"),
    )
    .map((m) => m.name.slice(7))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  if (!model) throw Error("model");
  const active = { key, model };
  await generate(
    active,
    controller,
    { contents: [{ role: "user", parts: [{ text: "Reply only with OK." }] }] },
    () => {},
  );
  return active;
}
export async function generate(active, controller, body, render) {
  const response = await call(
    "/" + active.model + ":streamGenerateContent?alt=sse",
    active.key,
    controller,
    body,
  );
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "",
    answer = "",
    finished = false;
  function line(s) {
    if (!s.startsWith("data:")) return;
    const raw = s.slice(5).trim();
    if (!raw || raw === "[DONE]") return;
    const data = JSON.parse(raw);
    if (data.error) throw Error(String(data.error.code));
    const c = data.candidates?.[0];
    if (
      data.promptFeedback?.blockReason ||
      ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT"].includes(
        c?.finishReason,
      )
    )
      throw Error("blocked");
    for (const p of c?.content?.parts || [])
      if (p.text && !p.thought) {
        answer += p.text;
        render(answer);
      }
    if (c?.finishReason === "MAX_TOKENS") throw Error("limit");
    if (c?.finishReason === "STOP") finished = true;
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + value).split("\n");
      pending = lines.pop();
      lines.forEach(line);
    }
    line(pending);
    if (!answer.trim()) throw Error("empty");
    if (!finished) throw Error("incomplete");
    return answer;
  } finally {
    reader.cancel().catch(() => {});
  }
}
