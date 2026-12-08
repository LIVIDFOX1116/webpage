import { withAgent } from "./_lib/http.js";
import { getClient, fetchProjects, findProject, uid } from "./_lib/data.js";

export default withAgent(async (req, res) => {
  const { project, title, due, priority = "med" } = req.body || {};
  if (!project || !title) throw new Error("Both 'project' and 'title' are required.");
  const sb = await getClient();
  const projects = await fetchProjects(sb);
  const p = findProject(projects, project);
  const newTask = { id: uid(), title, done: false, due: due || null, priority, doneAt: null };
  const tasks = [...(p.tasks || []), newTask];
  const { error } = await sb.from("projects").update({ tasks }).eq("id", p.id);
  if (error) throw new Error(`Couldn't save task: ${error.message}`);
  res.status(200).json({ created: newTask, project: p.name });
});
