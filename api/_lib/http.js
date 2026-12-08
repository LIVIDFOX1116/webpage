/* Shared request wrapper: CORS, bearer-token auth, and error handling
   for every agent API endpoint. */

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function isAuthorized(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return !!token && !!process.env.AGENT_API_KEY && token === process.env.AGENT_API_KEY;
}

/** Wrap a handler with CORS + bearer auth + a catch-all error response.
 *  Business-logic errors (bad/ambiguous project or task names) and
 *  unexpected failures both come back as a JSON { error } with 400,
 *  since for this single-caller personal API the distinction isn't
 *  worth the extra complexity. */
export function withAgent(fn) {
  return async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).end();
    if (!isAuthorized(req)) {
      return res.status(401).json({ error: "Unauthorized. Provide 'Authorization: Bearer <AGENT_API_KEY>'." });
    }
    try {
      await fn(req, res);
    } catch (e) {
      console.error(e);
      res.status(400).json({ error: e.message || "Request failed." });
    }
  };
}
