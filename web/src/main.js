import './style.css';
import './shopping.css';
import './money.css';
import './meal.css';
import { alarmFeedUrl } from './alarm-setup.js';
import { browserPush, disableBrowserPush, enableBrowserPush } from './phone-push.js';
import { decryptAttachment, encryptAttachment } from './attachments.js';
import { startInstallPrompt } from './install-prompt.js';
import { MAX_REFS, mediaKind, normalizeLink, pendingFormRefs, readFormRefs, referenceSheetBody, writeFormRefs } from './references.js';
import { authorizeGoogleDrive, clearGoogleDrive, driveConfigured, driveFiles, driveReceipts, ensureDriveRoot, openDriveFile, readDriveReceipt,
  requestFamilyDriveCode, unlinkDriveReceipt, uploadDriveFile, uploadDriveReceipt, warmGoogleDrive } from './drive.js';
import { canConnect, clearAdminGrant, familyDriveRequest, rpc, setAdminGrant, supabase } from './api.js';
import { emptyAdminCache, mergeAdminWorkspace, splitAdminWorkspace } from './admin-cache.js';
import { archiveFileIndex, archiveFilePage, archiveFileSheet, clearArchiveFile, exportArchive, openArchive, openArchivePage, readArchiveFile } from './archive.js';
import { decryptBackup, encryptBackup, encryptPrivateFile, readPrivateFile } from './backup.js';
import { applyCareSync, emptyCareSync, queueCareNote, resolveCareSync } from './care-sync-model.js';
import { careCacheKey, clearCareSync, readCareSync, updateCareSync } from './care-sync-store.js';
import { read, update } from './db.js';
import { currentProofLocation, enqueueProof, evidenceListSheet, evidenceSheet, preparePhoto, proofEntry, proofQueue, removeProof, showProofFile } from './evidence.js';
import { alarmDeviceSheet, backupSheet, calendarSheet, deviceProfilesSheet, confirmSheet, conflictsSheet, dialog, itemSheet, openSheet, settingsSheet,
  showError, signinView, updateAlarmDeviceFields, updateCalendarFeeds, updateItemFields } from './dialogs.js';
import { authEntry, checkNewPassword, invitationLink, newInviteToken, readInvite } from './family.js';
import { familyTreeSheet } from './family-tree.js';
import { adminCodeSheet, familyAdminSheet, newPasswordSheet, profilePlaceSheet, requestPasswordSheet } from './family-dialogs.js';
import { financeMonthSheet, financeSheet, monthBalanceSheet, paymentSheet, positionSheet, positionValue, transferSheet } from './finance.js';
import { bankAccounts, isFinanceMonth, monthBalanceValue, transferValue } from './finance-model.js';
import { healthDetailsFromForm, healthMeasurementsFromForm, healthProfilesSheet, healthSheet } from './health.js';
import { localize, setLanguage, t } from './i18n.js';
import { ANYONE, CALENDAR_LIMIT, calendarSlots, emptyHousehold, itemCompleted, reminderProgressProfiles,
  seedHousehold, validateItem } from './model.js';
import { updateCarePins, careSharingSheet, editCareNote, editJournalDay, exportJournal, importJournal, journalView, previewJournalRestore, saveCareNote, saveJournalDay, showJournalFile } from './journal.js';
import { guideController } from './guide-controller.js';
import { refreshFeedFields } from './feeding-view.js';
import { emptyJournal, journalAction } from './journal-model.js';
import { applyWeekSheet, mealFormEntry, mealIngredientsSheet, mealPrepSection, mealSheet, mealView, mealWeekIngredientsSheet, saveWeekSheet, updateMealSchedule, updateSuggestedMealTimes } from './meal.js';
import { availableWeekPlans, captureMealWeek, mealGroceryEntries, mealLogEntry, mealOn, mealWeekIngredients, mealWeekPlans, mealWeekStart } from './meal-model.js';
import { groceryPurchaseId, moneyKinds, moneyRows, nextBill, parseAmount, paymentGroup, paymentGroups, paymentId, repaymentDestination, validateMoney } from './money.js';
import { moneyReport, validateReport } from './money-report.js';
import { filterMoneyLists, labelLists, moneySheet, moneyView, openMoneyReport, paybackSheet } from './money-view.js';
import { monthlyReviewSheet, openSavedFamilyReview } from './monthly-review-view.js';
import { downloadFile, privateFileSheet } from './private-files.js';
import { decryptReceipt, encryptReceipt, linkedReceiptSheet, prepareDriveReceipt, receiptDownloadSheet, receiptPreviewSheet,
  receiptSheet, renderReceiptPreview } from './receipts.js';
import { dateInZone, dateOffset, occurrenceKey, validDate } from './schedule.js';
import { isShoppingTemplate, parseCostPaise } from './shopping.js';
import { addTemplateLine, removeTemplateLine, templateItemsFromForm, templateSheet } from './shopping-dialog.js';
import { availableRoutineTasks, buildRoutine, captureRoutine } from './routines.js';
import { applyRoutineSheet, createRoutineSheet, routinesSheet } from './routine-dialog.js';
import { applyFamilyRelationships, applySync, editRecord, resolveConflict } from './sync.js';
import { paymentOptions, render, safe, updateTimelineClock } from './view.js';

const app = document.querySelector('#app');
const notices = document.querySelector('#notices');
const tabs = ['today', 'plan', 'timeline', 'meals', 'exercise', 'lists', 'money', 'journal'];
const appearance = matchMedia('(prefers-color-scheme: dark)');
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('bloom-workspaces') : null;
const localKey = 'local-household';
let prefs;
let workspace = localKey;
let state;
let journal;
let journalCarePerson = 'all';
let journalRestore;
let sharedCare = emptyCareSync();
let careEpoch = 0;
let careRequest;
let careAgain = false;
let careTimer;
let careError = '';
let tab = tabs.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today';
let selection = 'all';
let preferredProfiles = [];
let selectedPlace = '';
let moneySection = 'spending';
let moneyMonth = '';
let moneyTag = '';
let moneyList = 'money_category';
let moneyListSearch = '';
let reportPeriod = 'monthly';
let reportDate = '';
let reportStart;
let reportEnd;
let reportFilters = {};
let mealWeek = '';
let mealDate = '';
let mealPerson = '';
let timelineDate = '';
let timelineTimer;
let calendarFeeds = [];
let planDate = '';
let positions = [];
let financeMonth = '';
let monthlyBalances = [];
let monthlyTransfers = [];
let receiptFile = null;
let receiptContext;
let reviewInbox = { owner: false, reviews: [] };
let adminAccess = {};
let adminTimer;
let adminEpoch = 0;
let adminPrivateCache = emptyAdminCache();
let proofLocation;
let proofFlushing = false;
let weeklyReviews = [];
let selectedReview;
let driveContext;
let driveListing;
let readyAttachment;
let driveUpload;
let driveDownload;
let reviewChecked = 0;
let reviewLoading = false;
let syncing = false;
let syncError = '';
let lastSync = 0;
let syncTimer;
let dismissNotice;
let undoEdit;
let restored;
let feedSecret;
let pushSetup;
let familyAdminData;
let familyInviteLink;
let receivedInvite = '';
let recoveryUserId;
let restoreFocus;
const isShared = () => workspace !== localKey;
const today = () => dateInZone(new Date(), state.zone);
const pending = () => Object.keys(state.outbox).length;
const journalKey = () => 'journal:' + workspace;
const protectedHealthSheet = '[data-health-loading], #health-details-form, [data-act="health-open"], [data-act="health-confirm-remove"]';
const protectedFinanceSheet = '[data-finance-loading], .finance-totals, [data-finance-month-panel], #finance-form, #finance-pay-form, #finance-month-form, #finance-transfer-form';
const guides = guideController({
  workspace: () => workspace, people: () => state.people, care: () => sharedCare,
  store: storeSharedCare, notice: toast, schedule: scheduleCareSync,
  locked: () => adminAccess.configured && !adminAccess.unlocked,
});
const protectedCareSheet = '[data-guides], [data-care-sharing], #journal-care-form[data-shared="true"], [data-act="shared-care-confirm-remove"]';

function status() {
  if (!isShared()) {
    if (!navigator.onLine) return 'Offline · On this device';
    return prefs.example ? 'Sample household' : 'On this device';
  }
  if (!navigator.onLine) return pending() ? 'Saved on this phone' : 'Offline';
  if (syncing) return 'Syncing';
  if (syncError) return 'Sync needs attention';
  return pending() ? 'Waiting to sync' : 'Shared workspace';
}

function activeProfileSelection() {
  if (selection !== 'preferred') return selection;
  const ids = preferredProfiles.filter((id) => state.people.some((person) => person.id === id));
  return ids.length ? ids : 'all';
}

function reportSettings() {
  const anchor = reportDate || today();
  return { period: reportPeriod, filters: reportFilters,
    date: reportPeriod === 'custom' ? reportStart ?? anchor.slice(0, 7) + '-01' : anchor,
    end: reportEnd ?? anchor };
}

function paint() {
  clearTimeout(timelineTimer);
  if (canConnect && !isShared()) {
    if (!app.querySelector('#signin-form')) {
      const settingUpPhone = new URLSearchParams(location.search).get('setup') === 'phone';
      app.innerHTML = signinView(receivedInvite, prefs?.language, settingUpPhone);
    }
    app.querySelector('[data-signin-offline]').hidden = navigator.onLine;
    localize(app);
    return;
  }
  if (!state || !prefs) return;
  const disclosures = new Map(Array.from(app.querySelectorAll('details[id]'), ({ id, open }) => [id, open]));
  const grocery = document.querySelector('#grocery-input');
  const draft = grocery?.value;
  const focused = grocery && document.activeElement === grocery;
  const labelSearch = document.getElementById('money-list-search');
  const searchSelection = labelSearch && document.activeElement === labelSearch ? [labelSearch.selectionStart, labelSearch.selectionEnd] : null;
  const profiles = activeProfileSelection();
  app.innerHTML = render({ ...state, guideLinks: isShared() ? guides.library().links : null }, { tab, selection: profiles, preferredCount: preferredProfiles.length, place: selectedPlace, status: status(),
    journal: tab === 'journal' ? journalView(journal ?? emptyJournal(), state.people, journalCarePerson,
      isShared() ? { ...sharedCare, library: guides.library(), canManage: navigator.onLine && (adminAccess.admin
        ? !adminAccess.configured || adminAccess.unlocked : sharedCare.canManage), error: careError } : null, today()) : '',
    meals: tab === 'meals' ? mealView(state, today(), mealWeek || undefined, mealDate, mealPerson, selectedPlace) : '',
    prep: tab === 'today' ? mealPrepSection(state, today(), profiles === 'all' ? '' : profiles, selectedPlace) : '',
    reviewReady: reviewInbox.reviews.some(({ seenAt }) => !seenAt), timelineDate: timelineDate || today(), planDate,
    money: tab === 'money' ? moneyView(state, today(), moneySection, moneyMonth || today().slice(0, 7), moneyTag,
      reportSettings(), moneyList, moneyListSearch) : '' });
  for (const [id, open] of disclosures) {
    const details = document.getElementById(id);
    if (details) details.open = open;
  }
  filterMoneyLists(document.getElementById('manage-money-lists'), moneyListSearch);
  if (searchSelection) {
    const search = document.getElementById('money-list-search');
    search?.focus({ preventScroll: true });
    search?.setSelectionRange(...searchSelection);
  }
  localize(app);
  if (tab === 'timeline') tickTimeline();
  const replacement = document.querySelector('#grocery-input');
  if (replacement && draft) replacement.value = draft;
  if (replacement && focused) replacement.focus({ preventScroll: true });
}

function tickTimeline() {
  if (document.hidden || tab !== 'timeline') return;
  const timeline = app.querySelector('[data-timeline-date]');
  if (!timeline) return;
  const now = new Date();
  if (!timelineDate && timeline.dataset.timelineDate !== dateInZone(now, state.zone)) {
    paint();
    return;
  }
  updateTimelineClock(timeline, state.zone, now);
  timelineTimer = setTimeout(tickTimeline, 60_000 - now.getTime() % 60_000);
}

function theme() {
  const mode = prefs?.theme ?? 'system';
  const dark = mode === 'dark' || (mode === 'system' && appearance.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('[name=theme-color]').content = dark ? '#181221' : '#fbf9ff';
}

function toast(message, undo = null) {
  undoEdit = undo;
  notices.innerHTML = `<div class="toast"><span>${safe(t(message))}</span>${undo ? '<button data-act="undo">Undo</button>' : ''}</div>`;
  clearTimeout(dismissNotice);
  dismissNotice = setTimeout(() => { notices.innerHTML = ''; undoEdit = null; }, undo ? 9000 : 4300);
}

async function settings(updatePrefs = {}) {
  prefs = await update('preferences', (value) => ({ ...value, ...updatePrefs }));
  channel?.postMessage({ key: 'preferences' });
  theme();
  setLanguage(prefs.language);
}

async function store(change, redraw = true) {
  const key = workspace;
  const result = await update(key, (current) => {
    const protectedMode = key === workspace && adminAccess.configured;
    if (!protectedMode) return change(current);
    const merged = adminAccess.unlocked ? mergeAdminWorkspace(current, adminPrivateCache) : splitAdminWorkspace(current).stored;
    const next = change(merged);
    const partition = splitAdminWorkspace(next);
    if (adminAccess.unlocked) adminPrivateCache = partition.elevated;
    return partition.stored;
  });
  channel?.postMessage({ key });
  if (key !== workspace) return;
  state = adminAccess.configured && adminAccess.unlocked ? mergeAdminWorkspace(result, adminPrivateCache) : result;
  if (redraw) paint();
}

async function loadJournal() {
  const key = journalKey();
  const current = await read(key);
  if (key === journalKey()) journal = current ?? emptyJournal();
}

async function storeJournal(change) {
  const key = journalKey();
  const changed = await update(key, (current) => change(current ?? emptyJournal()));
  channel?.postMessage({ key });
  if (key === journalKey()) {
    journal = changed;
    paint();
  }
}

function resetSharedCare() {
  careEpoch++;
  clearTimeout(careTimer);
  careRequest = null;
  careAgain = false;
  sharedCare = emptyCareSync();
  careError = '';
}

async function loadSharedCare() {
  const epoch = careEpoch;
  const cached = await readCareSync(workspace);
  if (careEpoch === epoch) sharedCare = cached;
}

async function storeSharedCare(change, key = workspace, epoch = careEpoch) {
  const active = () => workspace === key && careEpoch === epoch;
  if (!isShared() || !active()) return;
  const changed = await updateCareSync(key, change, active);
  if (changed && active()) {
    sharedCare = changed;
    channel?.postMessage({ key: careCacheKey(key) });
    if (['journal','today','plan','lists'].includes(tab)) paint();
  }
}

function scheduleCareSync(delay = 0, checkAccess = false) {
  clearTimeout(careTimer);
  if (isShared() && navigator.onLine && !document.hidden &&
    (tab === 'journal' || Object.keys(sharedCare.outbox).length || sharedCare.library?.pending.length ||
      dialog.querySelector('[data-guides]') || (checkAccess && (sharedCare.profiles.length || sharedCare.library?.guides.length)) ||
      (['today','plan','lists'].includes(tab) && (delay === 0 || sharedCare.library?.links.length)))) {
    careTimer = setTimeout(() => syncSharedCare(), delay);
  }
}

function syncSharedCare() {
  if (!isShared() || !navigator.onLine) return;
  if (careRequest) { careAgain = true; return careRequest; }
  const key = workspace;
  const epoch = careEpoch;
  const active = () => workspace === key && careEpoch === epoch;
  const run = async () => {
    try {
      for (let i = 0; active() && i < 8; i++) {
        const current = await readCareSync(key);
        if (!active()) return;
        const sent = Object.values(current.outbox).slice(0, 20);
        const page = await rpc('bloom_care_journal_sync', {
          p_cursor: current.cursor, p_profiles: current.profiles, p_operations: sent,
        }, key.slice('family:'.length));
        if (!active()) return;
        careError = '';
        await storeSharedCare((latest) =>
          latest.cursor === current.cursor && latest.profiles.join() === current.profiles.join()
            ? applyCareSync(latest, sent, page) : latest, key, epoch);
        if (active() && dialog.open && dialog.querySelector('#journal-care-form[data-shared="true"]') &&
          !sharedCare.profiles.includes(dialog.querySelector('#journal-care-form').elements.person.value)) dialog.close();
        if (!page.more && !Object.keys(sharedCare.outbox).length) break;
      }
      if (active()) {
        const editor = dialog.querySelector('#item-form [data-guide-link]');
        if (editor && sharedCare.library?.guides.some((doc) => doc.profile && !sharedCare.profiles.includes(doc.profile))) editor.remove();
        guides.refreshSheet();
        await guides.sync();
      }
    } catch (error) {
      if (!active()) return;
      if (error.code === '42501' || error.code === 'PGRST301') {
        await clearCareSync(key);
        if (!active()) return;
        sharedCare = emptyCareSync();
        channel?.postMessage({ key: careCacheKey(key) });
        if (dialog.open && dialog.querySelector(protectedCareSheet)) dialog.close();
        careError = 'This account cannot access shared care notes.';
      } else {
        careError = 'Shared care sync is unavailable. Saved changes will retry when Bloom reconnects.';
      }
    } finally {
      if (active()) {
        careRequest = null;
        if (tab === 'journal') paint();
        const followUp = careAgain || (!careError && (Object.keys(sharedCare.outbox).length || sharedCare.library?.pending.length));
        careAgain = false;
        scheduleCareSync(followUp ? 0 : 60_000, Boolean(followUp));
      }
    }
  };
  careRequest = (navigator.locks
    ? navigator.locks.request(careCacheKey(key), run)
    : run());
  return careRequest;
}

async function showCareSharing(profile = state.people.find(({ id }) => id !== 'everyone')?.id) {
  if (!isShared() || !navigator.onLine) throw new Error('Connect to manage caregivers.');
  const key = workspace;
  openSheet('Manage caregivers', '<p class="sheet-copy" data-care-sharing role="status">Checking family sign-ins…</p>');
  const sheet = dialog.querySelector('[data-care-sharing]');
  const caregivers = profile ? await rpc('bloom_care_journal_sharing', { p_profile: profile }, key.slice('family:'.length)) : [];
  if (workspace === key && dialog.open && dialog.contains(sheet)) careSharingSheet(state.people, profile, caregivers);
}

function scheduleSync(delay = 700) {
  if (!isShared() || !navigator.onLine) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => sync(), delay);
}

