export function applyFamilyRelationships(state, household) {
  const version = household.relationshipsVersion ?? 0;
  if (version >= (state.relationshipsVersion ?? 0)) {
    state.relationships = household.relationships ?? [];
    state.relationshipsVersion = version;
  }
  return state;
}

export function editRecord(state, id, kind, value, deleted, shared, mutation = crypto.randomUUID(), privateItem = false) {
  const previous = state.rows[id];
  const privateRecord = privateItem || previous?.private || (kind === 'completion' && state.rows[value.item]?.private);
  const ownPrivate = privateItem || previous?.ownPrivate || (kind === 'completion' && state.rows[value.item]?.ownPrivate);
  const visibility = privateRecord ? { private: true, ownPrivate: Boolean(ownPrivate) } : {};
  const row = { id, kind, value, deleted, rev: previous?.rev ?? 0, stamp: mutation, ...visibility };
  state.rows[id] = row;
  if (shared) {
    const conflict = state.conflicts[id];
    const base = conflict ? conflict.rev : state.outbox[id]?.base ?? row.rev;
    delete state.conflicts[id];
    state.outbox[id] = { id, kind, value, deleted, base, mutation, ...(privateRecord ? { private: true } : {}) };
  }
  return state;
}

export function applySync(state, sent, response) {
  const { changes, results, cursor, reset, household, privateAdmin } = response;
  const pending = state.outbox;
  if (state.privateAdmin && !privateAdmin) {
    for (const [id, row] of Object.entries(state.rows)) {
      if (row.private && !row.ownPrivate) {
        delete pending[id];
        delete state.conflicts[id];
        delete state.rows[id];
      }
    }
  }
  state.privateAdmin = privateAdmin;
  state.name = household.name;
  state.zone = household.zone;
  state.people = household.people;
  state.places = household.places ?? [];
  applyFamilyRelationships(state, household);
  if (reset) {
    state.rows = Object.fromEntries(
      Object.entries(state.rows).filter(([id]) => Object.hasOwn(pending, id)),
    );
  }

  for (const result of results) {
    const operation = pending[result.id];
    if (!operation) continue;
    const local = state.rows[result.id];
    if (result.status === 'unavailable') {
      delete pending[result.id];
      delete state.conflicts[result.id];
      delete state.rows[result.id];
    } else if (result.status === 'conflict') {
      if (operation.mutation === sent[result.id]) state.conflicts[result.id] = result.row ?? { rev: 0, deleted: true };
    } else if (operation.mutation === sent[result.id]) {
      delete pending[result.id];
      delete state.conflicts[result.id];
      state.rows[result.id] = { ...result.row, stamp: operation.mutation };
    } else {
      operation.base = result.row.rev;
      local.rev = result.row.rev;
    }
  }
  for (const row of changes) {
    const operation = pending[row.id];
    if (operation) {
      if (row.rev > operation.base) state.conflicts[row.id] = row;
    } else if (!state.rows[row.id] || row.rev > state.rows[row.id].rev) {
      state.rows[row.id] = row;
    }
  }
  state.cursor = Math.max(reset ? 0 : state.cursor, cursor);
  return state;
}

export function resolveConflict(state, id, keep) {
  const remote = state.conflicts[id];
  if (!remote) return state;
  if (keep) {
    state.outbox[id].base = remote.rev;
    state.outbox[id].mutation = crypto.randomUUID();
  } else {
    delete state.outbox[id];
    if (remote.id) state.rows[id] = remote;
    else delete state.rows[id];
  }
  delete state.conflicts[id];
  return state;
}
