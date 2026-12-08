import { withAgent } from "./_lib/http.js";
import { getClient } from "./_lib/data.js";

export default withAgent(async (req, res) => {
  const { description, project, duration } = req.body || {};
  if (!description) throw new Error("'description' is required.");
  const parts = [];
  if (duration) parts.push(`⏱ ${duration}`);
  parts.push(description);
  if (project) parts.push(`(${project})`);
  const noteText = parts.join(" — ").replace(" — (", " (");

  const sb = await getClient();
  const { data: userData } = await sb.auth.getUser();
  const { data, error } = await sb.from("notes").insert({ user_id: userData.user.id, text: noteText }).select().single();
  if (error) throw new Error(`Couldn't save progress note: ${error.message}`);
  res.status(200).json({ logged: data.text, at: data.created_at });
});