async function sync(force = false) {
  if (syncing || !isShared() || !navigator.onLine || (!force && !pending() && Date.now() - lastSync < 60_000)) return;
  syncing = true;
  syncError = '';
  paint();
  const key = workspace;
  try {
    let page;
    do {
      const saved = await read(key);
      const snapshot = adminAccess.configured ? mergeAdminWorkspace(saved, adminAccess.unlocked ? adminPrivateCache : emptyAdminCache()) : saved;
      const operations = Object.values(snapshot.outbox).filter((operation) => !Object.hasOwn(snapshot.conflicts, operation.id)).slice(0, 30);
      const sent = Object.fromEntries(operations.map(({ id, mutation }) => [id, mutation]));
      if (workspace !== key) return;
      page = await rpc('bloom_web_sync_scoped', { p_cursor: snapshot.cursor, p_operations: operations,
        p_last_admin: snapshot.privateAdmin ?? null }, key.slice('family:'.length));
      if (key !== workspace) return;
      if (adminAccess.configured && !adminAccess.unlocked && page.privateAdmin) break;
      await store((latest) => applySync(latest, sent, page), false);
      if (page.results.some((result) => result.warning === 'calendar-limit')) {
        toast('Saved in Bloom. Calendar delivery stayed off because the household limit was reached.');
      }
      if (!(page.more || operations.length === 30)) break;
    } while (key === workspace);
    lastSync = Date.now();
  } catch (error) {
    if (workspace === key) {
      if (error.code === '42501') {
        await signOut();
        toast('This account’s access to the family planner has ended.');
      } else syncError = 'Shared sync is unavailable. Edits are still saved on this phone.';
    }
  } finally {
    syncing = false;
    if (workspace === key) {
      paint();
      if (dialog.open && dialog.querySelector('#sheet-title').textContent === t('Family settings')) showSettings();
      // A write made while the request was in flight is still in the outbox.
      if (!syncError && Object.keys(state.outbox).some((id) => !Object.hasOwn(state.conflicts, id))) scheduleSync();
      if (!syncError) void loadMonthlyReviews();
      if (!syncError) void flushTaskProofs();
    }
  }
}

async function persist(id, kind, value, deleted = false, requireNew = false, privateItem = false) {
  const shared = isShared();
  if (adminAccess.configured && state.rows[id]?.private && !state.rows[id]?.ownPrivate && !navigator.onLine) {
    throw new Error('Connect to edit another member’s private item.');
  }
  const stamp = crypto.randomUUID();
  await store((current) => {
    if (requireNew && current.rows[id] && !current.rows[id].deleted) throw new Error('This transaction is already recorded.');
    return editRecord(current, id, kind, typeof value === 'function' ? value(current) : value, deleted, shared, stamp, privateItem);
  });
  if (shared) scheduleSync();
  return stamp;
}

async function updateRepayments(id, change) {
  const key = workspace;
  const sheet = dialog.firstElementChild;
  await persist(id, 'spend', (current) => {
    const row = current.rows[id];
    if (row?.kind !== 'spend' || row.deleted || !row.value.payback) throw new Error('This payback is unavailable.');
    if (current.conflicts[id]) throw new Error('Review this expense’s sync conflict first.');
    const payback = row.value.payback;
    return validateMoney('spend', { ...row.value, payback: { ...payback, payments: change(payback.payments, current) } }, id, current.people);
  });
  if (workspace === key && dialog.open && dialog.firstElementChild === sheet && !state.rows[id]?.deleted && state.rows[id]?.value.payback) {
    paybackSheet(state, state.rows[id], today());
  }
}

function showSettings() {
  settingsSheet(state, { shared: isShared(), theme: prefs.theme, language: prefs.language, pending: pending(),
    status: syncError || status(), example: prefs.example, canReview: reviewInbox.owner && (!adminAccess.configured || adminAccess.unlocked), adminAccess });
}

async function loadAdminAccess() {
  if (!isShared() || !navigator.onLine) return;
  const key = workspace;
  const epoch = adminEpoch;
  const details = await rpc('bloom_admin_status', {}, key.slice('family:'.length));
  if (workspace !== key || epoch !== adminEpoch) return;
  const previous = adminAccess;
  adminAccess = details;
  if (previous.configured && !details.configured) {
    clearAdminGrant();
    clearTimeout(adminTimer);
    adminPrivateCache = emptyAdminCache();
    reviewInbox = { owner: false, reviews: [] };
    await store((current) => ({ ...removeAdminCache(current), adminCodeConfigured: false }), false);
  }
  if (details.configured && !details.unlocked) {
    reviewInbox = { owner: false, reviews: [] };
    adminPrivateCache = emptyAdminCache();
    if (state.privateAdmin || !state.adminCodeConfigured) await store(removeAdminCache, false);
  }
  if (dialog.open && dialog.querySelector('#sheet-title')?.textContent === t('Family settings')) showSettings();
}

function removeAdminCache(current) {
  return splitAdminWorkspace(current).stored;
}

async function lockAdmin(revoke = true) {
  if (!adminAccess.configured) return;
  const key = workspace;
  const request = revoke && navigator.onLine ? rpc('bloom_admin_lock', {}, key.slice('family:'.length)).catch(() => {}) : Promise.resolve();
  const hadPending = Object.keys(adminPrivateCache.outbox).length > 0;
  adminEpoch++;
  adminPrivateCache = emptyAdminCache();
  clearTimeout(adminTimer);
  clearAdminGrant();
  adminAccess = { ...adminAccess, unlocked: false };
  reviewInbox = { owner: false, reviews: [] };
  weeklyReviews = [];
  selectedReview = null;
  familyAdminData = null;
  familyInviteLink = null;
  driveContext = null;
  driveListing = null;
  driveDownload = null;
  driveUpload = null;
  receiptContext = null;
  receiptFile = null;
  readyAttachment = null;
  clearGoogleDrive();
  monthlyBalances = [];
  positions = [];
  if (dialog.open) dialog.close();
  await store(removeAdminCache, false);
  if (workspace === key) {
    paint(); scheduleSync(0);
    if (hadPending) toast('Admin access closed before private changes were synced.');
  }
  await request;
}

async function loadMonthlyReviews(force = false) {
  if (!isShared() || !navigator.onLine || reviewLoading || (!force && Date.now() - reviewChecked < 15 * 60_000)) return;
  const key = workspace;
  const epoch = adminEpoch;
  reviewLoading = true;
  try {
    await loadAdminAccess();
    const inbox = await rpc('bloom_monthly_reviews', {}, key.slice('family:'.length));
    if (key !== workspace || epoch !== adminEpoch || (adminAccess.configured && !adminAccess.unlocked)) return;
    const ownerChanged = reviewInbox.owner !== inbox.owner;
    reviewInbox = inbox;
    reviewChecked = Date.now();
    if (tab === 'today') paint();
    if (ownerChanged && dialog.open) {
      const title = dialog.querySelector('#sheet-title').textContent;
      if (title === t('Family settings')) showSettings();
      if (title === t('Family tree')) showFamilyTree();
    }
  } catch {
    if (force) throw new Error('Monthly reviews are unavailable. Try again when connected.');
  } finally {
    reviewLoading = false;
  }
}

async function openMonthlyReviews() {
  await loadMonthlyReviews(true);
  if (isShared()) monthlyReviewSheet(reviewInbox);
}

const driveCategories = { receipts: 'Receipts', attachments: 'Attachments', reports: 'Reports' };

function attachmentSheet(reading = false) {
  openSheet(reading ? 'Open encrypted attachment' : 'Encrypt an attachment', `<form id="attachment-form" class="fields" data-reading="${reading}">
    ${reading ? '<label class="field">Encrypted attachment<input type="file" name="file" accept=".bloom-attachment" required></label>' :
      '<label class="field">Take a photo<input type="file" name="photo" accept="image/*" capture="environment"></label><label class="field">Or choose a file<input type="file" name="file"></label><label class="field">Label (optional)<input name="title" maxlength="72"></label>'}
    <label class="field">File password<input name="password" type="password" minlength="12" required></label>
    <p class="sheet-error" role="alert"></p><div class="sheet-buttons">
      <button class="button primary-button" type="submit">${reading ? 'Open attachment' : 'Encrypt attachment'}</button></div></form>`);
}

function attachmentsHome() {
  openSheet('Attachments', '<p class="sheet-copy">Encrypt a photo or file on this device before saving or sharing it.</p>' +
    '<div class="sheet-buttons"><button class="button primary-button" data-act="attachment-add">Add photo or file</button>' +
    '<button class="button" data-act="attachment-open">Open encrypted attachment</button>' +
    '<button class="button" data-act="open-family-review-file">Open encrypted review</button></div>');
}

function attachmentReady(file, encrypted) {
  readyAttachment = file;
  const canShare = encrypted && navigator.canShare?.({ files: [file] });
  openSheet(encrypted ? 'Encrypted attachment ready' : 'Attachment ready', `<p>${safe(file.name)}</p>
    <div class="sheet-buttons"><button class="button" data-act="attachment-download">Download</button>
    ${canShare ? '<button class="button" data-act="attachment-share">Share encrypted file</button>' : ''}
    ${encrypted && driveConfigured && reviewInbox.owner ? '<button class="button primary-button" data-act="save-attachment-drive">Save to Drive</button>' : ''}</div>`);
}

function driveHome(connection, upload) {
  driveListing = null;
  if (!upload) driveDownload = null;
  openSheet('Google Drive', `<p class="sheet-copy">${connection.folderId ? 'Bloom uses this family’s connected folder.' : 'Connect the Google account that will hold this family’s Bloom files.'}</p>
      ${connection.configured && connection.folderId && !connection.managed ? '<p class="sheet-copy">Enable shared access once so family admins can use Drive in Bloom across devices.</p>' : ''}
      <div class="sheet-buttons">
      ${upload ? '' : '<button class="button" data-act="settings" data-copy="Back to settings">Back to settings</button>'}
      ${!connection.folderId && connection.canConnect ? '<button class="button primary-button" data-act="drive-connect">Connect Google account</button>' : ''}
      ${connection.folderId && upload ? '<button class="button primary-button" data-act="drive-upload">Upload encrypted file</button>' : ''}
      ${connection.folderId && !upload ? Object.entries(driveCategories).map(([id, name]) =>
        `<button class="button" data-act="drive-list" data-category="${id}">${name}</button>`).join('') : ''}
      ${connection.folderId && connection.configured && connection.canConnect ? `<button class="button" data-act="drive-connect">${connection.managed ? 'Reconnect Google Drive' : 'Enable shared Drive access'}</button>` : ''}
      ${connection.folderId && !connection.managed && !connection.configured ? '<button class="button" data-act="drive-switch">Choose Google account</button>' : ''}
      ${connection.folderId && connection.canConnect ? '<button class="button danger" data-act="drive-confirm-unlink">Disconnect folder</button>' : ''}</div>`);
}

function showDriveFolder(category, files) {
  driveListing = { category, files };
  driveDownload = null;
  openSheet(driveCategories[category], `<button class="text-link" data-act="drive-back-home" data-copy="Back to Google Drive">Back to Google Drive</button>
    ${files.length ? `<ul class="feed-list">${files.map(({ id, name }) =>
      `<li><p>${safe(name)}</p><button class="button" data-act="drive-file" data-id="${safe(id)}" data-category="${safe(category)}">Get encrypted file</button></li>`).join('')}</ul>` :
      '<p class="sheet-copy">No encrypted files are saved in this folder yet.</p>'}`);
}

async function showFamilyDrive(upload) {
  if (!isShared() || !navigator.onLine) throw new Error('Connect to open Google Drive.');
  driveUpload = upload;
  driveListing = null;
  if (!driveConfigured) {
    openSheet('Google Drive', '<p class="sheet-copy">Google Drive setup is pending. You can still download or share encrypted Bloom files.</p>');
    return;
  }
  const key = workspace;
  openSheet('Google Drive', '<p class="sheet-copy" data-drive-loading>Opening Drive settings…</p>');
  const marker = dialog.querySelector('[data-drive-loading]');
  try {
    const [connection, oauth] = await Promise.all([driveConnection(key), warmGoogleDrive().catch(() => null)]);
    if (key !== workspace || dialog.querySelector('[data-drive-loading]') !== marker || !dialog.open) return;
    driveContext = { key, ...connection, oauth };
    driveHome(driveContext, upload);
  } catch (error) {
    if (marker.isConnected) marker.textContent = error.message;
  }
}

async function driveConnection(key) {
  const user = key.slice('family:'.length);
  try {
    return await familyDriveRequest('status', user);
  } catch {
    return rpc('bloom_family_drive', {}, user);
  }
}

async function driveSession(context) {
  if (!context?.oauth || context.key !== workspace || !navigator.onLine) throw new Error('Open Google Drive from Family settings.');
  const token = await authorizeGoogleDrive(context.oauth, context.key);
  if (context.key !== workspace) throw new Error('The shared account changed.');
  return token;
}

async function driveOperation(context, action, fields, legacy) {
  if (context?.key !== workspace || !navigator.onLine) throw new Error('Connect to the internet to use the family’s Drive.');
  if (context.managed) return familyDriveRequest(action, context.key.slice('family:'.length), fields);
  return legacy(await driveSession(context));
}

function listExpenseReceipts(context) {
  return driveOperation(context, 'receipt-list', { record: context.record },
    (token) => driveReceipts(token, context.folderId, context.record));
}

function expenseReceiptRow(id) {
  const row = state.rows[id];
  if (!row || row.deleted || row.kind !== 'spend' || row.value.direction === 'income') {
    throw new Error('This expense is unavailable.');
  }
  return row;
}

