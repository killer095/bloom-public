import { openSheet } from './dialogs.js';
import { placeOptions, safe } from './view.js';

const errors = '<p class="sheet-error" role="alert"></p>';

export function familyAdminSheet(data, { editId, editPlace, link } = {}) {
  const { people, invites, places = [], accounts = [], managesAdmins } = data;
  const editing = people.find(({ id }) => id === editId);
  const selectedPlace = places.find(({ id }) => id === editPlace);
  const peopleList = people.length ? `<ul class="feed-list">${people.map(({ id, name, place }) =>
    `<li><p>${safe(name)}${place ? ' · ' + safe(places.find((entry) => entry.id === place)?.name) : ''}</p>
      <button class="button" data-act="rename-family-profile" data-id="${safe(id)}">Rename <span class="sr">${safe(name)}</span></button>
      ${places.length ? `<button class="button" data-act="assign-family-place" data-id="${safe(id)}" data-copy="Set location">Set location <span class="sr">for ${safe(name)}</span></button>` : ''}</li>`).join('')}</ul>`
    : '<p class="sheet-copy">Add profiles to assign items to people in the planner.</p>';
  const invitations = invites.length ? `<ul class="feed-list">${invites.map(({ id, email }) =>
    `<li><p>${safe(email)}</p><button class="button danger" data-act="revoke-family-invite" data-id="${safe(id)}">Revoke <span class="sr">${safe(email)}</span></button></li>`).join('')}</ul>`
    : '';
  const inviteLink = link ? `<label class="field">Private invitation link<input id="new-family-invite" readonly value="${safe(link)}"></label>
    <button class="button" data-act="copy-family-invite">Copy invitation link</button>` : '';
  openSheet('People and invitations', `
    <section class="sheet-section">
      <h3 data-copy="Planner profiles">Planner profiles</h3>
      <p class="sheet-copy">Profiles label assignments. An invitation is what grants account access.</p>
      ${peopleList}
      <form id="family-profile-form" class="fields" data-profile-id="${safe(editing?.id)}">
        <label class="field">${editing ? 'New profile name' : 'Profile name'}<input name="name" value="${safe(editing?.name)}" maxlength="80" required></label>
        ${errors}
        <div><button class="button primary-button" type="submit">${editing ? 'Save profile name' : 'Add profile'}</button>
        ${editing ? '<button class="button" type="button" data-act="family-admin">Cancel rename</button>' : ''}</div>
      </form>
    </section>
    <section class="sheet-section">
      <h3 data-copy="Family locations">Family locations</h3>
      ${places.length ? `<ul class="feed-list">${places.map(({ id, name }) => `<li><p>${safe(name)}</p><button class="button"
        data-act="edit-family-place" data-id="${safe(id)}">Rename <span class="sr">${safe(name)}</span></button></li>`).join('')}</ul>` : ''}
      <form id="family-place-form" class="fields" data-id="${safe(selectedPlace?.id)}">
        <label class="field" data-copy="Location name">Location name<input name="name" value="${safe(selectedPlace?.name)}" placeholder="e.g. Amma’s home" maxlength="60" required></label>
        ${errors}<div><button class="button primary-button" type="submit">${selectedPlace ? 'Save location name' : 'Add location'}</button></div>
      </form>
    </section>
    ${managesAdmins ? `<section class="sheet-section"><h3 data-copy="Family admins">Family admins</h3>
      <p class="sheet-copy" data-copy="Admins can manage profiles, invitations, health records and finances.">Admins can manage profiles, invitations, health records and finances.</p>
      <ul class="feed-list">${accounts.map(({ id, email, primary, admin }) => `<li>
        <p>${safe(email)} · ${primary ? 'Owner' : admin ? 'Admin' : 'Member'}</p>
        ${admin && !primary ? `<button class="button" data-act="set-other-admin-code" data-id="${safe(id)}">Set admin code</button>` : ''}
        ${primary ? '' : `<button class="button ${admin ? 'danger' : ''}" data-act="confirm-family-admin" data-id="${safe(id)}"
          data-grant="${!admin}" data-copy="${admin ? 'Remove admin' : 'Make admin'}">${admin ? 'Remove admin' : 'Make admin'}</button>`}</li>`).join('')}</ul>
    </section>` : ''}
    <section class="sheet-section">
      <h3 data-copy="Family invitations">Family invitations</h3>
      <p class="sheet-copy">Invite someone with a confirmed Bloom account. Share the link privately. It expires in seven days and works only for that email address.</p>
      ${inviteLink}
      <form id="family-invite-form" class="fields">
        <label class="field" data-copy="Account email">Account email<input name="email" type="email" autocomplete="off" maxlength="254" required></label>
        ${errors}<div><button class="button primary-button" type="submit" data-copy="Create invitation">Create invitation</button></div>
      </form>
      ${invitations}
    </section>`);
}

export function adminCodeSheet(mode, id, email = '') {
  const unlock = mode === 'unlock';
  const grant = mode === 'grant';
  openSheet(unlock ? 'Unlock admin tools' : grant ? 'Grant admin access' : 'Set admin code', `
    <form id="admin-code-form" class="fields" data-mode="${safe(mode)}" data-id="${safe(id)}" autocomplete="off">
      ${email ? `<p class="sheet-copy">${safe(email)}</p>` : ''}
      <p class="sheet-copy">${unlock ? 'Enter the admin code. Access locks after 15 minutes or when you lock it.' :
        'Choose a private code of 8 to 64 characters without spaces. Share assigned codes privately.'}</p>
      <label class="field">Admin code<input name="code" type="password" required minlength="8" maxlength="64"
        autocomplete="off" spellcheck="false" autocapitalize="off"></label>
      ${unlock ? '' : '<label class="field">Confirm admin code<input name="confirm" type="password" required minlength="8" maxlength="64" autocomplete="off"></label>'}
      ${errors}<div class="sheet-buttons"><button class="button primary-button" type="submit">${unlock ? 'Unlock' : 'Save admin code'}</button></div>
    </form>`);
}

export function profilePlaceSheet(data, profile) {
  openSheet('Location for ' + profile.name, `<form id="profile-place-form" class="fields" data-id="${safe(profile.id)}">
    <label class="field" data-copy="Default location">Default location<select name="place">${placeOptions(data, profile.place, 'No default location')}</select></label>
    ${errors}<div class="sheet-buttons"><button class="button" type="button" data-act="family-admin" data-copy="Cancel">Cancel</button>
    <button class="button primary-button" type="submit" data-copy="Save location">Save location</button></div></form>`);
}

export function requestPasswordSheet() {
  openSheet('Reset your password', `<form id="password-request-form" class="fields">
      <p class="sheet-copy">Open the reset link in the same browser you use to request it.</p>
      <label class="field" data-copy="Email">Email<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
      ${errors}<div class="sheet-buttons"><button class="button primary-button">Send reset link</button></div>
    </form>`);
}

export function newPasswordSheet() {
  openSheet('Choose a new password', `<form id="password-recovery-form" class="fields">
      <label class="field">New password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
      <label class="field">Confirm new password<input name="confirmation" type="password" autocomplete="new-password" minlength="8" required></label>
      ${errors}<div class="sheet-buttons"><button class="button primary-button">Save password</button></div>
    </form>`);
}
