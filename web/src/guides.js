export const blankLibrary = () => ({
  guides: [], profiles: [], editors: [], links: [], runs: {}, pending: [], cursor: 0, favorites: [],
});

export function parseGuideSteps(input) {
  const steps = input.split(/\r?\n/).map((line) => line.trim().replace(/^(?:[-•*]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  if (!steps.length || steps.length > 30 || steps.some((s) => s.length > 240)) {
    throw new Error('Enter 1 to 30 steps, up to 240 characters per step.');
  }
  return steps;
}

export const checklistDone = (run) => Boolean(run?.steps.length &&
  run.steps.every((_, i) => ['done','skip'].includes(run.marks[i]?.status)));

const runKey = (id, instance) => id + ':' + instance;

export function currentRun(library, id, instance) {
  const row = library.runs[runKey(id, instance)];
  if (!row) return null;
  const marks = { ...row.marks };
  for (const op of library.pending) {
    if (op.id === id && op.instance === instance && op.action === 'mark') {
      marks[op.step] = { ...op, by: 'You', at: op.at, waiting: true };
    }
  }
  return { ...row, marks };
}

export function startChecklist(library, id, instance) {
  const doc = library.guides.find((guide) => guide.id === id);
  if (!doc) throw new Error('This guide is unavailable.');
  const key = runKey(id, instance);
  if (library.runs[key]) return library;
  const { title, steps, profile, version } = doc;
  library.runs[key] = { id, title, steps, profile, version, instance, marks: {}, started: new Date().toISOString() };
  library.pending.push({ action: 'start', id, profile, version, instance, mutation: crypto.randomUUID() });
  return library;
}

export function markStep(library, id, instance, step, status, reason = '') {
  const run = currentRun(library, id, instance);
  if (!run || !Number.isInteger(step) || !run.steps[step] || !['done','skip','open'].includes(status)) {
    throw new Error('This checklist step is unavailable.');
  }
  if (status === 'skip' && (!reason.trim() || reason.trim().length > 240)) throw new Error('Enter a short reason for skipping.');
  library.pending.push({ id, instance, action: 'mark', profile: run.profile, version: run.version, step, status,
    reason: status === 'skip' ? reason.trim() : '', at: new Date().toISOString(),
    previous: run.marks[step]?.mutation, mutation: crypto.randomUUID() });
  return library;
}

export function mergeLibrary(library, page) {
  const sent = new Set(page.results.map((result) => result.mutation));
  const permitted = (row) => !row.profile || page.profiles.includes(row.profile);
  const pending = library.pending.filter((op) => !sent.has(op.mutation) && permitted(op));
  const lost = library.pending.length - pending.length - library.pending.filter((op) => sent.has(op.mutation)).length;
  if (lost) library.dropped = (library.dropped ?? 0) + lost;
  const runs = {};
  for (const [key, row] of Object.entries(library.runs)) {
    const queued = pending.some((op) => runKey(op.id, op.instance) === key);
    if (permitted(row) && (queued || (!page.reset && row.revision))) runs[key] = row;
  }
  for (const row of page.runs) runs[runKey(row.id, row.instance)] = row;
  const favorites = library.favorites.filter((id) => page.guides.some((g) => g.id === id));
  Object.assign(library, { profiles: page.profiles, editors: page.editors, guides: page.guides, links: page.links,
    runs, cursor: page.cursor, pending, favorites });
  return library;
}

export function visibleGuides(care) {
  const library = care.library ?? blankLibrary();
  const allowed = (guide) => !guide.profile || care.profiles.includes(guide.profile);
  return { ...library, guides: library.guides.filter(allowed), links: library.links.filter(allowed),
    editors: library.editors.filter((id) => !id || care.profiles.includes(id)),
    runs: Object.fromEntries(Object.entries(library.runs).filter(([, run]) => allowed(run))) };
}