async function showExpenseReceipt(id) {
  const row = expenseReceiptRow(id);
  receiptContext = null;
  if (!isShared() || !driveConfigured || !navigator.onLine) return receiptSheet(row);

  const key = workspace;
  openSheet('Receipt for ' + row.value.title, '<p class="sheet-copy" data-receipt-loading role="status">Checking Google Drive…</p>');
  const marker = dialog.querySelector('[data-receipt-loading]');
  const active = () => key === workspace && dialog.open && marker.isConnected;
  try {
    const connection = await driveConnection(key);
    if (!active()) return;
    if (!connection.folderId) return receiptSheet(row);
    const oauth = connection.managed ? null : await warmGoogleDrive();
    if (!active()) return;
    const context = { key, ...connection, oauth, record: id, files: null };
    receiptContext = context;
    let error;
    if (context.managed) {
      try { context.files = await listExpenseReceipts(context); }
      catch (failure) { error = failure.message; }
    }
    if (active()) showReceiptLinks(context, error);
  } catch {
    if (active()) receiptSheet(row);
  }
}

function showReceiptLinks(context, error) {
  linkedReceiptSheet(expenseReceiptRow(context.record), context.files, {
    legacy: !context.managed, canConnect: context.canConnect, error,
  });
}

function activeReceipt(context, sheet) {
  return context === receiptContext && context?.key === workspace && dialog.open && dialog.firstElementChild === sheet;
}

async function showHealth(profile = null, editingDate) {
  if (!isShared() || !navigator.onLine) throw new Error('Connect to the internet to open protected health records.');
  const key = workspace;
  openSheet('Health profiles', '<p class="sheet-copy" data-health-loading role="status">Loading protected health records…</p>');
  const marker = dialog.querySelector('[data-health-loading]');
  try {
    const data = await rpc(profile ? 'bloom_health_profile' : 'bloom_health_profiles',
      profile ? { p_profile: profile } : {}, key.slice('family:'.length));
    if (key !== workspace || !dialog.open || dialog.querySelector('[data-health-loading]') !== marker) return;
    if (profile) {
      healthSheet(data, { today: today(), editingDate, state });
      if (editingDate) dialog.querySelector('#health-measurements')?.scrollIntoView({ block: 'start' });
    } else healthProfilesSheet(data);
  } catch {
    if (dialog.querySelector('[data-health-loading]') === marker) marker.textContent = 'These health records are unavailable for this account.';
  }
}

async function writeHealth(name, params) {
  if (!isShared() || !navigator.onLine) throw new Error('Connect to the internet to save protected health records.');
  const key = workspace;
  const content = dialog.firstElementChild;
  const result = await rpc(name, params, key.slice('family:'.length));
  if (key === workspace && dialog.open && dialog.firstElementChild === content) {
    healthSheet(result, { today: today(), state });
  }
}

async function showFinance() {
  if (!isShared() || !navigator.onLine) throw new Error('Connect to open the admin Money dashboard.');
  const key = workspace;
  openSheet('Admin money dashboard', '<p class="sheet-copy" data-finance-loading role="status">Loading balances…</p>');
  const marker = dialog.querySelector('[data-finance-loading]');
  try {
    const records = await rpc('bloom_money_positions', {}, key.slice('family:'.length));
    if (key === workspace && dialog.open && dialog.querySelector('[data-finance-loading]') === marker) {
      positions = records;
      financeSheet(records, state, today());
    }
  } catch {
    if (dialog.querySelector('[data-finance-loading]') === marker) marker.textContent = 'Balances are unavailable for this account.';
  }
}

async function showFinanceMonth(month = financeMonth || today().slice(0, 7)) {
  if (!isShared() || !navigator.onLine) throw new Error('Connect to open monthly balances.');
  if (!isFinanceMonth(month) || month > today().slice(0, 7)) throw new Error('Choose a valid month.');
  const key = workspace;
  openSheet('Monthly balances', '<p class="sheet-copy" data-finance-loading role="status">Loading balances…</p>');
  const marker = dialog.querySelector('[data-finance-loading]');
  const current = () => workspace === key && dialog.open && dialog.querySelector('[data-finance-loading]') === marker;
  try {
    const [records, transfers] = await Promise.all([
      rpc('bloom_money_month_balances', { p_month: month + '-01' }, key.slice('family:'.length)),
      rpc('bloom_money_transfers', { p_month: month + '-01' }, key.slice('family:'.length)),
    ]);
    if (!current()) return;
    financeMonth = month;
    monthlyBalances = records;
    monthlyTransfers = transfers;
    financeMonthSheet(state, today(), month, records, transfers);
  } catch {
    if (current()) marker.textContent = 'Monthly balances are unavailable for this account.';
  }
}

async function writeFinance(name, params, afterSave = showFinance) {
  if (!isShared() || !navigator.onLine) throw new Error('Connect to update the admin Money dashboard.');
  const key = workspace;
  const content = dialog.firstElementChild;
  await rpc(name, params, key.slice('family:'.length));
  if (key === workspace && dialog.open && dialog.firstElementChild === content) await afterSave();
}

function showFamilyTree(readConnections = false) {
  if (isShared() || state.relationships?.length) familyTreeSheet(state, reviewInbox.owner, navigator.onLine, readConnections);
}

async function writeRelationship(from, to, type, source) {
  if (!isShared() || !navigator.onLine) throw new Error(t('Connect to edit family relationships.'));
  if (from === to) throw new Error(t('Choose two different profiles.'));
  const key = workspace;
  const result = await rpc('bloom_family_save_relationship', { p_from: from, p_to: to, p_type: type }, key.slice('family:'.length));
  if (key !== workspace) return;
  await store((current) => applyFamilyRelationships(current, result));
  if (key === workspace && dialog.open && dialog.contains(source)) showFamilyTree(dialog.querySelector('.family-tree-key')?.open);
}

async function showCalendar(secret = null) {
  const key = workspace;
  const testedAt = await read('calendar-tested:' + key);
  if (key !== workspace) return;
  feedSecret = secret;
  calendarFeeds = [];
  pushSetup = null;
  calendarSheet(state, isShared(), secret, testedAt);
  if (!isShared() || !navigator.onLine) return;
  const form = dialog.querySelector('#calendar-form');
  const user = key.slice('family:'.length);
  const current = () => key === workspace && dialog.open && dialog.querySelector('#calendar-form') === form;
  await Promise.all([
    rpc('bloom_web_calendars', {}, user).then((feeds) => {
      if (current()) {
        calendarFeeds = feeds;
        updateCalendarFeeds(feeds, state.people);
      }
    }).catch(() => {
      if (current()) showError('Calendar settings are unavailable. Try again when sync is working.');
    }),
    setupPush(form, user, current),
  ]);
}

async function setupPush(form, user, current) {
  const panel = form.querySelector('[data-browser-push]');
  if (!panel) return;
  const status = panel.querySelector('[role="status"]');
  try {
    const setup = await browserPush(user);
    if (!current()) return;
    if (!setup?.key) {
      status.textContent = setup ? 'Scheduled notifications are unavailable right now.' : 'Reopen Bloom to finish installing notification support.';
      return;
    }
    pushSetup = { ...setup, form, user };
    const enable = panel.querySelector('[data-act="enable-browser-push"]');
    const disable = panel.querySelector('[data-act="disable-browser-push"]');
    if (setup.profiles) {
      const profiles = form.querySelectorAll('input[name="calendar-profiles"]');
      if (!form.dataset.profilesTouched) profiles.forEach((input) => { input.checked = setup.profiles.includes(input.value); });
      enable.textContent = 'Update alert profiles';
    }
    enable.hidden = Notification.permission === 'denied';
    disable.hidden = !setup.subscription;
    status.textContent = Notification.permission === 'denied'
      ? 'Allow notifications for Bloom in your phone settings.' : setup.profiles
        ? 'Scheduled notifications are on for this device.' : 'Scheduled notifications are off on this device.';
  } catch {
    if (current()) status.textContent = 'Could not check scheduled notifications. Reopen Phone alerts to try again.';
  }
}

async function openRequestedPhoneSetup() {
  if (!isShared()) return;
  const url = new URL(location.href);
  if (url.searchParams.get('setup') !== 'phone') return;
  url.searchParams.delete('setup');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  await showCalendar();
}

async function openWorkspace(userId, remember = false) {
  const key = 'family:' + userId;
  const cached = await read(key);
  if (!remember && (await read('preferences'))?.activeUser !== userId) return;
  if (remember) await settings({ activeUser: userId });
  state = cached ?? await update(key, () => emptyHousehold());
  workspace = key;
  resetSharedCare();
  journalCarePerson = 'all';
  adminEpoch++;
  adminPrivateCache = emptyAdminCache();
  clearAdminGrant();
  clearTimeout(adminTimer);
  adminAccess = state.adminCodeConfigured ? { admin: true, configured: true, unlocked: false } : {};
  if (state.adminCodeConfigured) state = await update(key, removeAdminCache);
  preferredProfiles = (await read('profiles:' + key)) ?? [];
  await loadJournal();
  await loadSharedCare().catch(() => { careError = 'This browser could not unlock its saved care log.'; });
  lastSync = 0;
  selection = preferredProfiles.length ? 'preferred' : 'all';
  selectedPlace = '';
  moneySection = 'spending';
  moneyMonth = '';
  moneyTag = '';
  moneyList = 'money_category';
  moneyListSearch = '';
  financeMonth = '';
  monthlyBalances = [];
  monthlyTransfers = [];
  reportPeriod = 'monthly';
  reportDate = '';
  reportStart = reportEnd = undefined;
  reportFilters = {};
  mealWeek = '';
  mealDate = '';
  mealPerson = '';
  timelineDate = '';
  reviewInbox = { owner: false, reviews: [] };
  reviewChecked = 0;
  if (navigator.onLine) await loadAdminAccess().catch(() => {});
  paint();
  scheduleSync(0);
  scheduleCareSync(0, true);
}

async function signIn(email, password, invitation) {
  if (!navigator.onLine) throw new Error('Connect to the internet to sign in.');
  const invite = readInvite(invitation);
  if (invitation && !invite) throw new Error('Enter a valid Bloom invitation link or code.');
  const client = await supabase();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error('Check your email and password and try again.');
  try {
    if (invite) await rpc('bloom_family_accept_invite', { p_token: invite });
    const household = await rpc('bloom_web_access', {}, data.user.id);
    await update('family:' + data.user.id, (cached) => ({ ...(cached ?? emptyHousehold()), ...household }));
    await openWorkspace(data.user.id, true);
  } catch {
    await client.auth.signOut({ scope: 'local' });
    if (invite) throw new Error('This invitation cannot be used with this account. Check the invited email or ask the owner for a new link.');
    throw new Error('This account does not have access to a Bloom web household yet.');
  }
  receivedInvite = '';
  if (dialog.open) dialog.close();
  app.querySelector('main')?.focus({ preventScroll: true });
  await openRequestedPhoneSetup();
}

async function changeFamilyAdmin(id, admin) {
  const key = workspace;
  if (!isShared() || !navigator.onLine) throw new Error('Connect to change admin access.');
  await rpc('bloom_family_set_admin', { p_user: id, p_admin: admin }, key.slice('family:'.length));
  if (key === workspace) await showFamilyAdmin();
}

async function showFamilyAdmin(link) {
  if (!isShared()) return;
  familyAdminData = null;
  familyInviteLink = link;
  openSheet('People and invitations', '<p class="sheet-copy" id="family-loading" role="status">Loading family settings…</p>');
  const marker = dialog.querySelector('#family-loading');
  try {
    const data = await rpc('bloom_family_admin', {});
    if (dialog.querySelector('#family-loading') !== marker || !dialog.open) return;
    familyAdminData = data;
    familyAdminSheet(data, { link });
  } catch (error) {
    if (dialog.querySelector('#family-loading') === marker && dialog.open) {
      marker.textContent = error.code === '42501'
        ? 'Only an approved family owner can manage profiles and invitations.'
        : 'Family settings are unavailable. Check your connection and try again.';
    }
  }
}

async function beginRecovery(client, code) {
  if (code) {
    const { data, error } = await client.auth.exchangeCodeForSession(code);
    if (!error && data.redirectType === 'recovery' && data.user?.id) {
      recoveryUserId = data.user.id;
      newPasswordSheet();
      return;
    }
    if (!error && data.session) await client.auth.signOut({ scope: 'local' });
  }
  paint();
  app.querySelector('.sheet-error').textContent = 'This reset link is unavailable. Request a new link in this browser.';
}

async function signOut() {
  const oldKey = workspace;
  const subscription = (await navigator.serviceWorker?.getRegistration().catch(() => null))?.pushManager;
  if (subscription) {
    const current = await subscription.getSubscription().catch(() => null);
    if (current && navigator.onLine) await disableBrowserPush(current, oldKey.slice('family:'.length)).catch(() => current.unsubscribe().catch(() => {}));
    else if (current) current.unsubscribe().catch(() => {});
  }
  await settings({ activeUser: null });
  await showLocalWorkspace();
  await update(oldKey, () => undefined);
  await update('profiles:' + oldKey, () => undefined);
  await clearCareSync(oldKey);
  const client = await supabase();
  if (client) await client.auth.signOut({ scope: 'local' });
}

async function showLocalWorkspace() {
  workspace = localKey;
  resetSharedCare();
  journalCarePerson = 'all';
  adminEpoch++;
  adminPrivateCache = emptyAdminCache();
  clearAdminGrant();
  clearTimeout(adminTimer);
  adminAccess = {};
  clearGoogleDrive();
  preferredProfiles = [];
  selection = 'all';
  selectedPlace = '';
  moneySection = 'spending';
  moneyMonth = '';
  moneyTag = '';
  moneyList = 'money_category';
  moneyListSearch = '';
  financeMonth = '';
  monthlyBalances = [];
  monthlyTransfers = [];
  reportPeriod = 'monthly';
  reportDate = '';
  reportStart = reportEnd = undefined;
  reportFilters = {};
  mealWeek = '';
  mealDate = '';
  mealPerson = '';
  timelineDate = '';
  reviewInbox = { owner: false, reviews: [] };
  reviewChecked = 0;
  state = null;
  journal = null;
  syncError = '';
  clearTimeout(syncTimer);
  clearTimeout(dismissNotice);
  notices.replaceChildren();
  undoEdit = null;
  positions = [];
  receiptFile = null;
  if (dialog.open) dialog.close();
  dialog.replaceChildren();
  app.replaceChildren();
  if (canConnect) { paint(); return; }
  const local = await read(localKey);
  if (workspace !== localKey) return;
  state = local;
  await loadJournal();
  paint();
}

async function toggle(id, date, person, slot) {
  const row = state.rows[id];
  if (!row || row.deleted) return;
  if (row.kind === 'grocery' && !isShoppingTemplate(row)) {
    const old = row.value.checked;
    const stamp = await persist(id, row.kind, { ...row.value, checked: !old });
    toast(old ? 'Moved to To pick up' : 'Marked as picked up', () => undo(id, old, true, stamp));
    return;
  }
  if (isShoppingTemplate(row)) return;
  const profiles = reminderProgressProfiles(state, row);
  if (profiles.length && !profiles.some((profile) => profile.id === person)) return;
  slot = slot || undefined;
  if (row.value.times ? !row.value.times.includes(slot) : slot !== undefined) return;
  const key = occurrenceKey(id, date, person, slot);
  const old = itemCompleted(state, row, date, person, slot);
  if (!old && isShared() && !await guides.requireSteps(id, key)) return;
  if (!old && row.kind === 'task' && row.value.evidence) {
    if (!isShared()) throw new Error('Sign in to a family workspace to record completion evidence.');
    proofLocation = null;
    const queue = await proofQueue(workspace);
    evidenceSheet(row, date, person, slot, key, queue[key]);
    return;
  }
  const previousTime = state.rows[key]?.value.completedAt ?? null;
  const previousProof = state.rows[key]?.value.proofId;
  const stamp = await persist(key, 'completion', { item: id, date: date || null, done: !old,
    completedAt: old ? null : new Date().toISOString(), ...(person ? { person } : {}), ...(slot ? { slot } : {}),
    ...(!old && previousProof ? { proofId: previousProof } : {}) });
  toast(old ? 'Marked incomplete' : 'Marked done', () => undo(key, old, false, stamp, previousTime, previousProof));
}

