import { openSheet } from './dialogs.js';
import { familyBranches, parentRelationships, spouseRelationships } from './family-tree-model.js';
import { t } from './i18n.js';
import { safe } from './view.js';

const types = { parent: 'Parent of', mother: 'Mother of', father: 'Father of', child: 'Child of',
  partner: 'Partner of', wife: 'Wife of', husband: 'Husband of', sibling: 'Sibling of', relative: 'Related to' };
const profileOptions = (people) => '<option value="">' + t('Choose a profile') + '</option>' +
  people.map(({ id, name }) => `<option value="${safe(id)}">${safe(name)}</option>`).join('');

function familyChart(generations, links, branch) {
  const width = Math.max(272, 28 + Math.max(...generations.map((group) => group.length)) * 122);
  const height = 36 + generations.length * 88;
  const nodeWidth = 108;
  const nodeHeight = 36;
  const nodes = new Map();
  generations.forEach((group, generation) => {
    group.forEach(({ id, name }, index) => {
      const x = (width - group.length * 122) / 2 + 7 + index * 122;
      nodes.set(id, { x, y: 26 + generation * 88, name });
    });
  });
  const lines = links.map(({ from, to, type }) => {
    const a = nodes.get(from);
    const b = nodes.get(to);
    if (!a || !b) return '';
    const ax = a.x + nodeWidth / 2;
    const bx = b.x + nodeWidth / 2;
    if (parentRelationships.has(type)) {
      const ay = a.y + nodeHeight;
      const middle = (ay + b.y) / 2;
      return `<path class="family-parent-line" d="M ${ax} ${ay} V ${middle} H ${bx} V ${b.y}"
        marker-end="url(#family-parent-arrow-${branch})"/>`;
    }
    if ((type === 'partner' || spouseRelationships.has(type)) && a.y === b.y) {
      return `<path class="family-partner-line" d="M ${a.x + (a.x < b.x ? nodeWidth : 0)} ${a.y + nodeHeight / 2} H ${b.x + (a.x < b.x ? 0 : nodeWidth)}"/>`;
    }
    const ay = a.y - 10;
    const by = b.y - 10;
    return `<path class="family-peer-line" d="M ${ax} ${a.y} V ${ay} L ${bx} ${by} V ${b.y}"/>`;
  }).join('');
  return `<div class="family-chart" tabindex="0" role="region" aria-label="${t('Family tree diagram')}">
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <defs><marker id="family-parent-arrow-${branch}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 0 L 8 4 L 0 8 z"/></marker></defs>
      ${lines}${[...nodes.values()].map(({ x, y, name }) => {
        const letters = Array.from(name);
        const label = letters.length > 14 ? safe(letters.slice(0, 13).join('')) + '&hellip;' : safe(name);
        return `<g><title>${safe(name)}</title><rect x="${x}" y="${y}" width="${nodeWidth}" height="${nodeHeight}" rx="11"/>
          <text x="${x + nodeWidth / 2}" y="${y + 23}" text-anchor="middle">${label}</text></g>`;
      }).join('')}
    </svg></div>`;
}

export function familyTreeSheet(state, owner, online, readConnections = false) {
  const { people } = state;
  const names = new Map(people.map(({ id, name }) => [id, name]));
  const links = (state.relationships ?? []).filter(({ from, to }) => names.has(from) && names.has(to));
  const branches = familyBranches(people, links);
  const linked = new Set(links.flatMap(({ from, to }) => [from, to]));
  const unlinked = people.filter(({ id }) => !linked.has(id));
  const childLabels = { mother: 'Mother', father: 'Father', parent: 'Parent' };
  const relationLabels = { partner: 'Partner', wife: 'Wife', husband: 'Husband', sibling: 'Sibling', relative: 'Relative' };
  const member = ({ id, name }) => {
    const tags = links.flatMap(({ from, to, type }) => {
      if (parentRelationships.has(type)) {
        if (to === id) return [[childLabels[type], names.get(from)]];
        return from === id ? [['Child', names.get(to)]] : [];
      }
      if (id !== from && id !== to) return [];
      const label = id === from && spouseRelationships.has(type) ? types[type] : relationLabels[type];
      return [[label, names.get(id === from ? to : from)]];
    });
    return `<li class="family-member"><strong>${safe(name)}</strong>${tags.length ? `<ul>${tags.map(([label, relative]) =>
      `<li>${t(label)} · ${safe(relative)}</li>`).join('')}</ul>` : ''}</li>`;
  };
  const form = `<form id="family-relationship-form" class="fields">
    <label class="field"><span id="relationship-from-label" data-copy="First profile">First profile</span>
      <select name="from" aria-labelledby="relationship-from-label" required>${profileOptions(people)}</select></label>
    <label class="field"><span id="relationship-type-label" data-copy="Relationship">Relationship</span>
      <select name="type" aria-labelledby="relationship-type-label">${Object.entries(types).map(([id, title]) =>
      `<option value="${id}">${t(title)}</option>`).join('')}</select></label>
    <label class="field"><span id="relationship-to-label" data-copy="Second profile">Second profile</span>
      <select name="to" aria-labelledby="relationship-to-label" required>${profileOptions(people)}</select></label>
    <p class="sheet-error" role="alert"></p>
    <div><button class="button primary-button" type="submit" data-copy="Save relationship">Save relationship</button></div>
  </form>`;
  openSheet('Family tree', `
    ${branches.length ? `<p class="field-help">Arrows connect parents to children. Solid horizontal lines link spouses or partners. Dashed lines show other relatives.</p>${branches.map(({ generations, links }, branch) => `<section class="sheet-section family-branch">${branches.length > 1 ? `<h3>${safe(t('Family branch'))} ${branch + 1}</h3>` : ''}
      ${familyChart(generations, links, branch)}<details class="disclosure family-tree-key" ${readConnections ? "open" : ""}><summary data-copy="Read family connections">Read family connections</summary><ol class="family-generations">${generations.map((generation, index) =>
      `<li><h3>${t('Generation')} ${index + 1}</h3><ul class="family-members">
      ${generation.map(member).join('')}</ul></li>`).join('')}</ol></details></section>`).join('')}` : '<p class="sheet-copy" data-copy="No relationships added yet.">No relationships added yet.</p>'}
    ${unlinked.length ? `<section class="sheet-section"><h3 data-copy="Profiles without links">Profiles without links</h3>
      <ul class="family-members">${unlinked.map(member).join('')}</ul></section>` : ''}
    ${owner && online ? `<section class="sheet-section"><h3 data-copy="Link two profiles">Link two profiles</h3>
      ${people.length > 1 ? form : '<p class="sheet-copy">Add two profiles under People and invitations to link them.</p>'}
      ${links.length ? `<details class="disclosure"><summary data-copy="Manage existing links">Manage existing links</summary>
        <ul class="feed-list">${links.map(({ from, to, type }) => {
          const description = safe(names.get(from)) + ' · ' + t(types[type]).toLocaleLowerCase() + ' · ' + safe(names.get(to));
          return `<li><p>${description}</p><button class="button" data-act="family-edit-link" data-from="${safe(from)}"
            data-to="${safe(to)}" data-type="${safe(type)}" data-copy="Edit">Edit</button><button class="button danger"
            data-act="family-unlink" data-from="${safe(from)}" data-to="${safe(to)}"
            aria-label="${t('Remove link')} ${description}" data-copy="Remove link">Remove link</button></li>`;
        }).join('')}</ul></details>` : ''}</section>` : ''}
    <div class="sheet-buttons"><button class="button" data-act="settings" data-copy="Back to settings">Back to settings</button></div>`);
}
