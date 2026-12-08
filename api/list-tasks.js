import { withAgent } from "./_lib/http.js";
import { getClient, fetchProjects, findProject } from "./_lib/data.js";

export default withAgent(async (req, res) => {
  const { project, status = "all" } = req.query;
  const sb = await getClient();
  const projects = await fetchProjects(sb);
  const targets = project ? [findProject(projects, project)] : projects;
  const today = new Date().toISOString().slice(0, 10);
  const rows = [];
  for (const p of targets) {
    for (const task of (p.tasks || [])) {
      if (status === "active" && task.done) continue;
      if (status === "done" && !task.done) continue;
      if (status === "overdue" && (task.done || !task.due || task.due >= today)) continue;
      rows.push({
        project: p.name, project_id: p.id, task_id: task.id,
        title: task.title, done: task.done, due: task.due, priority: task.priority,
      });
    }
  }
  res.status(200).json(rows);
});