async function flushTaskProofs() {
  if (proofFlushing || !navigator.onLine || !isShared()) return;
  const key = workspace;
  proofFlushing = true;
  try {
    const queue = await proofQueue(key);
    for (const entry of Object.values(queue)) {
      if (workspace !== key) return;
      const row = state.rows[entry.task];
      if (!row || row.deleted || !row.value.evidence || state.outbox[row.id]) continue;
      try {
        const { task, id, occurrence, date, person, slot, capturedAt, file, latitude, longitude, accuracy } = entry;
        const result = await familyDriveRequest('evidence-upload', key.slice('family:'.length), {
          record: task, id, occurrence, capturedAt, ...(file ? { file } : {}),
          ...(latitude != null ? { latitude, longitude, accuracy } : {}),
        });
        if (workspace !== key || result.id !== id) return;
        await persist(occurrence, 'completion', { item: task, date: date || null, done: true, completedAt: capturedAt,
          proofId: id, ...(person ? { person } : {}), ...(slot ? { slot } : {}) });
        await removeProof(key, occurrence, id);
        toast('Evidence uploaded and task completed');
      } catch {
        if (workspace === key) toast('Task evidence is saved on this phone. Tap the task to retry.');
      }
    }
  } catch {
    if (workspace === key) toast('Pending task evidence could not be opened on this phone.');
  } finally {
    proofFlushing = false;
  }
}

// Uploads a photo or video to the family Drive and lists it on the open item form; saving the form keeps it.
async function uploadReference(input) {
  const form = input.form;
  const chosen = input.files?.[0];
  input.value = '';
  if (!chosen || !form) return;
  const key = workspace;
  const record = form.dataset.id;
  const label = input.closest('label');
  try {
    if (!record || !isShared() || !navigator.onLine) throw new Error('Connect to add photos or videos.');
    const refs = readFormRefs(form);
    if (refs.length >= MAX_REFS) throw new Error('Add up to ' + MAX_REFS + ' references.');
    const type = mediaKind(chosen);
    const file = type === 'photo' ? await preparePhoto(chosen) : chosen;
    label?.classList.add('busy');
    toast('Uploading ' + type + '…');
    const id = crypto.randomUUID();
    const saved = await familyDriveRequest('reference-upload', key.slice('family:'.length), { record, id, file });
    if (saved.id !== id || workspace !== key || !form.isConnected) return;
    writeFormRefs(form, [...readFormRefs(form), { type, id, name: chosen.name.slice(0, 120) || type }]);
    toast(type === 'photo' ? 'Photo added. Save to keep it.' : 'Video added. Save to keep it.');
  } catch (error) {
    toast(error.message || 'Bloom could not upload that file.');
  } finally {
    label?.classList.remove('busy');
  }
}

async function undo(id, old, grocery, stamp, previousTime, previousProof) {
  const shared = isShared();
  const property = grocery ? 'checked' : 'done';
  await store((current) => {
    const row = current.rows[id];
    if (!row || row.deleted || row.stamp !== stamp || current.conflicts[id]) throw new Error('This item changed. Review it before undoing.');
    const value = { ...row.value, [property]: old, ...(!grocery ? { completedAt: previousTime } : {}) };
    if (!grocery && old && previousProof) value.proofId = previousProof;
    if (!grocery && !old) delete value.proofId;
    return editRecord(current, id, row.kind, value, false, shared);
  });
  if (shared) scheduleSync();
  toast('Change undone');
}

function download(content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Bloom-backup-' + today() + '.bloom';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function visit(next) {
  if (next === tab) return;
  tab = next;
  history.pushState(null, '', '#' + tab);
  paint();
  document.querySelector('main').focus();
  window.scrollTo(0, 0);
  scheduleCareSync();
}

