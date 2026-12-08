import { withAgent } from "./_lib/http.js";
import { getClient, fetchProjects, findProject, findTaskIndex } from "./_lib/data.js";

export default withAgent(async (req, res) => {
  const { project, task, title, due, priority } = req.body || {};
  if (!project || !task) throw new Error("Both 'project' and 'task' are required.");
  const sb = await getClient();
  const projects = await fetchProjects(sb);
  const p = findProject(projects, project);
  const tasks = [...(p.tasks || [])];
  const idx = findTaskIndex(tasks, task);
  const updated = { ...tasks[idx] };
  if (title !== undefined) updated.title = title;
  if (due !== undefined) updated.due = due;
  if (priority !== undefined) updated.priority = priority;
  tasks[idx] = updated;
  const { error } = await sb.from("projects").update({ tasks }).eq("id", p.id);
  if (error) throw new Error(`Couldn't save changes: ${error.message}`);
  res.status(200).json({ updated, project: p.name });
});
