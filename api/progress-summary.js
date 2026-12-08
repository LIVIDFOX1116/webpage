import { withAgent } from "./_lib/http.js";
import { getClient, fetchProjects, computeStatus, completion } from "./_lib/data.js";

export default withAgent(async (req, res) => {
  const days = Number(req.query.days) || 7;
  const sb = await getClient();
  const projects = await fetchProjects(sb);
  const today = new Date().toISOString().slice(0, 10);
  const cutoff = Date.now() - days * 86400000;

  let totalTasks = 0, doneTasks = 0, overdue = 0;
  const perProject = [];
  const recentlyCompleted = [];

  for (const p of projects) {
    const tasks = p.tasks || [];
    const c = completion(tasks);
    totalTasks += c.total; doneTasks += c.done;
    overdue += tasks.filter(x => !x.done && x.due && x.due < today).length;
    perProject.push({ name: p.name, status: computeStatus(tasks), pct_complete: c.pct, total_tasks: c.total, done_tasks: c.done, deadline: p.deadline });
    tasks.forEach(x => {
      if (x.done && x.doneAt && x.doneAt >= cutoff) {
        recentlyCompleted.push({ project: p.name, title: x.title, completed_at: new Date(x.doneAt).toISOString() });
      }
    });
  }
  recentlyCompleted.sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at));

  res.status(200).json({
    projects: projects.length,
    total_tasks: totalTasks,
    done_tasks: doneTasks,
    remaining_tasks: totalTasks - doneTasks,
    overdue_tasks: overdue,
    overall_pct_complete: totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0,
    per_project: perProject,
    recently_completed: recentlyCompleted,
    recently_completed_window_days: days,
  });
});