const actions = {
  ...guides.actions,
  'guide-editor-access': async ({ profile, user, enable }) => {
    const key = workspace;
    await rpc('bloom_guide_editor', { p_profile:profile, p_user:user, p_editor:enable === 'true' }, key.slice('family:'.length));
    if (workspace !== key) return;
    await showCareSharing(profile);
    scheduleCareSync();
  },
  nav: ({ tab: next }) => visit(next),
  'plan-timeline': ({ date }) => {
    if (validDate(date)) { timelineDate = date === today() ? '' : date; visit('timeline'); }
  },
  routines: ({ date, exercise }) => routinesSheet(state, validDate(date) ? date : today(), exercise === 'yes'),
  'routine-new': ({ date, exercise }) => createRoutineSheet(state, date, exercise === 'yes'),
  'routine-apply': ({ id, date }) => applyRoutineSheet(state, id, date),
  'routine-delete': ({ id }) => confirmSheet('Remove this routine?', 'Tasks already added to the plan stay available.', 'routine-confirm-delete', 'Remove', id),
  'routine-confirm-delete': async ({ id }) => {
    if (state.rows[id]?.kind !== 'routine_template') return;
    await persist(id, 'routine_template', {}, true);
    dialog.close();
    toast('Routine removed');
  },
  'timeline-date': ({ date, follow }) => { if (validDate(date)) { timelineDate = follow ? '' : date; paint(); } },
  'plan-date': ({ date }) => {
    if (!validDate(date)) return;
    planDate = date;
    paint();
    app.querySelector('.plan-day[aria-pressed="true"]')?.focus();
  },
  'finance-open': showFinance,
  'finance-month': () => showFinanceMonth(),
  'finance-balance': ({ source }) => {
    if (financeMonth && (source === 'cash' || bankAccounts(state).some(({ id }) => id === source))) {
      monthBalanceSheet(state, today(), financeMonth, monthlyBalances, source, monthlyTransfers);
    }
  },
  'finance-transfer-add': () => transferSheet(state, today(), financeMonth || today().slice(0, 7)),
  'finance-transfer-remove': ({ id }) => confirmSheet('Remove this transfer?', 'The movement will be removed from both accounts.',
    'finance-confirm-transfer-remove', 'Remove transfer', id),
  'finance-confirm-transfer-remove': ({ id }) => writeFinance('bloom_money_remove_transfer', { p_id: id }, () => showFinanceMonth()),
  'finance-edit': ({ id, kind }) => {
    const row = positions.find((entry) => entry.id === id);
    if (row || ['reserve', 'debt'].includes(kind)) positionSheet(row?.kind ?? kind, today(), row);
  },
  'finance-pay': ({ id }) => {
    const row = positions.find((entry) => entry.id === id);
    if (row?.kind === 'debt') paymentSheet(row, today());
  },
  'receipt-export': ({ id }) => showExpenseReceipt(id),
  'receipt-use-encryption': () => {
    if (receiptContext?.key === workspace) receiptSheet(expenseReceiptRow(receiptContext.record));
  },
  'receipt-show-links': async () => {
    const context = receiptContext;
    const sheet = dialog.firstElementChild;
    if (!activeReceipt(context, sheet)) return;
    try { context.files = await listExpenseReceipts(context); }
    catch (error) { if (activeReceipt(context, sheet)) showReceiptLinks(context, error.message); return; }
    if (activeReceipt(context, sheet)) showReceiptLinks(context);
  },
  'receipt-preview': async ({ id }) => {
    const context = receiptContext;
    if (!activeReceipt(context, dialog.firstElementChild)) return;
    const linked = context.files?.find((file) => file.id === id && file.url);
    if (!linked) return;
    receiptFile = null;
    const preview = receiptPreviewSheet(linked.name, true);
    const sheet = dialog.firstElementChild;
    try {
      const file = await driveOperation(context, 'receipt-preview', { record: context.record, id },
        (token) => readDriveReceipt(token, context.folderId, context.record, id));
      if (!activeReceipt(context, sheet)) return;
      receiptFile = file;
      await renderReceiptPreview(preview, file);
    } catch (error) {
      if (activeReceipt(context, sheet)) preview.querySelector('[role="status"]').textContent = error.message;
    }
  },
  'receipt-preview-back': () => {
    if (!activeReceipt(receiptContext, dialog.firstElementChild)) return;
    receiptFile = null;
    showReceiptLinks(receiptContext);
  },
  'receipt-unlink': async ({ id }) => {
    const context = receiptContext;
    const sheet = dialog.firstElementChild;
    if (!activeReceipt(context, sheet) || !context.files?.some((file) => file.id === id)) return;
    await driveOperation(context, 'receipt-unlink', { record: context.record, id },
      (token) => unlinkDriveReceipt(token, context.folderId, context.record, id));
    if (!activeReceipt(context, sheet)) return;
    context.files = context.files.filter((file) => file.id !== id);
    showReceiptLinks(context);
    toast('Receipt unlinked. The file is still in Drive.');
  },
  'receipt-open': () => receiptSheet(),
  'receipt-download': () => {
    if (!receiptFile) return;
    const url = URL.createObjectURL(receiptFile);
    const link = document.createElement('a');
    link.href = url;
    link.download = receiptFile.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  'receipt-share': () => receiptFile && navigator.share({ files: [receiptFile] }).catch((error) => {
    if (error.name !== 'AbortError') throw error;
  }),
  'money-shopping': async ({ id }) => {
    const source = state.rows[id];
    if (!source || source.deleted || source.kind !== 'grocery') return;
    const key = workspace;
    const purchase = await groceryPurchaseId(id);
    if (key !== workspace) return;
    const existing = state.rows[purchase];
    if (existing?.kind === 'spend' && !existing.deleted) moneySheet(state, 'spend', today(), existing);
    else moneySheet(state, 'spend', today(), null, { title: source.value.title, date: today(), amountPaise: source.value.costPaise,
      tags: source.value.tags, paymentMethod: source.value.paymentMethod, shoppingSource: id });
  },
  settings: showSettings,
  archive: () => { if (isShared()) return openArchive(); },
  'archive-page': ({ key, after }) => { if (isShared()) return openArchivePage(key, after); },
  'archive-export': () => { if (isShared()) return archiveFileSheet(false); },
  'archive-import': () => archiveFileSheet(true),
  'archive-file-index': archiveFileIndex,
  'archive-file-section': ({ index, offset }) => archiveFilePage(index, offset),
  close: () => dialog.close(),
  add: ({ kind }) => {
    if (tab === 'journal') return editJournalDay(journal, null, today());
    if (tab === 'meals') return mealSheet(state, today(), 'meal_plan', { date: mealDate || today(), place: selectedPlace, person: mealPerson });
    if (tab === 'money') return moneySheet(state, ['spending', 'income', 'paybacks'].includes(moneySection) ? 'spend' :
      moneySection === 'labels' ? moneyList : 'subscription', today(), null,
      moneySection === 'paybacks' ? { payback: { payments: [] } } : null, moneySection);
    return itemSheet({ ...state, library: guides.library() }, null, kind || (tab === 'exercise' ? 'exercise' : tab === 'plan' ? 'reminder' : tab === 'lists' ? 'grocery' : 'task'), tab === 'plan' && planDate ? planDate : today(),
      selection === 'all' || selection === 'preferred' ? ANYONE : selection, selectedPlace);
  },
  'meal-week': ({ date }, button) => {
    if (!validDate(date)) return;
    mealWeek = mealDate = date;
    const nav = Array.from(button.parentElement.children);
    paint();
    app.querySelectorAll('[data-act="meal-week"]')[nav.indexOf(button)]?.focus({ preventScroll: true });
  },
  'meal-day': ({ date }) => {
    if (!validDate(date)) return;
    mealDate = date;
    paint();
    const heading = app.querySelector('#meal-selected-day h2');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  },
  'meal-macros': () => {
    const macros = document.querySelector('#meal-macros');
    if (!macros) return;
    macros.open = true;
    macros.querySelector('summary').focus({ preventScroll: true });
    macros.scrollIntoView({ block: 'start' });
  },
  'meal-add': ({ kind, date, template }) => mealSheet(state, today(), kind, { date, template, place: selectedPlace, person: mealPerson }),
  'meal-edit': ({ kind, id, date }) => mealSheet(state, today(), kind, { id, date }),
  'meal-save-week': ({ date }) => saveWeekSheet(state, date, mealPerson, selectedPlace),
  'meal-apply-week': ({ id, date }) => applyWeekSheet(state, id, date, mealPerson, selectedPlace),
  'meal-log': async ({ id, date, part, status, person }, button) => {
    const shared = isShared();
    const portions = button.closest('.meal-status')?.querySelector('.meal-portion input')?.value;
    await store((current) => {
      const entry = mealLogEntry(current, id, date, part, status, person, portions);
      return entry ? editRecord(current, entry.id, entry.kind, entry.value, false, shared) : current;
    });
    if (shared) scheduleSync();
  },
  'meal-ingredients': ({ id, date }) => mealIngredientsSheet(state, id, date),
  'meal-week-ingredients': async ({ date }) => {
    const key = workspace;
    const ingredients = await mealWeekIngredients(state, date, mealPerson, selectedPlace);
    if (key === workspace) mealWeekIngredientsSheet(ingredients, date);
  },
  'meal-add-week-ingredients': async ({ date }) => {
    const key = workspace;
    const shared = isShared();
    const ingredients = await mealWeekIngredients(state, date, mealPerson, selectedPlace);
    if (key !== workspace) return;
    let added = 0;
    await store((current) => {
      const open = new Set(Object.values(current.rows).filter((row) => !row.deleted && row.kind === 'grocery' &&
        !row.value.checked && !isShoppingTemplate(row)).map(({ value }) => value.title.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')));
      for (const entry of ingredients) {
        if (entry.alreadyOpen || Object.hasOwn(current.rows, entry.id) ||
          open.has(entry.title.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' '))) continue;
        editRecord(current, entry.id, 'grocery', validateItem('grocery', { title: entry.title, quantity: entry.quantity, category: 'Meal prep' },
          current.people), false, shared);
        added++;
      }
      return current;
    });
    if (added && shared) scheduleSync();
    dialog.close();
    toast(added ? 'Added ' + added + (added === 1 ? ' ingredient' : ' ingredients') : 'No new ingredients needed');
  },
  'meal-add-ingredients': async ({ id, date }) => {
    const key = workspace;
    const shared = isShared();
    const entries = await mealGroceryEntries(state, id, date);
    if (key !== workspace) return;
    let added = 0;
    await store((current) => {
      for (const entry of entries) {
        if (Object.hasOwn(current.rows, entry.id)) continue;
        editRecord(current, entry.id, entry.kind, entry.value, false, shared);
        added++;
      }
      return current;
    });
    if (added && shared) scheduleSync();
    dialog.close();
    toast(added ? `Added ${added} ${added === 1 ? 'ingredient' : 'ingredients'} to Lists` : 'These ingredients were already added');
  },
  'meal-delete': ({ id }) => confirmSheet('Remove this meal?', 'This removes the plan or template from Meals.', 'meal-confirm-delete', 'Remove', id),
  'meal-confirm-delete': async ({ id }) => {
    const row = state.rows[id];
    if (!row || !['meal_plan', 'meal_template'].includes(row.kind)) return;
    if (row.kind === 'meal_template' && row.value.weekEntries) {
      const shared = isShared();
      await store((current) => {
        const menu = current.rows[id];
        if (!menu || menu.deleted) return current;
        editRecord(current, id, menu.kind, {}, true, shared);
        for (const { recipe } of menu.value.weekEntries) {
          const snapshot = current.rows[recipe];
          const referenced = Object.values(current.rows).some((candidate) => !candidate.deleted && candidate.kind === 'meal_template' &&
            candidate.value.weekEntries?.some((entry) => entry.recipe === recipe));
          if (snapshot?.kind === 'meal_template' && !snapshot.deleted && snapshot.value.weekRecipe && !referenced) {
            editRecord(current, recipe, snapshot.kind, {}, true, shared);
          }
        }
        return current;
      });
      if (shared) scheduleSync();
    } else await persist(id, row.kind, {}, true);
    dialog.close();
    toast('Removed from Meals');
  },
  'health-index': () => showHealth(),
  'health-open': ({ profile }) => showHealth(profile),
  'health-edit-measurement': ({ profile, date }) => showHealth(profile, date),
  'health-delete-measurement': ({ profile, date, revision }) => confirmSheet('Remove this measurement?',
    'This removes the measurements for the selected date.', 'health-confirm-remove', 'Remove measurement',
    [profile, date, revision].join(':')),
  'health-confirm-remove': ({ id }) => {
    const [profile, date, revision] = id.split(':');
    return writeHealth('bloom_health_remove_measurement', { p_profile: profile, p_date: date, p_revision: Number(revision) });
  },
  'health-revoke-caregiver': ({ profile, user }) => writeHealth('bloom_health_revoke_caregiver', { p_profile: profile, p_user: user }),
  attachments: attachmentsHome,
  'attachment-add': () => attachmentSheet(),
  'attachment-open': () => attachmentSheet(true),
  'open-family-review-file': () => privateFileSheet('family-review-open-form', 'Open encrypted review',
    'Choose your encrypted weekly or monthly Bloom review.', true),
  'attachment-download': () => readyAttachment && downloadFile(readyAttachment.name, readyAttachment),
  'attachment-share': () => readyAttachment && navigator.share({ files: [readyAttachment] }),
  'family-drive': () => showFamilyDrive(),
  'save-receipt-drive': () => receiptFile && showFamilyDrive({ category: 'receipts', file: receiptFile }),
  'save-attachment-drive': () => readyAttachment && showFamilyDrive({ category: 'attachments', file: readyAttachment }),
  'drive-connect': async () => {
    const context = driveContext;
    if (!context?.canConnect || (!context.configured && context.folderId)) return;
    const sheet = dialog.firstElementChild;
    if (context.configured) {
      const code = await requestFamilyDriveCode(context.oauth);
      if (context !== driveContext || context.key !== workspace || !dialog.open || dialog.firstElementChild !== sheet) return;
      const connection = await familyDriveRequest('connect', context.key.slice('family:'.length), { code });
      if (context === driveContext && context.key === workspace && dialog.open && dialog.firstElementChild === sheet) {
        driveContext = { ...context, ...connection };
        driveHome(driveContext, driveUpload);
        toast('Family Drive access is ready');
      }
      return;
    }
    const token = await driveSession(context);
    if (context !== driveContext || !dialog.open || dialog.firstElementChild !== sheet) return;
    const dev = document.querySelector('meta[name="bloom-environment"]')?.content === 'dev';
    const folder = await ensureDriveRoot(token, state.id, dev);
    await rpc('bloom_family_set_drive', { p_folder: folder }, context.key.slice('family:'.length));
    if (context === driveContext && context.key === workspace && dialog.open && dialog.firstElementChild === sheet) {
      await showFamilyDrive(driveUpload);
    }
  },
  'drive-switch': async () => {
    clearGoogleDrive();
    await driveSession(driveContext);
    toast('Google account selected');
  },
  'drive-confirm-unlink': () => confirmSheet('Disconnect the Bloom folder?', 'Encrypted files already in Drive stay in the folder.',
    'drive-unlink', 'Disconnect folder'),
  'drive-unlink': async () => {
    const key = workspace;
    await rpc('bloom_family_set_drive', { p_folder: null }, key.slice('family:'.length));
    clearGoogleDrive();
    if (key === workspace && dialog.open) await showFamilyDrive();
  },
  'drive-upload': async () => {
    const context = driveContext;
    const upload = driveUpload;
    if (!context?.folderId || !upload) return;
    await driveOperation(context, 'folder-upload', upload,
      (token) => uploadDriveFile(token, context.folderId, upload.category, upload.file));
    if (context.key === workspace && dialog.open) {
      dialog.close();
      toast('Encrypted file saved to Drive');
    }
  },
  'drive-back-home': () => {
    if (driveContext?.key === workspace) driveHome(driveContext, driveUpload);
  },
  'drive-back-folder': () => {
    if (driveContext?.key === workspace && driveListing) showDriveFolder(driveListing.category, driveListing.files);
  },
  'drive-list': async ({ category }) => {
    const context = driveContext;
    const sheet = dialog.firstElementChild;
    const files = await driveOperation(context, 'folder-list', { category }, (token) => driveFiles(token, context.folderId, category));
    if (context === driveContext && context.key === workspace && dialog.open && dialog.firstElementChild === sheet) {
      showDriveFolder(category, files);
    }
  },
  'drive-file': async ({ id, category }) => {
    const context = driveContext;
    const sheet = dialog.firstElementChild;
    const file = await driveOperation(context, 'folder-download', { category, id },
      (token) => openDriveFile(token, context.folderId, category, id));
    if (context !== driveContext || context.key !== workspace || !dialog.open || dialog.firstElementChild !== sheet) return;
    driveDownload = file;
    openSheet('Encrypted file ready', `<p>${safe(file.name)}</p><div class="sheet-buttons">
      <button class="button" data-act="drive-back-folder" data-copy="Back to folder">Back to folder</button>
      <button class="button primary-button" data-act="download-drive-file">Download encrypted file</button></div>`);
  },
  'save-review-drive': () => driveDownload && showFamilyDrive({ category: 'reports', file: driveDownload }),
  'download-drive-file': () => driveDownload && downloadFile(driveDownload.name, driveDownload),
  'monthly-reviews': openMonthlyReviews,
  'weekly-reviews': async () => {
    if (!isShared() || !navigator.onLine) throw new Error('Connect to open weekly reviews.');
    const key = workspace;
    const list = await rpc('bloom_weekly_reviews', {}, key.slice('family:'.length));
    if (key !== workspace) return;
    weeklyReviews = list;
    monthlyReviewSheet({ owner: true, reviews: list }, true);
  },
  'export-family-review': ({ period, date }) => {
    const weekly = period === 'weekly';
    const review = (weekly ? weeklyReviews : reviewInbox.reviews).find((entry) => (weekly ? entry.week : entry.month) === date);
    if (!review) return;
    selectedReview = { period, date, summary: review.summary };
    const canSaveToDrive = driveConfigured && reviewInbox.owner;
    privateFileSheet('family-review-export-form', 'Download encrypted review', 'Choose a password for this encrypted review.',
      false, canSaveToDrive ? 'Encrypt review' : 'Download');
  },
  'monthly-review-seen': async ({ month }) => {
    const key = workspace;
    if (!isShared()) return;
    await rpc('bloom_monthly_review_seen', { p_month: month }, key.slice('family:'.length));
    if (key !== workspace) return;
    await loadMonthlyReviews(true);
    if (key === workspace && dialog.open) monthlyReviewSheet(reviewInbox);
  },
  'money-section': ({ section }) => {
    moneySection = section;
    paint();
    app.querySelector(`[data-act="money-section"][data-section="${section}"]`).focus();
  },
  'money-list': ({ kind }) => {
    if (!Object.hasOwn(labelLists, kind)) return;
    moneyList = kind;
    moneyListSearch = '';
    paint();
    app.querySelector('[data-act="money-list"][aria-pressed="true"]')?.focus();
  },
  'money-add': ({ kind, direction, payback }) => {
    if (moneyKinds.includes(kind)) moneySheet(state, kind, today(), null, payback ? { payback: { payments: [] } } : null, direction);
  },
  'money-payback': ({ id }) => {
    const row = state.rows[id];
    if (row?.kind === 'spend' && !row.deleted && row.value.payback) paybackSheet(state, row, today());
  },
  'money-remove-repayment': ({ id, payment }) => confirmSheet('Remove this repayment?',
    'The amount will be added back to the balance owed.', 'money-confirm-remove-repayment', 'Remove repayment', id + '/' + payment),
  'money-confirm-remove-repayment': async ({ id }) => {
    const [expense, payment] = id.split('/');
    await updateRepayments(expense, (payments) => payments.filter((entry) => entry.id !== payment));
    toast('Repayment removed');
  },
  'money-clear-report-filters': () => {
    reportFilters = {};
    paint();
    document.querySelector('#money-report-filters > summary')?.focus();
  },
  'money-export-report': () => privateFileSheet('money-export-form', 'Download encrypted report',
    'Bloom encrypts this report on your device. You can store the file in Google Drive and keep its password separately.', false),
  'money-open-report': () => privateFileSheet('money-open-form', 'Open encrypted report',
    'Choose a Bloom report you downloaded, then enter its file password.', true),
  'money-edit': ({ id }) => {
    const row = state.rows[id] ?? moneyRows(state, 'money_category').find((category) => category.id === id);
    if (row && !row.deleted && moneyKinds.includes(row.kind)) moneySheet(state, row.kind, today(), row);
  },
  'money-record-payment': ({ id }) => {
    const row = state.rows[id];
    if (row?.kind !== 'subscription' || row.deleted || row.value.archived) return;
    const period = nextBill(row, state.rows, today());
    if (period || row.value.repeat === 'as_needed') {
      moneySheet(state, 'spend', today(), null, { ...row.value, amountPaise: period ? row.value.amountPaise : null,
        date: today(), subscription: id, period });
    }
  },
  'money-delete': ({ id }) => {
    const value = state.rows[id]?.value;
    const name = value?.direction === 'income' ? 'income entry' : 'expense';
    confirmSheet('Delete this ' + name + '?', value?.period ? 'The linked subscription bill will be marked unpaid.'
      : value?.payback ? 'This removes the expense and its repayment history from Money.'
        : 'This removes the entry from Money totals.', 'money-confirm-delete', 'Delete ' + name, id);
  },
  'money-confirm-delete': async ({ id }) => {
    if (state.rows[id]?.kind !== 'spend' || state.rows[id].deleted) return;
    await persist(id, 'spend', {}, true);
    dialog.close();
    toast('Entry deleted');
  },
  'journal-day': ({ date }) => editJournalDay(journal, date, today()),
  'log-feed': ({ profile, scope, id }) => {
    const shared = scope === 'shared';
    const row = sharedCare.rows[id];
    if (shared && (!sharedCare.profiles.includes(profile) || (id && !row?.own))) return;
    const people = shared ? state.people.filter(({ id }) => sharedCare.profiles.includes(id)) : state.people;
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: state.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    editCareNote(shared ? { careNotes: row ? [{ ...row.value, id }] : [] } : journal, people, id, profile,
      'feeding', shared ? { guides: guides.library().guides } : null, { date: today(), time });
  },
  'journal-care': ({ id, kind }) => editCareNote({ ...journal, sharedProfiles: sharedCare.profiles }, state.people, id, journalCarePerson, kind),
  'shared-care-edit': ({ id }) => {
    const row = id ? sharedCare.rows[id] : null;
    if (id && !row?.own) return;
    const people = state.people.filter(({ id }) => sharedCare.profiles.includes(id));
    if (!people.length) return;
    editCareNote({ careNotes: row ? [{ ...row.value, id }] : [] }, people, id, journalCarePerson, 'feeding',
      { draft: { date: today() }, guides: guides.library().guides });
  },
  'shared-care-copy': ({ id }) => {
    const entry = journal.careNotes.find((note) => note.id === id);
    if (!entry || !sharedCare.profiles.includes(entry.person)) return;
    editCareNote({ careNotes: [] }, state.people.filter(({ id }) => sharedCare.profiles.includes(id)),
      '', entry.person, entry.kind, { draft: entry });
  },
  'shared-care-remove': ({ id }) => confirmSheet('Delete shared care note?', 'This removes the note from caregivers’ phones when they next sync.',
    'shared-care-confirm-remove', 'Delete note', id),
  'shared-care-confirm-remove': async ({ id }) => {
    await storeSharedCare((current) => queueCareNote(current, {}, id, true));
    dialog.close();
    scheduleCareSync();
  },
  'shared-care-resolve': async ({ id, keep }) => {
    await storeSharedCare((current) => resolveCareSync(current, id, keep === 'yes'));
    scheduleCareSync();
  },
  'shared-care-sync': async () => {
    if (!navigator.onLine) return toast('Connect to sync the care log.');
    await syncSharedCare();
    if (!careError) toast('Care log synced');
  },
  'shared-care-access': async () => {
    try { await showCareSharing(); }
    catch (error) { if (dialog.querySelector('[data-care-sharing]')) dialog.close(); throw error; }
  },
  'shared-care-grant': async ({ profile, user, grant }) => {
    const key = workspace;
    await rpc('bloom_care_journal_grant', { p_profile: profile, p_user: user, p_granted: grant === 'true' },
      key.slice('family:'.length));
    if (workspace !== key) return;
    scheduleCareSync();
    if (dialog.open && dialog.querySelector('[data-care-sharing]')) await showCareSharing(profile);
  },
  'journal-remove-care': ({ id }) => confirmSheet('Delete care note?', 'This removes the note from this browser.',
    'journal-confirm-remove-care', 'Delete note', id),
  'journal-confirm-remove-care': async ({ id }) => {
    await storeJournal((current) => ({ ...current, careNotes: (current.careNotes ?? []).filter((note) => note.id !== id) }));
    if (dialog.open) dialog.close();
    toast('Care note deleted');
  },
  'journal-delete-day': ({ date }) => confirmSheet('Delete this daily log?', 'This removes the selected day from this browser.', 'journal-confirm-day', 'Delete log', date),
  'journal-confirm-day': async ({ id }) => {
    await storeJournal((current) => { delete current.days[id]; return current; });
    dialog.close();
    toast('Daily log deleted');
  },
  'journal-session': ({ operation }) => storeJournal((current) => journalAction(current, operation)),
  'journal-remove': ({ group, index, start }) => confirmSheet('Delete this session?', 'This removes the selected recording from this browser.', 'journal-delete-session', 'Delete session', [group, index, start].join(':')),
  'journal-delete-session': async ({ id }) => {
    const [group, index, start] = id.split(':');
    if (!['kickSessions','contractions'].includes(group)) return;
    await storeJournal((current) => {
      if (current[group][index]?.start === Number(start)) current[group].splice(Number(index), 1);
      return current;
    });
    dialog.close();
  },
  'journal-export': () => showJournalFile(false),
  'journal-import': () => showJournalFile(true),
  'journal-restore': async () => {
    if (!journalRestore || journalRestore.key !== journalKey()) return;
    await storeJournal(() => journalRestore.value);
    dialog.close();
    toast('Journal restored on this browser');
  },
  edit: ({ id }) => { const row = state.rows[id]; if (row && !row.deleted) itemSheet({ ...state, library: guides.library() }, row, row.kind, today()); },
  'manage-categories': () => { moneySection = 'labels'; moneyList = 'money_category'; moneyListSearch = ''; visit('money'); },
  'shopping-new-template': () => templateSheet(state, null),
  'shopping-edit-template': ({ id }) => { const row = state.rows[id]; if (isShoppingTemplate(row)) templateSheet(state, row); },
  'shopping-add-line': () => addTemplateLine(state),
  'shopping-remove-line': ({ index }) => removeTemplateLine(Number(index)),
  'shopping-delete-template': ({ id }) => {
    const row = state.rows[id];
    if (isShoppingTemplate(row)) confirmSheet('Delete template?',
      'Remove “' + row.value.title + '” from Shopping templates.', 'delete', 'Delete template', id);
  },
  'shopping-use-template': async ({ id }) => {
    const shared = isShared();
    let count = 0;
    await store((current) => {
      const template = current.rows[id];
      if (!isShoppingTemplate(template)) throw new Error('This shopping template is no longer available.');
      const bundleId = crypto.randomUUID();
      const bundleName = template.value.title;
      count = template.value.templateItems.length;
      for (const entry of template.value.templateItems) {
        const value = validateItem('grocery', { ...entry, bundleId, bundleName }, current.people);
        editRecord(current, crypto.randomUUID(), 'grocery', value, false, shared);
      }
      return current;
    });
    if (shared) scheduleSync();
    toast(count === 1 ? 'Added one item from the template' : 'Added ' + count + ' items from the template');
  },
  toggle: ({ id, date, person, slot }) => toggle(id, date, person, slot),
  'ask-delete': () => {
    const row = state.rows[dialog.querySelector('#item-form').dataset.id];
    const calendar = row.kind === 'reminder' && row.value.offline ? ' Connected calendars update after refresh.' : '';
    confirmSheet('Delete item?', 'Remove “' + row.value.title + '” from Bloom.' + calendar, 'delete', 'Delete item', row.id);
  },
  delete: async ({ id }) => {
    const row = state.rows[id];
    await persist(id, row.kind, row.value, true);
    dialog.close();
    toast('Item deleted');
  },
  undo: () => { if (undoEdit) return undoEdit(); },
  signin: () => { if (dialog.open) dialog.close(); },
  'family-admin': () => showFamilyAdmin(),
  'unlock-admin': () => adminCodeSheet('unlock', workspace.slice('family:'.length)),
  'set-admin-code': () => adminCodeSheet('set', workspace.slice('family:'.length)),
  'set-other-admin-code': ({ id }) => {
    const account = familyAdminData?.accounts?.find((member) => member.id === id && member.admin);
    if (account) adminCodeSheet('set', id, account.email);
  },
  'lock-admin': async () => {
    if (Object.keys(adminPrivateCache.outbox).length) {
      if (navigator.onLine) await sync(true);
      if (Object.keys(adminPrivateCache.outbox).length) throw new Error('Sync pending private changes before locking admin tools.');
    }
    await lockAdmin();
  },
  'proof-location': async () => {
    const form = dialog.querySelector('#task-proof-form');
    if (!form) return;
    const message = form.querySelector('[data-proof-location]');
    message.textContent = 'Finding your current location…';
    try {
      const position = await currentProofLocation();
      if (!form.isConnected) return;
      proofLocation = position;
      message.textContent = 'Location captured · accuracy ' + Math.round(position.coords.accuracy) + ' m';
    } catch (error) { if (form.isConnected) message.textContent = error.message; }
  },
  'proof-retry': async () => {
    if (!navigator.onLine) throw new Error('Connect to upload pending evidence.');
    if (dialog.open) dialog.close();
    await sync(true);
    await flushTaskProofs();
  },
  'proof-cancel': async ({ occurrence, id }) => {
    if (proofFlushing) throw new Error('Wait for the upload to finish.');
    await removeProof(workspace, occurrence, id);
    if (dialog.open) dialog.close();
    toast('Pending evidence discarded');
  },
  'proof-list': async ({ id }) => {
    const key = workspace;
    const row = state.rows[id];
    if (!row || row.deleted || !navigator.onLine || !isShared()) throw new Error('Connect to view shared task evidence.');
    const records = await rpc('bloom_task_evidence', { p_record: id }, key.slice('family:'.length));
    if (key === workspace) evidenceListSheet(row, records);
  },
  'ref-add-link': (_, button) => {
    const form = button.form;
    const refs = readFormRefs(form);
    if (refs.length >= MAX_REFS) throw new Error('Add up to ' + MAX_REFS + ' references.');
    const url = normalizeLink(form.elements.refUrl.value);
    const label = form.elements.refLabel.value.trim();
    writeFormRefs(form, [...refs, { type: 'link', url, ...(label ? { label } : {}) }]);
    form.elements.refUrl.value = '';
    form.elements.refLabel.value = '';
  },
  'ref-remove': ({ index }, button) => {
    const form = button.form;
    writeFormRefs(form, readFormRefs(form).filter((_, position) => position !== Number(index)));
  },
  'ref-sheet': ({ id }) => {
    const row = state.rows[id];
    if (!row?.value.refs?.length) return;
    openSheet(t('References') + ' · ' + row.value.title, referenceSheetBody(id, row.value.refs));
  },
  'ref-open': async ({ id, ref }) => {
    const key = workspace;
    if (!navigator.onLine || !isShared()) throw new Error('Connect to open shared photos and videos.');
    const file = await familyDriveRequest('reference-preview', key.slice('family:'.length), { record: id, id: ref });
    if (workspace === key && dialog.open) showProofFile(file, t('Reference'));
  },
  'proof-preview': async ({ task, id }) => {
    const key = workspace;
    const file = await familyDriveRequest('evidence-preview', key.slice('family:'.length), { record: task, id });
    if (workspace === key && dialog.open) showProofFile(file);
  },
  'confirm-family-admin': ({ id, grant }) => {
    const account = familyAdminData?.accounts?.find((member) => member.id === id);
    if (!account || account.primary) return;
    if (grant === 'true') return adminCodeSheet('grant', id, account.email);
    confirmSheet(grant === 'true' ? 'Make this person an admin?' : 'Remove admin access?',
      account.email, grant === 'true' ? 'grant-family-admin' : 'revoke-family-admin',
      grant === 'true' ? 'Make admin' : 'Remove admin', id);
  },
  'grant-family-admin': ({ id }) => changeFamilyAdmin(id, true),
  'revoke-family-admin': ({ id }) => changeFamilyAdmin(id, false),
  'family-tree': () => showFamilyTree(),
  'device-profiles': () => deviceProfilesSheet(state.people, preferredProfiles),
  'family-edit-link': ({ from, to, type }) => {
    const form = dialog.querySelector('#family-relationship-form');
    if (!form) return;
    form.elements.from.value = from;
    form.elements.to.value = to;
    form.elements.type.value = type;
    form.elements.type.focus();
  },
  'family-unlink': async ({ from, to }, button) => {
    await writeRelationship(from, to, null, button);
  },
  'rename-family-profile': ({ id }) => {
    if (!familyAdminData) return;
    familyAdminSheet(familyAdminData, { editId: id, link: familyInviteLink });
  },
  'edit-family-place': ({ id }) => {
    if (familyAdminData) familyAdminSheet(familyAdminData, { editPlace: id, link: familyInviteLink });
  },
  'assign-family-place': ({ id }) => {
    const profile = familyAdminData?.people.find((person) => person.id === id);
    if (profile) profilePlaceSheet(familyAdminData, profile);
  },
  'copy-family-invite': async () => {
    if (!familyInviteLink) return;
    await navigator.clipboard.writeText(familyInviteLink);
    toast('Invitation link copied');
  },
  'revoke-family-invite': async ({ id }) => {
    await rpc('bloom_family_revoke_invite', { p_id: id });
    await showFamilyAdmin();
    toast('Invitation revoked');
  },
  'forgot-password': () => requestPasswordSheet(),
  refresh: async () => {
    if (!navigator.onLine) return toast('You’re offline. Your changes are saved.');
    await sync(true);
    toast(syncError || 'Sync complete');
  },
  'ask-signout': () => {
    const copy = pending() ? 'This removes pending edits from the device. Export a backup or sync first to keep them.'
      : 'Remove the cached shared workspace from this device.';
    confirmSheet('Sign out?', copy, 'signout', 'Sign out');
  },
  signout: signOut,
  'start-local': () => confirmSheet('Start over?', 'Replace the sample household with an empty planner on this device.', 'empty-local', 'Start empty'),
  'empty-local': async () => {
    await settings({ example: false });
    await store(() => emptyHousehold());
    dialog.close();
  },
  calendar: () => showCalendar(),
  'enable-browser-push': async () => {
    const setup = pushSetup;
    if (!setup || !dialog.contains(setup.form)) return;
    const profiles = new FormData(setup.form).getAll('calendar-profiles');
    if (!profiles.length) throw new Error('Choose at least one profile.');
    try { await enableBrowserPush(setup, profiles, setup.user); }
    catch (error) {
      if (error.name === 'NotAllowedError') throw new Error('Allow notifications for Bloom in your phone settings.');
      throw error;
    }
    if (dialog.open && dialog.contains(setup.form)) await showCalendar(feedSecret);
  },
  'disable-browser-push': async () => {
    const setup = pushSetup;
    if (!setup || !dialog.contains(setup.form)) return;
    await disableBrowserPush(setup.subscription, setup.user);
    if (dialog.open && dialog.contains(setup.form)) await showCalendar(feedSecret);
  },
  'calendar-test-passed': async () => {
    const key = workspace;
    await update('calendar-tested:' + key, () => Date.now());
    if (key === workspace) await showCalendar(feedSecret);
  },
  'copy-feed': async () => { if (feedSecret) { await navigator.clipboard.writeText(feedSecret); toast('Calendar link copied'); } },
  'copy-alarm-feed': async () => {
    if (!feedSecret) return;
    await navigator.clipboard.writeText(alarmFeedUrl(feedSecret, location.origin));
    toast('Alarm pilot link copied');
  },
  'alarm-device': ({ id }) => {
    const feed = calendarFeeds.find((item) => item.id === id && item.delivery === 'android');
    if (feed) alarmDeviceSheet(feed);
  },
  'test-web-notification': async () => {
    if (typeof Notification === 'undefined' || typeof navigator.serviceWorker?.getRegistration !== 'function') {
      throw new Error('This browser does not offer Bloom notifications here. On iPhone, open Bloom from the Home Screen.');
    }
    if (await Notification.requestPermission() !== 'granted') {
      throw new Error('Allow notifications for Bloom in your device settings and try again.');
    }
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) throw new Error('Reload Bloom to finish installing this feature on your device.');
    await registration.showNotification('Bloom test notification', { tag: 'bloom-test', icon: '/icons/bloom-192.png' });
    toast('Test sent');
  },
  'revoke-feed': async ({ id }) => {
    await rpc('bloom_web_revoke_calendar', { p_id: id });
    await showCalendar();
    toast('Calendar link revoked');
  },
  backup: () => backupSheet(false),
  restore: () => backupSheet(true),
  'apply-restore': async () => {
    if (isShared() || !restored) return;
    await settings({ example: false });
    await store(() => restored);
    restored = null;
    selection = 'all';
    dialog.close();
    paint();
    toast('Backup restored on this device');
  },
  conflicts: () => conflictsSheet(state),
  'keep-local': ({ id }) => resolve(id, true),
  'use-remote': ({ id }) => resolve(id, false),
};

async function resolve(id, keep) {
  await store((current) => resolveConflict(current, id, keep));
  conflictsSheet(state);
  scheduleSync();
}

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-act]');
  if (!button || button.disabled) return;
  const action = actions[button.dataset.act];
  if (!action) return;
  if (!dialog.open) restoreFocus = { ...button.dataset };
  button.disabled = true;
  try { await action(button.dataset, button); }
  catch (error) { toast(error.message || 'Bloom could not finish that action.'); }
  finally { button.disabled = false; }
});

