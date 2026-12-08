import { withAgent } from "./_lib/http.js";
import { getClient, fetchProjects, findProject, findTaskIndex } from "./_lib/data.js";

export default withAgent(async (req, res) => {
  const { project, task, done = true } = req.body || {};
  if (!project || !task) throw new Error("Both 'project' and 'task' are required.");
  const sb = await getClient();
  const projects = await fetchProjects(sb);
  const p = findProject(projects, project);
  const tasks = [...(p.tasks || [])];
  const idx = findTaskIndex(tasks, task);
  tasks[idx] = { ...tasks[idx], done, doneAt: done ? Date.now() : null };
  const { error } = await sb.from("projects").update({ tasks }).eq("id", p.id);
  if (error) throw new Error(`Couldn't save changes: ${error.message}`);
  res.status(200).json({ task: tasks[idx].title, done, project: p.name });
});
