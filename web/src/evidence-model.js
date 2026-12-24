export const proofTypes = { photo: 'Photo', video: 'Video', gps: 'GPS location' };
const mediaTypes = {
  photo: ['image/jpeg','image/png','image/webp','image/heic','image/heif'],
  video: ['video/mp4','video/webm','video/quicktime'],
};
const limits = { photo: 5_000_000, video: 12_000_000 };

export function proofEntry(task, occurrence, value, file, position, capturedAt = new Date().toISOString()) {
  if (!Object.hasOwn(proofTypes, value.evidence)) throw new Error('This task has no evidence requirement.');
  if (value.evidence !== 'gps' && (!file || !file.size || file.size > limits[value.evidence] ||
      !mediaTypes[value.evidence].includes(file.type))) {
    throw new Error(value.evidence === 'photo' ? 'Take or choose a supported photo under 5 MB.' :
      'Take or choose a short MP4, WebM or QuickTime video under 12 MB.');
  }
  const gps = value.evidence === 'gps' || value.evidenceGps;
  const coordinates = position?.coords;
  if (gps && (!coordinates || !Number.isFinite(coordinates.latitude) || Math.abs(coordinates.latitude) > 90 ||
    !Number.isFinite(coordinates.longitude) || Math.abs(coordinates.longitude) > 180 ||
    !Number.isFinite(coordinates.accuracy) || coordinates.accuracy < 0)) {
    throw new Error('Capture your current GPS location to complete this task.');
  }
  return { id: crypto.randomUUID(), task, occurrence, capturedAt,
    ...(value.evidence !== 'gps' ? { file } : {}),
    ...(gps ? { latitude: String(coordinates.latitude), longitude: String(coordinates.longitude),
      accuracy: String(coordinates.accuracy) } : {}) };
}

const photoSide = 2560;
const photoLimit = 5_000_000;

// Redraws a photo so the uploaded JPEG carries only pixels: no EXIF GPS, camera, device or XMP details.
export async function preparePhoto(file, { decode = defaultDecode, encode = defaultEncode } = {}) {
  if (!file?.size || !mediaTypes.photo.includes(file.type) || file.size > 40_000_000) {
    throw new Error('Take or choose a supported photo under 5 MB.');
  }
  let image;
  try {
    image = await decode(file);
  } catch {
    throw new Error(file.type === 'image/heic' || file.type === 'image/heif'
      ? 'This phone cannot convert HEIC photos. Choose a JPEG photo, or set the camera to Most Compatible.'
      : 'This photo could not be read. Choose another photo.');
  }
  try {
    for (const [side, quality] of [[photoSide, 0.88], [photoSide, 0.75], [1920, 0.75], [1280, 0.7]]) {
      const scale = Math.min(1, side / Math.max(image.width, image.height));
      const blob = await encode(image, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)), quality);
      if (blob?.size && blob.size <= photoLimit && blob.type === 'image/jpeg') {
        return new File([blob], 'photo.jpg', { type: 'image/jpeg', lastModified: Date.now() });
      }
    }
  } finally {
    image.close?.();
  }
  throw new Error('Take or choose a supported photo under 5 MB.');
}

function defaultDecode(file) {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

async function defaultEncode(image, width, height, quality) {
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(image, 0, 0, width, height);
    return canvas.convertToBlob({ type: 'image/jpeg', quality });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}