dialog.addEventListener('close', () => {
  // Clearing the closed sheet keeps it out of the DOM on a shared browser.
  if (dialog.querySelector(protectedHealthSheet + ', ' + protectedCareSheet)) dialog.replaceChildren();
  if (isShared() && sharedCare.library?.pending.length) scheduleCareSync();
  if (dialog.querySelector(protectedFinanceSheet + ', [data-receipt-preview]')) dialog.replaceChildren();
  positions = [];
  monthlyBalances = [];
  receiptFile = null;
  receiptContext = null;
  readyAttachment = null;
  driveUpload = null;
  driveDownload = null;
  driveContext = null;
  driveListing = null;
  selectedReview = null;
  feedSecret = null;
  pushSetup = null;
  familyInviteLink = null;
  familyAdminData = null;
  if (recoveryUserId) {
    const canceledUserId = recoveryUserId;
    recoveryUserId = null;
    supabase().then(async (client) => {
      const { data: { session } } = await client.auth.getSession();
      if (session?.user?.id === canceledUserId) await client.auth.signOut({ scope: 'local' });
    }).catch(() => {});
  }
  restored = null;
  journalRestore = null;
  clearArchiveFile();
  if (!restoreFocus) return;
  const match = Array.from(app.querySelectorAll('button[data-act]')).find((button) =>
    button.getClientRects().length && Object.entries(restoreFocus).every(([key, value]) => button.dataset[key] === value));
  match?.focus();
});

document.addEventListener('invalid', (event) => {
  if (!['meal-form', 'money-form'].includes(event.target.form?.id)) return;
  for (let details = event.target.closest('details'); details; details = details.parentElement.closest('details')) {
    details.open = true;
  }
}, true);

document.addEventListener('input', (event) => {
  if (event.target.id !== 'money-list-search') return;
  moneyListSearch = event.target.value;
  filterMoneyLists(document.getElementById('manage-money-lists'), moneyListSearch);
});

