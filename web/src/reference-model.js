// Pure validation for item references (links, photos and short videos); no DOM access.
export const MAX_REFS = 6;
export const referenceKinds = ['task', 'reminder', 'meal_plan', 'meal_template'];
const mediaId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const videoTypes = ['video/mp4', 'video/webm', 'video/quicktime'];

// Accepts "example.com/page" as well as a full address, and only ever stores https links.
export function normalizeLink(input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('Enter a link.');
  let address;
  try {
    address = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw);
  } catch {
    throw new Error('Enter a valid web link.');
  }
  if (address.protocol === 'http:') address.protocol = 'https:';
  if (address.protocol !== 'https:' || !address.hostname.includes('.') || address.username || address.password) {
    throw new Error('Enter a web link that starts with https://.');
  }
  const url = address.href;
  if (url.length > 500 || /[\s<>"]/.test(url)) throw new Error('Use a link under 500 characters.');
  return url;
}

export function validateRefs(input) {
  if (input === undefined || input === null || input === '') return undefined;
  const list = typeof input === 'string' ? JSON.parse(input) : input;
  if (!Array.isArray(list) || list.length > MAX_REFS) throw new Error('Add up to ' + MAX_REFS + ' references.');
  const seen = new Set();
  const refs = list.map((ref) => {
    if (!ref || typeof ref !== 'object') throw new Error('Remove the invalid reference.');
    if (ref.type === 'link') {
      const label = typeof ref.label === 'string' ? ref.label.trim() : '';
      if (Array.from(label).length > 60) throw new Error('Keep link labels under 60 characters.');
      return { type: 'link', url: normalizeLink(ref.url), ...(label ? { label } : {}) };
    }
    if ((ref.type === 'photo' || ref.type === 'video') && mediaId.test(ref.id ?? '') && !seen.has(ref.id)) {
      seen.add(ref.id);
      const name = typeof ref.name === 'string' ? ref.name.trim().slice(0, 120) : '';
      return { type: ref.type, id: ref.id, ...(name ? { name } : {}) };
    }
    throw new Error('Remove the invalid reference.');
  });
  return refs.length ? refs : undefined;
}

export function mediaKind(file) {
  if (videoTypes.includes(file?.type)) {
    if (file.size > 12_000_000) throw new Error('Choose a short MP4, WebM or QuickTime video under 12 MB.');
    return 'video';
  }
  if (file?.type?.startsWith('image/')) return 'photo';
  throw new Error('Choose a photo or a short video.');
}
