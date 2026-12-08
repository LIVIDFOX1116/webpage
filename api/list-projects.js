import { withAgent } from "./_lib/http.js";
import { getClient, fetchProjects, computeStatus, completion } from "./_lib/data.js";

export default withAgent(async (req, res) => {
  const sb = await getClient();
  const projects = await fetchProjects(sb);
  const result = projects.map(p => {
    const tasks = p.tasks || [];
    const c = completion(tasks);
    return {
      id: p.id, name: p.name, description: p.description,
      status: computeStatus(tasks), deadline: p.deadline, pinned: p.pinned,
      total_tasks: c.total, done_tasks: c.done, pct_complete: c.pct,
    };
  });
  res.status(200).json(result);
});