document.addEventListener('change', async (event) => {
  if (event.target.name === 'linkedGuide') {
    const chosen = guides.library().guides.find((doc) => doc.id === event.target.value);
    const gate = event.target.form.querySelector('[data-mandatory]');
    gate.hidden = !chosen || Boolean(chosen.profile);
    gate.querySelector('input').checked = Boolean(chosen && guides.library().links.find((l) =>
      l.item === event.target.form.dataset.id && l.id === chosen.id)?.required);
  }
  if (event.target.form?.id === 'guide-edit-form' && event.target.name === 'profile') {
    event.target.form.querySelector('[data-quick-care]').hidden = !event.target.value;
  }
  if (event.target.form?.dataset.feeding === 'true') refreshFeedFields(event.target.form);
  if (event.target.form?.id === 'journal-care-form') {
    if (event.target.name === 'startGuide' && event.target.checked) {
      for (const other of event.target.form.querySelectorAll('input[name="startGuide"]')) {
        if (other !== event.target) other.checked = false;
      }
    }
    updateCarePins(event.target.form);
  }
  if (event.target.id === 'shared-feeding-profile') {
    journalCarePerson = event.target.value;
    paint();
    document.querySelector('#shared-feeding-profile')?.focus();
    return;
  }
  if (event.target.id === 'care-sharing-profile') {
    try { await showCareSharing(event.target.value); }
    catch (error) { if (dialog.querySelector('[data-care-sharing]')) dialog.close(); toast(error.message); }
    return;
  }
  if (event.target.id === 'journal-care-person') {
    journalCarePerson = event.target.value;
    paint();
    document.querySelector('#journal-care-person')?.focus();
    return;
  }
  if (event.target.matches?.('[data-ref-file]')) {
    await uploadReference(event.target);
    return;
  }
  if (event.target.id === 'finance-month') {
    const month = event.target.value;
    if (isFinanceMonth(month) && month <= today().slice(0, 7)) await showFinanceMonth(month);
    return;
  }
  if (event.target.form?.id === 'alarm-device-form') updateAlarmDeviceFields(event.target.form);
  if (event.target.form?.id === 'meal-form') {
    const { form, name } = event.target;
    if (['repeat', 'meal-day'].includes(name)) updateMealSchedule(form);
    if (name === 'mealType' && Object.hasOwn(form.dataset, 'suggestTime')) updateSuggestedMealTimes(form);
  }
  if (event.target.name === 'mode' && event.target.form?.id === 'money-form') {
    const form = event.target.form;
    if (form.dataset.kind === 'payment_method') {
      form.querySelector('[data-bank-account-type]').hidden = event.target.value !== 'bank_transfer';
      form.querySelector('[data-bank-account-link]').hidden = event.target.value !== 'debit_card';
    }
    const field = event.target.form.querySelector('[data-payment-method]');
    if (field) {
      const mode = event.target.value;
      const select = field.querySelector('select');
      const method = state.rows[select.value]?.value.mode;
      const group = paymentGroup(mode);
      select.innerHTML = paymentOptions(state, mode, !group || group === paymentGroup(method) ? select.value : '');
      field.querySelector('span').textContent = t(paymentGroups[group] ?? 'Payment method');
      field.hidden = select.disabled = mode === 'cash';
      if (mode === 'cash') select.value = '';
    }
  }
  if (event.target.form?.id === 'money-form' && event.target.name === 'credit') {
    event.target.form.querySelector('[data-credit-fields]').hidden = !event.target.checked;
    event.target.form.querySelector('[data-expense-date]').textContent = t(event.target.checked ? 'Purchase date' : 'Paid on');
  }
  if (event.target.form?.id === 'money-form' && event.target.name === 'paybackEnabled') {
    const fields = event.target.form.querySelector('[data-payback-fields]');
    fields.hidden = fields.disabled = !event.target.checked;
  }
  if (event.target.form?.id === 'money-form' && event.target.name === 'repeat') {
    const form = event.target.form;
    const usageBased = event.target.value === 'as_needed';
    form.querySelector('[data-subscription-amount]').textContent = t(usageBased ? 'Typical amount (optional)' : 'Amount (₹)');
    form.querySelector('[data-subscription-date]').hidden = form.elements.date.disabled = usageBased;
    form.elements.amount.required = form.elements.date.required = !usageBased;
  }
  if (event.target.matches('.money-tags input[name="tags"]')) {
    const picker = event.target.closest('.money-tag-picker');
    const count = picker.querySelectorAll('input[name="tags"]:checked').length;
    picker.querySelector('[data-money-tag-count]').textContent = count ? count + ' ' + t('selected') : '';
  }
  if (event.target.id === 'timeline-date' && validDate(event.target.value)) {
    timelineDate = event.target.value;
    paint();
    document.getElementById('timeline-date')?.focus();
  }
  if (event.target.name === 'calendar-profiles' && event.target.form) event.target.form.dataset.profilesTouched = 'true';
  if (event.target.name === 'calendar-profiles' && event.target.checked) {
    const list = Array.from(event.target.form.querySelectorAll('input[name="calendar-profiles"]'));
    if (event.target.value === ANYONE) list.filter(({ value }) => value !== ANYONE).forEach((box) => { box.checked = false; });
    else list.find(({ value }) => value === ANYONE).checked = false;
  }
  if (event.target.id === 'meal-view-person') {
    mealPerson = event.target.value;
    paint();
    document.getElementById('meal-view-person')?.focus();
  }
  if (event.target.id?.startsWith('money-report-')) {
    const { id, value, validity, checked, dataset } = event.target;
    if (id === 'money-report-period') reportPeriod = value;
    else if (id === 'money-report-date' && (!value || validity?.valid)) {
      if (reportPeriod === 'custom') reportStart = value;
      else reportDate = value;
    } else if (id === 'money-report-end' && (!value || validity?.valid)) reportEnd = value;
    else if (dataset.reportFilter) {
      const key = dataset.reportFilter;
      const selected = new Set(reportFilters[key]);
      if (checked) selected.add(value);
      else selected.delete(value);
      reportFilters = { ...reportFilters, [key]: [...selected] };
    } else return;
    paint();
    document.getElementById(id)?.focus();
  }
  if (event.target.id === 'money-month' || event.target.id === 'money-tag-filter') {
    if (event.target.id === 'money-month') moneyMonth = event.target.value;
    else moneyTag = event.target.value;
    paint();
    document.getElementById(event.target.id)?.focus();
  }
  if (event.target.id === 'person-select') { selection = event.target.value; paint(); document.querySelector('#person-select')?.focus(); }
  if (event.target.id === 'place-select') { selectedPlace = event.target.value; paint(); document.querySelector('#place-select')?.focus(); }
  if (event.target.id === 'theme-select') {
    const selected = event.target.value;
    prefs = { ...prefs, theme: selected };
    theme();
    await settings({ theme: selected });
  }
  if (['language-select', 'signin-language'].includes(event.target.id)) {
    await settings({ language: event.target.value });
    paint();
    if (dialog.open) showSettings();
  }
  if (event.target.name === 'medicationPhoto' && event.target.form?.id === 'item-form') {
    delete event.target.form.dataset.medicationPhotoId;
  }
  if (event.target.form?.id === 'item-form' && ['kind', 'reminderType', 'repeat', 'private', 'time', 'timeMode', 'phoneAlert', 'alarmSpeech', 'evidence'].includes(event.target.name)) {
    if (event.target.name === 'kind') {
      const time = event.target.form.elements.time;
      if (event.target.value === 'reminder' && !time.value) time.value = '19:00';
      else if (event.target.value !== 'reminder' && time.value === '19:00') time.value = '';
    }
    updateItemFields(today());
  }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.id) return;
  event.preventDefault();
  const submit = event.submitter;
  if (submit?.disabled) return;
  if (submit) submit.disabled = true;
  const formData = new FormData(form);
  const values = Object.fromEntries(formData);
  try {
    if (['guide-edit-form','guide-skip-form'].includes(form.id)) {
      await guides.submit(form, values);
      return;
    }
    if (form.id === 'routine-save-form') {
      const selected = formData.getAll('task').map((id) => ({ id, offset: Number(formData.get('offset-' + id)) }));
      const shared = isShared();
      await store((current) => {
        const row = captureRoutine(current, values.title, selected);
        return editRecord(current, row.id, row.kind, row.value, false, shared);
      });
      if (shared) scheduleSync();
      dialog.close();
      toast('Routine saved');
    }
    if (form.id === 'routine-apply-form') {
      const key = workspace;
      const plans = await buildRoutine(state, form.dataset.id, values.date);
      if (workspace !== key) return;
      const shared = isShared();
      let added = 0;
      await store((current) => {
        const entries = availableRoutineTasks(current, plans);
        added = entries.length;
        for (const row of entries) editRecord(current, row.id, row.kind, row.value, false, shared);
        return current;
      });
      if (added && shared) scheduleSync();
      dialog.close();
      tab = 'plan';
      planDate = values.date;
      history.replaceState(null, '', '#plan');
      paint();
      toast(added ? 'Added ' + added + (added === 1 ? ' task' : ' tasks') : 'Routine already applied');
    }
    if (form.id === 'task-proof-form') {
      const key = workspace;
      const { id, date, person, slot, occurrence } = form.dataset;
      const row = state.rows[id];
      if (!isShared() || !row || row.deleted) throw new Error('This task is unavailable.');
      const file = row.value.evidence === 'photo' && values.file?.size ? await preparePhoto(values.file) : values.file;
      const entry = proofEntry(id, occurrence, row.value, file, proofLocation);
      await enqueueProof(key, { ...entry, date, person, slot });
      proofLocation = null;
      if (workspace === key && dialog.open) dialog.close();
      toast('Evidence saved on this phone');
      if (navigator.onLine) { await sync(true); await flushTaskProofs(); }
      return;
    }
    if (form.id === 'admin-code-form') {
      const user = workspace.slice('family:'.length);
      const { mode, id } = form.dataset;
      form.elements.code.value = '';
      if (form.elements.confirm) form.elements.confirm.value = '';
      if (mode === 'unlock') {
        const grant = await rpc('bloom_admin_unlock', { p_code: values.code }, user);
        if (!grant.ok) throw new Error(grant.blocked
          ? 'Too many attempts. Try again after ' + new Date(grant.until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + '.'
          : 'Check the admin code.');
        if (workspace !== 'family:' + user) return;
        adminEpoch++;
        setAdminGrant(user, grant.token, grant.expires);
        clearTimeout(adminTimer);
        adminTimer = setTimeout(() => void lockAdmin(), Math.max(0, Date.parse(grant.expires) - Date.now()));
        await loadAdminAccess();
        reviewChecked = 0;
        await loadMonthlyReviews(true);
        showSettings();
        scheduleSync(0);
      } else {
        if (values.code !== values.confirm) throw new Error('The admin codes must match.');
        if (id === user && Object.values(state.rows).some((row) => row.private && !row.ownPrivate && state.outbox[row.id])) {
          await sync(true);
          if (Object.values(state.rows).some((row) => row.private && !row.ownPrivate && state.outbox[row.id])) {
            throw new Error('Sync pending private changes before changing the admin code.');
          }
        }
        await rpc(mode === 'grant' ? 'bloom_family_grant_admin' : 'bloom_admin_set_code', { p_user: id, p_code: values.code }, user);
        if (id === user) {
          adminAccess = { admin: true, configured: true, unlocked: false };
          await lockAdmin(false);
          showSettings();
        } else await showFamilyAdmin();
        toast('Admin code saved');
      }
      return;
    }
    if (form.id === 'attachment-form') {
      const reading = form.dataset.reading === 'true';
      const file = reading ? await decryptAttachment(values.file, values.password)
        : await encryptAttachment(values.photo?.size ? values.photo : values.file, values.title, values.password, today());
      if (dialog.open && form.isConnected) attachmentReady(file, !reading);
    }
    if (form.id === 'finance-form') {
      const { kind, id, revision } = form.dataset;
      await writeFinance('bloom_money_save_position', { p_id: id || crypto.randomUUID(), p_kind: kind,
        p_value: positionValue(kind, values), p_revision: Number(revision) });
    }
    if (form.id === 'finance-pay-form') {
      await writeFinance('bloom_money_pay_debt', { p_id: form.dataset.id, p_revision: Number(form.dataset.revision),
        p_amount: parseAmount(values.amount), p_date: values.date, p_next_due: values.due || null });
    }
    if (form.id === 'finance-month-form') {
      const { source, month, revision } = form.dataset;
      await writeFinance('bloom_money_save_month_balance', { p_source: source, p_month: month + '-01',
        p_value: monthBalanceValue(values, source), p_revision: Number(revision) }, () => showFinanceMonth(month));
    }
    if (form.id === 'finance-transfer-form') {
      const transfer = transferValue(state, values);
      if (transfer.date > today()) throw new Error('Choose a transfer date on or before today.');
      await writeFinance('bloom_money_add_transfer', { p_id: form.dataset.id, p_source: transfer.source,
        p_destination: transfer.destination, p_date: transfer.date, p_amount: transfer.amountPaise, p_note: transfer.note },
      () => showFinanceMonth(transfer.date.slice(0, 7)));
    }
    if (form.id === 'money-payback-form') {
      if (!validDate(values.date) || values.date > today()) throw new Error('Choose a repayment date on or before today.');
      const payment = { id: crypto.randomUUID(), date: values.date, amountPaise: parseAmount(values.amount) };
      await updateRepayments(form.dataset.id, (payments, current) => [...payments, { ...payment, ...repaymentDestination(current, values.destination) }]);
      toast('Repayment saved');
    }
    if (form.hasAttribute('data-repayment-destination')) {
      await updateRepayments(form.dataset.id, (payments, current) => {
        if (!payments.some(({ id }) => id === form.dataset.payment)) throw new Error('This repayment is unavailable.');
        return payments.map((payment) => payment.id === form.dataset.payment
          ? { id: payment.id, date: payment.date, amountPaise: payment.amountPaise,
            ...repaymentDestination(current, values.destination, payment) } : payment);
      });
      toast('Receiving account saved');
    }
    if (form.id === 'receipt-drive-form') {
      const context = receiptContext;
      const sheet = dialog.firstElementChild;
      if (!activeReceipt(context, sheet) || context.record !== form.dataset.id) return;
      const row = expenseReceiptRow(context.record);
      const file = prepareDriveReceipt(row, values.photo?.size ? values.photo : values.file);
      const link = await driveOperation(context, 'receipt-upload', { record: row.id, file },
        (token) => uploadDriveReceipt(token, context.folderId, row.id, file));
      if (!activeReceipt(context, sheet)) return;
      context.files = [link, ...(context.files ?? [])];
      showReceiptLinks(context);
      toast('Receipt uploaded and linked');
    }
    if (form.id === 'receipt-export-form' || form.id === 'receipt-open-form') {
      const key = workspace;
      const exporting = form.id === 'receipt-export-form';
      const row = state.rows[form.dataset.id];
      if (exporting && (!row || row.deleted || row.kind !== 'spend')) throw new Error('This transaction is unavailable.');
      const result = exporting ? { file: await encryptReceipt(row, values.photo?.size ? values.photo : values.file, values.password) }
        : await decryptReceipt(values.file, values.password);
      if (key === workspace && dialog.open && dialog.contains(form)) {
        receiptFile = result.file;
        if (exporting) receiptDownloadSheet(receiptFile, true, result.title, driveConfigured && reviewInbox.owner);
        else await renderReceiptPreview(receiptPreviewSheet(receiptFile.name, false), receiptFile);
      }
    }
    if (form.id === 'meal-save-week-form') {
      const shared = isShared();
      await store((current) => {
        const entries = captureMealWeek(current, form.dataset.week, values.title, values.person, values.place);
        for (const entry of entries) editRecord(current, entry.id, entry.kind, entry.value, false, shared);
        return current;
      });
      if (shared) scheduleSync();
      dialog.close();
      toast('Weekly menu saved');
    }
    if (form.id === 'meal-apply-week-form') {
      const key = workspace;
      const shared = isShared();
      const plans = await mealWeekPlans(state, form.dataset.menu, values.week, values.person, values.place);
      if (workspace !== key) return;
      let added = 0;
      await store((current) => {
        const entries = availableWeekPlans(current, plans, values.overlap);
        added = entries.length;
        for (const entry of entries) editRecord(current, entry.id, entry.kind, entry.value, false, shared);
        return current;
      });
      if (added && shared) scheduleSync();
      dialog.close();
      mealWeek = mealWeekStart(values.week);
      mealDate = mealWeek;
      mealPerson = values.person === ANYONE ? '' : values.person;
      selectedPlace = values.place || '';
      paint();
      toast(added ? 'Added ' + added + (added === 1 ? ' meal' : ' meals') : 'No new meals needed');
    }
    if (form.id === 'meal-form') {
      const { id, kind, value } = mealFormEntry(state, form, formData);
      if (kind === 'meal_plan' && tab === 'meals' && (!form.dataset.id || !mealOn(value, mealDate || today()))) {
        mealDate = Array.from({ length: 7 }, (_, offset) => dateOffset(value.date, offset)).find((date) => mealOn(value, date)) ?? value.date;
        mealWeek = mealDate;
      }
      await persist(id, kind, value);
      dialog.close();
      toast(isShared() && !navigator.onLine ? 'Meal saved on this phone' : 'Saved in Meals');
    }
    if (form.id === 'health-details-form') {
      await writeHealth('bloom_health_save_details', { p_profile: form.dataset.profile,
        p_revision: Number(form.dataset.revision), p_value: healthDetailsFromForm(values, today()) });
    }
    if (form.id === 'health-measurement-form') {
      await writeHealth('bloom_health_save_measurement', { p_profile: form.dataset.profile,
        p_revision: Number(form.dataset.revision), p_date: form.dataset.date || values.date, p_value: healthMeasurementsFromForm(values) });
    }
    if (form.id === 'health-caregiver-form') {
      await writeHealth('bloom_health_grant_caregiver', { p_profile: form.dataset.profile, p_email: values.email.trim() });
    }
    if (form.id === 'journal-log-form') {
      await storeJournal((current) => saveJournalDay(current, values, form.dataset.initial));
      dialog.close();
      toast('Daily log saved on this browser');
    }
    if (form.id === 'journal-care-form') {
      if (form.dataset.feeding === 'true') values.feeding = { ...values };
      if (form.dataset.shared === 'true') {
        const key = workspace;
        const noteId = form.dataset.id || crypto.randomUUID();
        await storeSharedCare((current) => queueCareNote(current, values, form.dataset.id, false, noteId));
        if (workspace !== key || !dialog.contains(form)) return;
        if (values.startGuide && guides.library().guides.some((doc) =>
          doc.id === values.startGuide && doc.profile === values.person && doc.category === values.kind)) {
          await guides.open({ id: values.startGuide, instance: 'care:' + noteId });
        } else if (dialog.open) dialog.close();
        toast(values.feeding ? 'Feeding record saved on this phone' : 'Care note saved on this phone');
        scheduleCareSync();
        return;
      }
      if (values.feeding) journalCarePerson = values.person;
      await storeJournal((current) => saveCareNote(current, values, state.people, form.dataset.id));
      if (dialog.open) dialog.close();
      toast('Care note saved on this browser');
    }
    if (form.id === 'journal-export-form') {
      await exportJournal(journal, values.password, today());
      dialog.close();
      toast('Encrypted journal downloaded');
    }
    if (form.id === 'journal-import-form') {
      const key = journalKey();
      const value = await importJournal(values.file, values.password);
      if (key === journalKey() && dialog.open && dialog.contains(form)) {
        journalRestore = { key, value };
        previewJournalRestore(value);
      }
    }
    if (form.id === 'archive-export-form' && isShared()) {
      const done = await exportArchive(form, values.password, today());
      if (done) { dialog.close(); toast('Encrypted Android history downloaded'); }
    }
    if (form.id === 'archive-import-form') await readArchiveFile(form, values.file, values.password);
    if (form.id === 'item-form' || form.id === 'quick-add') {
      const key = workspace;
      const type = form.id === 'quick-add' ? 'grocery' : values.kind || form.dataset.kind;
      const kind = type === 'exercise' ? 'task' : type;
      const id = form.dataset.id || crypto.randomUUID();
      const days = formData.getAll('days').map(Number);
      const prior = state.rows[id]?.value;
      const shopping = kind === 'grocery' && form.id === 'item-form'
        ? { checked: values.purchased === 'on', costPaise: parseCostPaise(values['purchase-cost']),
          bundleId: prior?.bundleId, bundleName: prior?.bundleName,
          tags: formData.getAll('tags'), paymentMethod: values.paymentMethod }
        : {};
      const privateItem = kind !== 'grocery' && values.private === 'on';
      const phoneAlert = form.elements.phoneAlert && !form.elements.phoneAlert.disabled ? values.phoneAlert === 'on' : undefined;
      const times = kind === 'reminder' && values.timeMode === 'multiple'
        ? [values.time, ...values.timeList.split(',').map((time) => time.trim()).filter(Boolean)] : undefined;
      const value = validateItem(kind, { ...values, ...shopping, days, times, activity: type === 'exercise' ? 'exercise' : null,
        appointment: values.reminderType === 'appointment' ? { with: values.appointmentWith, venue: values.appointmentVenue,
          guests: values.appointmentGuests, attendees: formData.getAll('appointmentAttendees') } : undefined,
        evidenceGps: values.evidenceGps === 'on', refs: form.id === 'item-form' ? pendingFormRefs(form) : undefined,
        phoneAlert, offline: !privateItem && !state.rows[id]?.private && values.offline === 'on' }, state.people, state.places);
      if (value.offline && (!value.end || value.end >= today()) && (value.repeat !== 'once' || value.date >= today())
        && calendarSlots(state, id) >= CALENDAR_LIMIT) {
        throw new Error('Five reminders already use calendar delivery. Turn off calendar sharing for this reminder to save it.');
      }
      let photo;
      if (value.reminderType === 'medication' && values.medicationPhoto?.size) {
        if (!isShared() || !navigator.onLine) throw new Error(t('Connect to add a medication photo.'));
        if ((value.refs?.length ?? 0) >= MAX_REFS) throw new Error(t('Remove a reference before adding a photo.'));
        photo = await preparePhoto(values.medicationPhoto);
      }
      const binding = values.linkedGuide && kind !== 'grocery'
        ? guides.binding(id, values.linkedGuide, values.guideRequired === 'on') : null;
      if (binding && (privateItem || !navigator.onLine || !isShared())) throw new Error('Connect and choose a shared task or reminder to link a guide.');
      if (binding?.profile && ![binding.profile, ANYONE, 'anyone'].includes(value.person)) throw new Error('Choose a guide for this profile.');
      if (workspace !== key) return;
      await persist(id, kind, value, false, false, privateItem);
      if (binding) {
        form.dataset.id = id;
        await sync(true);
        if (workspace !== key) return;
        if (state.outbox[id] || state.conflicts[id]) throw new Error('Item saved. Wait for sync before adding the guide.');
        await guides.sync(binding);
      }
      if (photo) {
        form.dataset.id = id;
        const photoId = form.dataset.medicationPhotoId ||= crypto.randomUUID();
        try {
          await sync(true);
          if (workspace !== key) return;
          if (state.outbox[id] || state.conflicts[id]) throw new Error(t('Wait for the reminder to sync, then try again.'));
          const saved = await familyDriveRequest('reference-upload', key.slice('family:'.length), { record: id, id: photoId, file: photo });
          if (workspace !== key) return;
          if (saved.id !== photoId) throw new Error(t('Could not verify the uploaded photo.'));
          const reference = { type: 'photo', id: photoId, name: values.medicationPhoto.name.slice(0, 120) || t('Medication photo') };
          await persist(id, 'reminder', (current) => {
            const row = current.rows[id];
            if (!row || row.deleted || row.value.reminderType !== 'medication' || current.conflicts[id]) {
              throw new Error(t('This medication reminder changed. Open it again.'));
            }
            const refs = row.value.refs ?? [];
            return validateItem('reminder', { ...row.value, refs: refs.some((ref) => ref.id === photoId) ? refs : [...refs, reference] },
              current.people, current.places);
          });
        } catch (error) {
          throw new Error(t('Reminder saved. The photo could not be attached.') + ' ' + error.message);
        }
      }
      if (dialog.open) dialog.close();
      else {
        document.querySelector('#quick-add')?.reset();
        document.querySelector('#grocery-input')?.focus();
      }
      toast(photo ? t('Reminder and photo saved') : isShared() && !navigator.onLine ? 'Saved on this phone' : 'Saved');
    }
    if (form.id === 'money-form') {
      const key = workspace;
      const { kind, subscription, period, direction, shoppingSource } = form.dataset;
      const id = form.dataset.id || (subscription && period ? paymentId(subscription, period) :
        shoppingSource ? await groceryPurchaseId(shoppingSource) : crypto.randomUUID());
      if (key !== workspace || !dialog.contains(form)) return;
      const mode = values.mode || state.rows[values.paymentMethod]?.value.mode;
      const amountPaise = values.amount === undefined || (kind === 'subscription' && values.repeat === 'as_needed' && !values.amount.trim())
        ? undefined : parseAmount(values.amount);
      const payback = form.elements.paybackEnabled?.checked ? {
        name: values.paybackName, due: values.paybackDue, amountPaise: values.paybackAmount.trim() ? parseAmount(values.paybackAmount) : amountPaise,
      } : null;
      const entry = { ...values, subscription, period, direction, shoppingSource, mode, amountPaise,
        credit: values.credit === 'on', archived: values.archived === 'on', tags: formData.getAll('tags'),
      };
      const withPayback = (current) => {
        const payments = current.rows[id]?.value.payback?.payments ?? [];
        if (!payback && payments.length) throw new Error('Remove the repayments before turning off payback tracking.');
        if (form.dataset.id && (payback || current.rows[id]?.value.payback) && current.conflicts[id]) {
          throw new Error('Review this expense’s sync conflict first.');
        }
        const updated = validateMoney(kind, { ...entry, payback: payback ? { ...payback, payments } : null }, id, current.people);
        if (updated.bankAccount && !bankAccounts(current).some(({ id }) => id === updated.bankAccount)) {
          throw new Error('Choose a saved bank account.');
        }
        return updated;
      };
      const value = withPayback(state);
      if (kind === 'spend' && !form.dataset.id && (!subscription || !period)) moneyMonth = value.date.slice(0, 7);
      await persist(id, kind, withPayback, false, !form.dataset.id && Boolean(subscription || shoppingSource));
      dialog.close();
      if (shoppingSource && tab === 'lists') { moneySection = 'spending'; visit('money'); }
      toast(subscription ? 'Subscription payment saved' : 'Saved');
    }
    if (form.id === 'family-review-open-form') {
      if (values.file.size > 1_000_000) throw new Error('This family review file is too large.');
      const review = await readPrivateFile('family-review', await values.file.text(), values.password);
      if (form.isConnected && dialog.open) openSavedFamilyReview(review);
    }
    if (form.id === 'family-review-export-form' && selectedReview) {
      const review = selectedReview;
      const encrypted = await encryptPrivateFile('family-review', review, values.password);
      if (form.isConnected && dialog.open) {
        const filename = 'Bloom-' + review.period + '-review-' + review.date + '.bloom-review';
        if (driveConfigured && reviewInbox.owner) {
          driveDownload = new File([encrypted], filename);
          openSheet('Encrypted review ready', '<div class="sheet-buttons"><button class="button" data-act="download-drive-file">Download</button>' +
            '<button class="button primary-button" data-act="save-review-drive">Save to Drive</button></div>');
        } else {
          downloadFile(filename, encrypted);
          dialog.close();
        }
      }
    }
    if (form.id === 'money-export-form') {
      const { period, date, filters, end } = reportSettings();
      const report = moneyReport(state, period, date, filters, end);
      downloadFile('Bloom-' + report.period + '-report-' + report.start + '.bloom-report',
        await encryptPrivateFile('money-report', report, values.password));
      dialog.close();
      toast('Encrypted report downloaded');
    }
    if (form.id === 'money-open-form') {
      if (values.file.size > 8_000_000) throw new Error('This report exceeds 8 MB.');
      const report = validateReport(await readPrivateFile('money-report', await values.file.text(), values.password));
      if (dialog.open && dialog.contains(form)) openMoneyReport(report);
    }
    if (form.id === 'shopping-template-form') {
      const value = validateItem('grocery', { title: values.title, templateItems: templateItemsFromForm(formData) }, state.people);
      await persist(form.dataset.id || crypto.randomUUID(), 'grocery', value);
      dialog.close();
      toast('Shopping template saved');
    }
    if (form.id === 'signin-form') await signIn(values.email.trim(), values.password, values.invite?.trim());
    if (form.id === 'device-profiles-form') {
      const key = workspace;
      const selected = new Set(formData.getAll('profiles'));
      if (!selected.size) throw new Error('Choose at least one profile.');
      preferredProfiles = state.people.filter(({ id }) => selected.has(id)).map(({ id }) => id);
      if (preferredProfiles.length === state.people.length) preferredProfiles = [];
      await update('profiles:' + key, () => preferredProfiles);
      if (key === workspace) {
        selection = preferredProfiles.length ? 'preferred' : 'all';
        paint();
        showSettings();
      }
    }
    if (form.id === 'family-profile-form') {
      const people = await rpc('bloom_family_save_profile', { p_id: form.dataset.profileId || null, p_name: values.name.trim() });
      await store((current) => ({ ...current, people }));
      if (form.isConnected && dialog.open) await showFamilyAdmin(familyInviteLink);
      toast('Profile saved');
    }
    if (form.id === 'family-place-form' || form.id === 'profile-place-form') {
      const key = workspace;
      const user = key.slice('family:'.length);
      const data = form.id === 'family-place-form'
        ? await rpc('bloom_family_save_place', { p_id: form.dataset.id || null, p_name: values.name.trim() }, user)
        : await rpc('bloom_family_assign_place', { p_profile: form.dataset.id, p_place: values.place || null }, user);
      if (key !== workspace) return;
      await store((current) => ({ ...current, places: data.places, people: data.people }));
      if (form.isConnected && dialog.open) await showFamilyAdmin(familyInviteLink);
      toast('Location saved');
    }
    if (form.id === 'family-relationship-form') {
      await writeRelationship(values.from, values.to, values.type, form);
    }
    if (form.id === 'family-invite-form') {
      const token = newInviteToken();
      await rpc('bloom_family_create_invite', { p_email: values.email.trim(), p_token: token });
      if (form.isConnected && dialog.open) await showFamilyAdmin(invitationLink(location.origin, token));
    }
    if (form.id === 'password-request-form') {
      const client = await supabase();
      const { error } = await client.auth.resetPasswordForEmail(values.email.trim(), { redirectTo: location.origin + '/?recover=1' });
      if (error) throw new Error('The reset link could not be requested. Try again shortly.');
      if (form.isConnected && dialog.open) {
        openSheet('Check your email', '<p class="sheet-copy">If that address can receive a reset link, it will arrive by email. Open it in this browser.</p><button class="button" data-act="signin">Back to sign in</button>');
      }
    }
    if (form.id === 'password-recovery-form') {
      checkNewPassword(values.password, values.confirmation);
      const client = await supabase();
      const { data: { session } } = await client.auth.getSession();
      if (!recoveryUserId || session?.user?.id !== recoveryUserId) {
        throw new Error('This reset session has ended. Request a new link.');
      }
      const { error } = await client.auth.updateUser({ password: values.password });
      if (error) throw new Error(error.message || 'The password could not be changed.');
      recoveryUserId = null;
      await client.auth.signOut({ scope: 'local' });
      await settings({ activeUser: null });
      if (dialog.open) dialog.close();
      paint();
      toast('Password changed. Sign in with your new password.');
    }
    if (form.id === 'alarm-device-form') {
      const key = workspace;
      const feed = calendarFeeds.find((item) => item.id === form.dataset.id && item.delivery === 'android');
      if (!feed) throw new Error('This Android device is unavailable.');
      const settings = await rpc('bloom_web_set_alarm_settings', {
        p_device: feed.id, p_delivery: values.delivery, p_speech: values.speech, p_language: values.language,
        p_screen: values.screen, p_tone: values.tone === 'on', p_lock_details: values.lockDetails === 'on',
        p_speech_content: values.speechContent,
      }, key.slice('family:'.length));
      if (key === workspace && dialog.open && form.isConnected) alarmDeviceSheet({ ...feed, settings }, true);
    }
    if (form.id === 'calendar-form') {
      const key = workspace;
      const profiles = formData.getAll('calendar-profiles');
      if (!profiles.length) throw new Error('Choose at least one profile.');
      const token = [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const android = event.submitter?.value === 'android';
      const link = await rpc(android ? 'bloom_web_create_alarm_device' : 'bloom_web_create_device_calendar',
        { p_name: values.name.trim() || (android ? 'Android phone' : 'Bloom calendar'), p_profiles: profiles, p_token: token },
        key.slice('family:'.length));
      if (link && key === workspace && dialog.open && dialog.contains(form)) {
        await showCalendar(location.origin + (android ? '/alarms/device/' + token + '.json' : '/calendar/' + token + '.ics'));
      }
    }
    if (form.id === 'backup-form') {
      if (form.dataset.restore === 'true') {
        if (values.file.size > 8_000_000) throw new Error('This backup exceeds 8 MB.');
        restored = await decryptBackup(await values.file.text(), values.password);
        confirmSheet('Replace this device’s planner?', 'The backup contains ' + Object.keys(restored.rows).length + ' records from ' + restored.name + '.',
          'apply-restore', 'Restore backup');
      } else {
        download(await encryptBackup(state, values.password));
        dialog.close();
        toast('Encrypted backup downloaded');
      }
    }
  } catch (error) {
    const area = form.querySelector('.sheet-error');
    if (area?.isConnected) area.textContent = error.message;
    else if (dialog.open) showError(error.message);
    else toast(error.message);
  } finally {
    if (submit) submit.disabled = false;
  }
});

window.addEventListener('popstate', () => {
  tab = tabs.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today';
  paint();
  scheduleCareSync();
});
appearance.addEventListener('change', theme);
window.addEventListener('online', () => { paint(); scheduleSync(0); scheduleCareSync(0, true); });
window.addEventListener('offline', () => {
  if (dialog.querySelector(protectedHealthSheet + ', ' + protectedFinanceSheet + ', [data-care-sharing]')) {
    dialog.replaceChildren();
    if (dialog.open) dialog.close();
  }
  paint();
});
async function checkWorkspace() {
  if (!isShared()) return;
  const previous = workspace;
  const latest = await read('preferences');
  if (workspace === previous && previous !== 'family:' + latest?.activeUser) {
    prefs = latest;
    theme();
    await showLocalWorkspace();
  }
}

document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  await checkWorkspace();
  paint();
  if (state) scheduleSync();
  scheduleCareSync(0, true);
});
channel?.addEventListener('message', async ({ data }) => {
  if (data.key === 'preferences') await checkWorkspace();
  if (journalKey() === data.key) { await loadJournal(); if (tab === 'journal') paint(); }
  if (isShared() && careCacheKey(workspace) === data.key) {
    await loadSharedCare().catch(() => {});
    guides.refreshSheet();
    if (['today','journal','plan','lists'].includes(tab)) paint();
  }
  if (workspace === data.key) {
    const fresh = await read(workspace);
    if (fresh && workspace === data.key) {
      state = adminAccess.configured ? mergeAdminWorkspace(fresh, adminAccess.unlocked ? adminPrivateCache : emptyAdminCache()) : fresh;
      paint();
    }
  }
});

