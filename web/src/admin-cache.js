export const emptyAdminCache = () => ({ rows: {}, outbox: {}, conflicts: {}, privateAdmin: false });

export function splitAdminWorkspace(state) {
  const stored = { ...state, rows: { ...state.rows }, outbox: { ...state.outbox }, conflicts: { ...state.conflicts },
    privateAdmin: false, adminCodeConfigured: true };
  const elevated = { ...emptyAdminCache(), privateAdmin: Boolean(state.privateAdmin) };
  for (const [id, row] of Object.entries(state.rows)) {
    if (!row.private || row.ownPrivate) continue;
    for (const name of ['rows', 'outbox', 'conflicts']) {
      if (Object.hasOwn(stored[name], id)) {
        elevated[name][id] = stored[name][id];
        delete stored[name][id];
      }
    }
  }
  return { stored, elevated };
}

export function mergeAdminWorkspace(stored, elevated) {
  const safe = splitAdminWorkspace(stored).stored;
  return { ...safe, rows: { ...safe.rows, ...elevated.rows }, outbox: { ...safe.outbox, ...elevated.outbox },
    conflicts: { ...safe.conflicts, ...elevated.conflicts }, privateAdmin: elevated.privateAdmin };
}
