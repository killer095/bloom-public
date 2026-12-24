export const parentRelationships = new Set(['parent', 'mother', 'father']);
export const spouseRelationships = new Set(['wife', 'husband']);
const peerRelationships = new Set(['partner', ...spouseRelationships, 'sibling']);
export const relationshipTypes = new Set([...parentRelationships, ...peerRelationships, 'relative']);

export function backupRelationships(people, links = []) {
  if (!Array.isArray(links) || links.length > 200) throw new Error('Invalid relationships');
  const ids = new Set(people.map(({ id }) => id));
  const pairs = new Set();
  return links.map(({ from, to, type }) => {
    const pair = [from, to].sort().join(':');
    if (!ids.has(from) || !ids.has(to) || from === to || pairs.has(pair) || !relationshipTypes.has(type)) {
      throw new Error('Invalid relationship');
    }
    pairs.add(pair);
    return { from, to, type };
  });
}

export function familyGenerations(people, links) {
  const known = new Set(people.map(({ id }) => id));
  const parents = new Map();
  const linked = new Set();
  for (const { from, to, type } of links) {
    if (!known.has(from) || !known.has(to)) continue;
    linked.add(from);
    linked.add(to);
    if (parentRelationships.has(type)) parents.set(to, [...(parents.get(to) ?? []), from]);
  }
  const depths = new Map();
  function depth(id, visiting = new Set()) {
    if (depths.has(id)) return depths.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const level = Math.max(0, ...(parents.get(id) ?? []).map((parent) => 1 + depth(parent, visiting)));
    visiting.delete(id);
    depths.set(id, level);
    return level;
  }
  linked.forEach((id) => depth(id));

  // A partner, spouse or sibling without recorded parents can sit alongside a known generation
  // as long as that placement stays above all of their own recorded children.
  const levels = new Map(depths);
  const children = new Map();
  for (const [child, list] of parents) {
    for (const parent of list) children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  for (const { from, to, type } of links) {
    if (!linked.has(from) || !linked.has(to) || !peerRelationships.has(type)) continue;
    for (const [profile, peer] of [[from, to], [to, from]]) {
      if (parents.has(profile) || !parents.has(peer)) continue;
      const level = depths.get(peer);
      const firstChild = Math.min(Infinity, ...(children.get(profile) ?? []).map((child) => depths.get(child)));
      if (level < firstChild) levels.set(profile, Math.max(levels.get(profile), level));
    }
  }

  const generations = [];
  for (const person of people) {
    if (!linked.has(person.id)) continue;
    const level = levels.get(person.id);
    generations[level] ??= [];
    generations[level].push(person);
  }
  return generations;
}

export function familyBranches(people, links) {
  const known = new Set(people.map(({ id }) => id));
  const neighbors = new Map(people.map(({ id }) => [id, new Set()]));
  const valid = links.filter(({ from, to }) => known.has(from) && known.has(to));
  for (const { from, to } of valid) {
    neighbors.get(from).add(to);
    neighbors.get(to).add(from);
  }
  const visited = new Set();
  const branches = [];
  for (const { id } of people) {
    if (visited.has(id) || !neighbors.get(id).size) continue;
    const members = new Set([id]);
    for (const member of members) {
      for (const neighbor of neighbors.get(member)) members.add(neighbor);
    }
    members.forEach((member) => visited.add(member));
    const branchLinks = valid.filter(({ from, to }) => members.has(from) && members.has(to));
    const generations = familyGenerations(people.filter(({ id }) => members.has(id)), branchLinks);
    const parents = (child) => branchLinks.filter(({ to, type }) => to === child && parentRelationships.has(type)).map(({ from }) => from);
    const partner = (a, b) => branchLinks.some(({ from, to, type }) =>
      (type === 'partner' || spouseRelationships.has(type)) && ((from === a && to === b) || (from === b && to === a)))
      || [...members].some((child) => parents(child).includes(a) && parents(child).includes(b));
    // Keep couples or co-parents together and order children by their parents above.
    generations.forEach((group, generation) => {
      const previous = generation ? generations[generation - 1] : [];
      const parentOrder = (person) => {
        const indexes = parents(person.id).map((id) => previous.findIndex((candidate) => candidate.id === id)).filter((index) => index >= 0);
        return indexes.length ? Math.min(...indexes) : Infinity;
      };
      const remaining = [...group].sort((a, b) => parentOrder(a) - parentOrder(b));
      const result = [];
      while (remaining.length) {
        const first = remaining.shift();
        result.push(first);
        const index = remaining.findIndex((person) => partner(first.id, person.id));
        if (index !== -1) result.push(remaining.splice(index, 1)[0]);
      }
      generations[generation] = result;
    });
    branches.push({ generations, links: branchLinks });
  }
  return branches;
}