async function init() {
  const entry = authEntry(location.href);
  if (entry.clean !== location.pathname + location.search + location.hash) history.replaceState(null, '', entry.clean);
  receivedInvite = entry.invite;
  prefs = await update('preferences', (previous) => previous ?? { theme: 'system', activeUser: null, example: true });
  setLanguage(prefs.language);
  theme();
  if (!canConnect) {
    state = await update(localKey, (previous) => previous ?? seedHousehold());
    await loadJournal();
    paint();
    return;
  }
  if (entry.recovery) {
    paint();
    return beginRecovery(await supabase(), entry.code);
  }
  if (prefs.activeUser && !receivedInvite) {
    const user = prefs.activeUser;
    if (!navigator.onLine && await read('family:' + user)) await openWorkspace(user);
    else if (navigator.onLine) {
      const client = await supabase();
      const { data: { session }, error } = await client.auth.getSession();
      if (session?.user?.id === user) {
        try {
          await rpc('bloom_web_access', {}, user);
          await openWorkspace(user);
        } catch (accessError) {
          if (accessError.code === '42501') {
            await settings({ activeUser: null });
            await update('family:' + user, () => undefined);
            await clearCareSync('family:' + user);
            await client.auth.signOut({ scope: 'local' });
          }
          paint();
          app.querySelector('#signin-form .sheet-error').textContent = accessError.code === '42501'
            ? 'This account’s access to the family planner has ended.' : 'Could not verify family access. Try again when connected.';
          return;
        }
      }
      else if (!error) {
        await settings({ activeUser: null });
        await update('family:' + user, () => undefined);
        await clearCareSync('family:' + user);
      }
    }
  }
  paint();
  await openRequestedPhoneSetup();
}

init().then(() => { try { startInstallPrompt(); } catch { /* install hints are optional */ } }).catch(() => {
  app.innerHTML = '<main><h1>Bloom</h1><p>Could not open this device’s planner. Try refreshing the app.</p></main>';
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => toast('Offline startup could not be enabled.'));
}
