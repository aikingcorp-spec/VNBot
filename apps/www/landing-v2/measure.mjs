// Visit counting for vnbot.run: one row per page view or button click, with no name, address or visitor id.
// Embedded in the site Worker by build.mjs. Without the VISITS dataset binding it answers and counts nothing.
export async function measure(request, env) {
  const done = new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const site = new URL(request.url).origin;
  if (!env?.VISITS || request.headers.get("origin") !== site) return done;
  try {
    const text = await request.text();
    if (text.length > 1000) return done;
    const body = JSON.parse(text);
    if (!["view", "start", "signin", "download"].includes(body.event)) return done;
    const label = (value) =>
      String(value ?? "").replace(/[^\p{L}\p{N} ._~/-]/gu, "").slice(0, 100);
    env.VISITS.writeDataPoint({
      indexes: [body.event],
      blobs: [
        body.event,
        label(body.path),
        label(body.place),
        label(body.source) || "direct",
        label(body.campaign),
        body.device === "phone" ? "phone" : "computer",
        label(request.cf?.country),
        body.first === true ? "first" : "",
      ],
      doubles: [1],
    });
  } catch {
    // Counting never gets in the way of a visit.
  }
  return done;
}
