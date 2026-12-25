import { careNote } from './journal-model.js';

export const emptyCareSync = () => ({
  profiles: [], canManage: false, cursor: 0, rows: {}, outbox: {}, conflicts: {}, dropped: 0,
});

export function queueCareNote(state, input, id, deleted = false, newId) {
  const old = id ? state.rows[id] : null;
  if (id && !old?.own) throw new Error('Only the person who logged this note can edit it.');
  const profile = old?.profile ?? input.person;
  if (!state.profiles.includes(profile)) throw new Error('You do not have sharing access for this profile.');
  if (old && !deleted && input.person !== profile) throw new Error('This note belongs to a different profile.');
  if (state.conflicts[id]) throw new Error('Resolve the synced change before editing this note.');
  if (!id && newId && state.rows[newId]) throw new Error('This entry is already saved.');
  id ||= newId ?? crypto.randomUUID();
  const revision = state.outbox[id]?.base ?? old?.revision ?? 0;
  let value = {};
  if (!deleted) {
    const { id: _id, personName: _name, ...fields } = careNote({
      ...input, id, person: profile, createdAt: old?.value.createdAt ?? Date.now(),
    });
    value = fields;
  }
  state.rows[id] = { id, profile, value, deleted, revision, own: true };
  state.outbox[id] = { id, profile, value, deleted, base: revision, mutation: crypto.randomUUID() };
  return state;
}

export function applyCareSync(state, sent, page) {
  state.profiles = page.profiles;
  state.canManage = page.canManage;
  state.cursor = page.cursor;
  for (const [id, local] of Object.entries(state.rows)) {
    if (!page.profiles.includes(local.profile)) {
      if (state.outbox[id] || state.conflicts[id]) state.dropped++;
      delete state.rows[id];
      delete state.outbox[id];
      delete state.conflicts[id];
    } else if (page.reset && !state.outbox[id] && !state.conflicts[id]) {
      delete state.rows[id];
    }
  }
  function remember(row) {
    if ((state.rows[row.id]?.revision ?? 0) <= row.revision) {
      if (row.deleted) delete state.rows[row.id];
      else state.rows[row.id] = row;
    }
  }
  for (const result of page.results) {
    const { id, row, status } = result;
    const pending = state.outbox[id];
    if (!pending) continue;
    if (status === 'unavailable') {
      delete state.rows[id];
      delete state.outbox[id];
      state.dropped++;
    } else if (status === 'accepted') {
      if (pending.mutation === sent.find((op) => op.id === id)?.mutation) {
        delete state.outbox[id];
        remember(row);
      } else {
        pending.base = row.revision;
      }
    } else if (status === 'conflict') {
      delete state.outbox[id];
      if (pending.deleted && (!row || row.deleted)) delete state.rows[id];
      else state.conflicts[id] = row ?? { revision: 0, deleted: true };
    }
  }
  for (const row of page.changes) {
    if (state.conflicts[row.id]) state.conflicts[row.id] = row;
    else if (!state.outbox[row.id]) remember(row);
  }
  return state;
}

export function resolveCareSync(state, id, keepLocal) {
  const remote = state.conflicts[id];
  const local = state.rows[id];
  if (!remote || !local) return state;
  delete state.conflicts[id];
  if (keepLocal) {
    local.revision = remote.revision;
    return queueCareNote(state, local.value, id, local.deleted);
  }
  if (remote.deleted) delete state.rows[id];
  else state.rows[id] = remote;
  return state;
}
