import { rpc } from './api.js';
import { dialog } from './dialogs.js';
import { blankLibrary, checklistDone, currentRun, markStep, mergeLibrary, parseGuideSteps, startChecklist, visibleGuides } from './guides.js';
import { guideEditor, guideLibrary, checklistSheet, skipSheet } from './guide-view.js';

export function guideController({ workspace, care, people, store, notice, schedule, locked }) {
  let error = '';
  function library() {
    const lib = visibleGuides(care());
    if (locked()) lib.editors = lib.editors.filter(Boolean);
    return lib;
  }

  async function change(edit) {
    await store((data) => {
      data.library ??= blankLibrary();
      edit(data.library);
      return data;
    });
  }

  function refreshSheet() {
    const sheet = dialog.querySelector('[data-guides]');
    if (!dialog.open || !sheet) return;
    const lib = library();
    if (sheet.dataset.guideRun) {
      const { guideRun, instance } = sheet.dataset;
      if (!currentRun(lib, guideRun, instance)) return dialog.close();
      const offset = dialog.scrollTop;
      checklistSheet(lib, guideRun, instance);
      dialog.scrollTop = offset;
    } else if (sheet.matches('.guide-library')) {
      guideLibrary(lib, people(), error);
    } else if (sheet.id === 'guide-edit-form' && !lib.editors.includes(sheet.elements.profile.value)) {
      dialog.close();
    } else if (sheet.id === 'guide-skip-form' && !currentRun(lib, sheet.dataset.id, sheet.dataset.instance)) {
      dialog.close();
    }
  }

  async function sync(operation = null) {
    if (!navigator.onLine) {
      if (operation) throw new Error('Connect to save guide settings.');
      return;
    }
    const key = workspace();
    const active = () => workspace() === key;
    const run = async () => {
      for (let i = 0; active() && i < 12; i++) {
        const lib = library();
        const sent = operation ? [operation] : lib.pending.slice(0,20);
        let page;
        try {
          page = await rpc('bloom_guide_sync', {
            p_operations: sent, p_cursor: lib.cursor, p_profiles: lib.profiles,
          }, key.slice('family:'.length));
          error = '';
        } catch (failure) {
          if (!active()) return;
          if (operation) throw failure;
          if (!sent.length || !['42501','40001','22023'].includes(failure.code)) throw failure;
          // Replay one change at a time to isolate a stale or revoked offline checklist.
          if (sent.length > 1) {
            await sendOne(lib, sent[0], key);
            continue;
          }
          await recover(sent[0], key);
          continue;
        }
        if (!active()) return;
        await change((data) => mergeLibrary(data,page));
        refreshSheet();
        if (operation || (!page.more && !library().pending.length)) break;
      }
    };
    return navigator.locks ? navigator.locks.request('guides:' + key, run) : run();
  }

  async function sendOne(lib, op, key) {
    let reply;
    try {
      reply = await rpc('bloom_guide_sync', { p_operations:[op], p_cursor:lib.cursor, p_profiles:lib.profiles }, key.slice('family:'.length));
    } catch (failure) {
      if (!['42501','40001','22023'].includes(failure.code)) throw failure;
      return recover(op,key);
    }
    if (workspace() === key) await change((data) => mergeLibrary(data,reply));
  }

  async function recover(op,key) {
    const page = await rpc('bloom_guide_sync', { p_operations:[], p_cursor:0, p_profiles:[] }, key.slice('family:'.length));
    if (workspace() !== key) return;
    await change((data) => {
      data.pending = data.pending.filter((other) => other.mutation !== op.mutation);
      data.dropped = (data.dropped ?? 0) + 1;
      mergeLibrary(data, page);
    });
    notice('This checklist changed or access ended. Review synced progress.');
    refreshSheet();
  }

  function sheet() {
    const lib = library();
    guideLibrary(lib, people(), error || (lib.dropped ? 'Some offline changes could not be applied. Review the synced checklists.' : ''));
  }

  async function open({ id, instance = 'run:' + crypto.randomUUID() }) {
    if (!currentRun(library(),id,instance)) {
      await change((data) => startChecklist(data,id,instance));
      schedule();
    }
    checklistSheet(library(),id,instance);
  }

  async function mark(id, instance, step, status, reason) {
    const current = dialog.querySelector('[data-guide-run]');
    const previous = dialog.querySelector('[data-guides]');
    const offset = dialog.scrollTop;
    const key = workspace();
    await change((data) => markStep(data,id,instance,step,status,reason));
    if (workspace() !== key) return;
    if (!dialog.open || !dialog.contains(previous)) return schedule();
    checklistSheet(library(),id,instance);
    if (current) {
      dialog.scrollTop = offset;
      dialog.querySelector('[data-act="guide-step"][data-step="' + step + '"]')?.focus({preventScroll:true});
    }
    schedule();
  }

  async function requireSteps(item, instance) {
    const link = library().links.find((entry) => entry.item === item && entry.required);
    if (!link) return true;
    const run = currentRun(library(),link.id,instance);
    if (!checklistDone(run)) {
      await open({ id:link.id, instance });
      notice('Finish or explain each skipped step, then mark the item done.');
      return false;
    }
    if (library().pending.some((op) => op.id === link.id && op.instance === instance)) {
      if (!navigator.onLine) throw new Error('Checklist saved offline. Connect to confirm required steps before completing the item.');
      await sync();
      if (!checklistDone(currentRun(library(),link.id,instance)) ||
        library().pending.some((op) => op.id === link.id && op.instance === instance)) throw new Error('Review the synced checklist first.');
    }
    return true;
  }

  function binding(id, chosen, required) {
    const unlink = chosen.startsWith('unlink:');
    const doc = library().guides.find((guide) => guide.id === chosen);
    if (!unlink && !doc) throw new Error('This guide is unavailable.');
    return { action:'link', item:id, id:doc?.id ?? null, profile:unlink ? chosen.slice(7) : doc.profile,
      required: Boolean(doc && !doc.profile && required) };
  }

  const actions = {
    'guide-library': async () => {
      sheet();
      if (navigator.onLine) {
        try { await sync(); }
        catch { error = 'Unable to refresh guides. Your saved checklists are available.'; refreshSheet(); }
      }
    },
    'guide-create': ({ id, starter }) => guideEditor(library(),people(),id,false,starter),
    'guide-duplicate': ({ id }) => guideEditor(library(),people(),id,true),
    'guide-open': open,
    'guide-star': async ({ id }) => {
      await change((data) => {
        data.favorites = data.favorites.includes(id) ? data.favorites.filter((value) => value !== id) : [...data.favorites,id];
      });
      sheet();
    },
    'guide-sync': async () => {
      if (!navigator.onLine) throw new Error('Connect to sync guides.');
      await sync();
      notice('Guides synced');
    },
    'guide-step': async ({ step }) => {
      const { guideRun:id, instance } = dialog.querySelector('[data-guide-run]').dataset;
      const run = currentRun(library(),id,instance);
      const checked = ['done','skip'].includes(run?.marks[step]?.status);
      await mark(id,instance,Number(step),checked ? 'open' : 'done');
    },
    'guide-skip': ({ id,step }) => {
      const instance = dialog.querySelector('[data-guide-run]').dataset.instance;
      skipSheet(currentRun(library(),id,instance),Number(step));
    },
  };

  async function submit(form,values) {
    if (form.id === 'guide-skip-form') {
      await mark(form.dataset.id,form.dataset.instance,Number(form.dataset.step),'skip',values.reason);
    } else {
      const scope = values.profile;
      if (!library().editors.includes(scope)) throw new Error('Guide editing access required.');
      await sync({ action:'save',id:form.dataset.id || crypto.randomUUID(),profile:scope,title:values.title.trim(),
        steps:parseGuideSteps(values.steps),category:scope ? values.category : '', base:Number(form.dataset.base) });
      if (dialog.contains(form)) sheet();
    }
  }

  return { actions, submit, sync, open, binding, library, refreshSheet, requireSteps };
}
