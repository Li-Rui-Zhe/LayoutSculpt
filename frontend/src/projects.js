export function mergeJobs(previous, items) {
  if (!items.length) return previous;
  const map = new Map(previous.map((item) => [item.id, item]));
  let changed = false;
  for (const record of items) {
    const item = record.options ? record : { ...record, options: {} };
    const old = map.get(item.id);
    // 用与后端游标一致的 UTC 时间串比较，Date.parse 会截掉微秒。
    if (
      !old ||
      (item.updated_at >= old.updated_at &&
        JSON.stringify(old) !== JSON.stringify(item))
    ) {
      map.set(item.id, item);
      changed = true;
    }
  }
  return changed ? [...map.values()] : previous;
}

export function usesWhiteModel(job) {
  const creation = job?.options?.creation_mode;
  const mode = job?.result?.furniture?.mode || job?.options?.furniture_mode;
  // 自主 3D 在家具库不可用时也会用基础几何，旧版白模则可能只记录了 basic。
  if (mode === "basic") return creation !== "model";
  return !mode && creation === "roam";
}

export function projectParent(job) {
  return (
    job.edited_of ||
    job.refine_of ||
    job.restructure_of ||
    job.reidentify_of ||
    job.recovered_structure_of ||
    job.rebuild_of
  );
}

export function projectGroups(jobs) {
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const rootOf = (job) => {
    const visited = new Set();
    while (job && !visited.has(job.id)) {
      visited.add(job.id);
      const parent = byId.get(projectParent(job));
      if (!parent) return job;
      job = parent;
    }
    return job;
  };
  const grouped = new Map();
  for (const job of jobs) {
    const root = rootOf(job);
    if (!grouped.has(root.id))
      grouped.set(root.id, { id: root.id, name: root.name, versions: [] });
    grouped.get(root.id).versions.push(job);
  }
  return [...grouped.values()]
    .map((group) => ({
      ...group,
      versions: group.versions
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((job, index) => ({
          ...job,
          version: index + 1,
          projectId: group.id,
        })),
    }))
    .sort((a, b) =>
      b.versions.at(-1).created_at.localeCompare(a.versions.at(-1).created_at),
    );
}
