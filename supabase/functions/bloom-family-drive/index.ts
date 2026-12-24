import { driveFiles, driveReceipts, driveScope, ensureDriveRoot, openDriveFile, readDriveReceipt,
  unlinkDriveReceipt, uploadDriveFile, uploadDriveReceipt, verifyDriveRoot, uploadTaskEvidence, readTaskEvidence,
  validateEvidenceMedia, uploadItemReference, readItemReference } from '../_shared/drive-api.mjs';

const project = Deno.env.get('SUPABASE_URL') ?? '';
const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const origin = Deno.env.get('BLOOM_DRIVE_ORIGIN') ?? '';
const clientId = Deno.env.get('BLOOM_DRIVE_CLIENT_ID') ?? '';
const clientSecret = Deno.env.get('BLOOM_DRIVE_CLIENT_SECRET') ?? '';
const secretKey = Deno.env.get('BLOOM_DRIVE_TOKEN_KEY') ?? '';
const configured = Boolean(project && anon && service && origin && clientId && clientSecret && /^[A-Za-z0-9+/]{43}=$/.test(secretKey));
const encoder = new TextEncoder();
const bytes = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const base64 = (value: ArrayBuffer | Uint8Array<ArrayBuffer>) => btoa(String.fromCharCode(...new Uint8Array(value)));
const cryptoKey = configured ? crypto.subtle.importKey('raw', bytes(secretKey), 'AES-GCM', false, ['encrypt', 'decrypt']) : null;
const maxBody = 15_100_000;

type Link = { family: string; user: string; folderId: string | null; managed: boolean; canConnect: boolean };
type Input = { action?: string; record?: string; id?: string; category?: string; code?: string; file?: File;
  occurrence?: string; capturedAt?: string; latitude?: string | number; longitude?: string | number; accuracy?: string | number };
type EvidenceMetadata = { id: string; task: string; occurrence: string; capturedAt: string; receivedAt: string;
  latitude: number | null; longitude: number | null; accuracy: number | null; mediaType: string | null; size: number };
type ReferenceMetadata = { id: string; record: string; mediaType: string; size: number; createdAt: string };
type ReferenceLink = Link & { existing: ReferenceMetadata | null; driveId: string | null; driveRoot: string | null };
type EvidenceLink = Link & { requirement: 'photo' | 'video' | 'gps'; gps: boolean; existing: EvidenceMetadata | null; driveId: string | null; driveRoot: string | null };
class DriveError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-bloom-drive, x-bloom-admin, x-client-info',
  'Access-Control-Expose-Headers': 'x-bloom-filename',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Origin',
};

async function rpc(name: string, parameters: object, authorization: string, apikey: string, adminToken?: string | null) {
  const response = await fetch(new URL('/rest/v1/rpc/' + name, project), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { apikey, Authorization: authorization, 'Content-Type': 'application/json',
      ...(adminToken && /^[0-9a-f]{64}$/.test(adminToken) ? { 'x-bloom-admin': adminToken } : {}) },
    body: JSON.stringify(parameters),
  });
  if ([401, 403].includes(response.status)) throw new DriveError('Approved family admin access is required.', 403);
  if (!response.ok) throw new DriveError('Bloom could not check the family Drive connection.', 503);
  return response;
}

function serviceRpc(name: string, parameters: object) {
  return rpc(name, parameters, 'Bearer ' + service, service);
}

function cipherOptions(iv: Uint8Array<ArrayBuffer>, link: Link, folder: string) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(project + '/' + link.family + '/' + folder) };
}

async function encrypt(token: string, link: Link, folder: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const value = await crypto.subtle.encrypt(cipherOptions(iv, link, folder), (await cryptoKey)!, encoder.encode(token));
  return base64(iv) + '.' + base64(value);
}

async function googleToken(fields: Record<string, string>) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }),
  });
  const payload = await response.json();
  if (!response.ok || typeof payload.access_token !== 'string') {
    if (payload.error === 'invalid_grant') throw new DriveError('Ask the family owner to reconnect Google Drive in Family settings.', 409);
    throw new DriveError('Google Drive authorization is temporarily unavailable.', 502);
  }
  return payload;
}

let access: { credential: string; token: string; until: number } | undefined;

async function driveAccess(link: Link) {
  if (!link.folderId || !link.managed) throw new DriveError('Connect the family’s Google Drive first.', 409);
  const credential = await (await serviceRpc('bloom_drive_get_secret', { p_family: link.family, p_folder: link.folderId })).json();
  if (typeof credential !== 'string') throw new DriveError('The family Drive connection changed. Try again.', 409);
  if (access?.credential === credential && access.until > Date.now()) return access.token;
  const [iv, encrypted] = credential.split('.');
  const token = new TextDecoder().decode(await crypto.subtle.decrypt(
    cipherOptions(bytes(iv), link, link.folderId), (await cryptoKey)!, bytes(encrypted)));
  const grant = await googleToken({ grant_type: 'refresh_token', refresh_token: token });
  access = { credential, token: grant.access_token, until: Date.now() + (Number(grant.expires_in) - 120) * 1000 };
  return access.token;
}

async function connect(link: Link, code: string | undefined) {
  if (!link.canConnect) throw new DriveError('Only the family owner can connect Google Drive.', 403);
  if (typeof code !== 'string' || !code || code.length > 4096) throw new DriveError('Google authorization code is missing.', 400);
  const grant = await googleToken({ grant_type: 'authorization_code', code, redirect_uri: origin });
  if (typeof grant.scope !== 'string' || !grant.scope.split(' ').includes(driveScope)) {
    throw new DriveError('Allow Bloom to use its Drive files when you reconnect.', 409);
  }
  if (typeof grant.refresh_token !== 'string' || !grant.refresh_token) {
    throw new DriveError('Google did not grant ongoing access. Remove Bloom access in your Google Account, then reconnect.', 409);
  }
  const root = link.folderId ?? await ensureDriveRoot(grant.access_token, link.family, origin.startsWith('https://dev.'));
  await verifyDriveRoot(grant.access_token, root, link.family);
  const credential = await encrypt(grant.refresh_token, link, root);
  await serviceRpc('bloom_drive_save_secret', { p_family: link.family, p_user: link.user, p_previous: link.folderId,
    p_folder: root, p_credential: credential });
  return { folderId: root, managed: true, canConnect: true, configured };
}

const receiptActions = new Set(['receipt-list', 'receipt-preview', 'receipt-upload', 'receipt-unlink']);
const fileActions = new Set(['folder-list', 'folder-download', 'folder-upload']);

async function input(request: Request): Promise<Input> {
  if (Number(request.headers.get('content-length')) > maxBody) throw new DriveError('The file is too large.', 413);
  if (request.headers.get('content-type')?.startsWith('multipart/form-data;')) {
    const data = await request.formData();
    return { action: String(data.get('action')), category: String(data.get('category')), record: String(data.get('record')),
      id: String(data.get('id') ?? ''), occurrence: String(data.get('occurrence') ?? ''), capturedAt: String(data.get('capturedAt') ?? ''),
      latitude: String(data.get('latitude') ?? ''), longitude: String(data.get('longitude') ?? ''), accuracy: String(data.get('accuracy') ?? ''),
      file: data.get('file') instanceof File ? data.get('file') as File : undefined };
  }
  const text = await request.text();
  if (text.length > 6000) throw new DriveError('The request is too large.', 413);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DriveError('Invalid Drive request.', 400);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DriveError('Invalid Drive request.', 400);
  return value;
}

function fileResponse(file: File) {
  return new Response(file, { headers: { ...headers, 'Content-Type': file.type, 'x-bloom-filename': encodeURIComponent(file.name),
    'Content-Disposition': 'attachment' } });
}

function coordinate(value: unknown, min: number, max: number): number | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value))) {
    throw new DriveError('Choose valid GPS coordinates.', 400);
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new DriveError('Choose valid GPS coordinates.', 400);
  return number;
}

async function evidenceRequest(value: Input, authorization: string, adminToken: string | null) {
  const { action, record, id, occurrence, capturedAt, file } = value;
  if (!record || !/^[a-zA-Z0-9-]{1,150}$/.test(record) || !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new DriveError('Choose a valid task evidence reference.', 400);
  }
  const upload = action === 'evidence-upload';
  if (upload && (!occurrence || occurrence.length > 220)) throw new DriveError('Choose a task occurrence.', 400);
  const response = await rpc('bloom_evidence_request', { p_record: record, p_id: id,
    p_occurrence: upload ? occurrence : null, p_action: upload ? 'upload' : 'preview' }, authorization, anon, adminToken);
  const link: EvidenceLink = await response.json();
  if (!upload) {
    if (!link.existing?.mediaType || !link.driveId || link.driveRoot !== link.folderId) throw new DriveError('This evidence has no accessible media.', 404);
    if (!configured) throw new DriveError('Shared Drive setup is pending.', 503);
    return fileResponse(await readTaskEvidence(await driveAccess(link), link.folderId!, id, link.driveId, link.existing.mediaType, link.existing.size));
  }
  const latitude = coordinate(value.latitude, -90, 90);
  const longitude = coordinate(value.longitude, -180, 180);
  const accuracy = coordinate(value.accuracy, 0, 1_000_000);
  const gps = latitude !== null && longitude !== null && accuracy !== null;
  if ((!gps && (link.gps || link.requirement === 'gps')) || (!gps && [latitude, longitude, accuracy].some(v => v !== null))) {
    throw new DriveError('Capture the required GPS location first.', 400);
  }
  if (!capturedAt || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(capturedAt) || !Number.isFinite(Date.parse(capturedAt)) ||
    Date.parse(capturedAt) < Date.parse('2000-01-01') || Date.parse(capturedAt) > Date.now() + 300_000) {
    throw new DriveError('Choose a valid capture time.', 400);
  }
  if (link.requirement === 'gps' && file) throw new DriveError('This task requires location evidence only.', 400);
  if (link.requirement !== 'gps') await validateEvidenceMedia(link.requirement, file);
  if (link.existing) {
    const existing = link.existing;
    if (Date.parse(existing.capturedAt) !== Date.parse(capturedAt) || existing.latitude !== latitude || existing.longitude !== longitude ||
      existing.accuracy !== accuracy || existing.mediaType !== (file?.type ?? null) || existing.size !== (file?.size ?? 0)) {
      throw new DriveError('This evidence reference has already been submitted.', 409);
    }
    return Response.json(existing, { headers });
  }
  if (file && !configured) throw new DriveError('Shared Drive setup is pending.', 503);
  const driveId = file ? await uploadTaskEvidence(await driveAccess(link), link.folderId!, id, link.requirement, file) : null;
  const saved = await serviceRpc('bloom_evidence_save', { p_family: link.family, p_user: link.user, p_record: record,
    p_id: id, p_occurrence: occurrence, p_captured_at: capturedAt, p_latitude: latitude, p_longitude: longitude,
    p_accuracy: accuracy, p_media_type: file?.type ?? null, p_size: file?.size ?? 0,
    p_drive_root: driveId ? link.folderId : null, p_drive_id: driveId });
  return Response.json(await saved.json(), { headers });
}

// Photos and videos attached to a task, reminder or meal as a reference (not completion proof).
async function referenceRequest(value: Input, authorization: string, adminToken: string | null) {
  const { action, record, id, file } = value;
  if (!record || !/^[a-zA-Z0-9-]{1,150}$/.test(record) || !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new DriveError('Choose a valid item reference.', 400);
  }
  const upload = action === 'reference-upload';
  const response = await rpc('bloom_reference_request', { p_record: record, p_id: id, p_action: upload ? 'upload' : 'preview' },
    authorization, anon, adminToken);
  const link: ReferenceLink = await response.json();
  if (!configured) throw new DriveError('Shared Drive setup is pending.', 503);
  if (!upload) {
    if (!link.existing || !link.driveId || link.driveRoot !== link.folderId) throw new DriveError('This reference has no accessible media.', 404);
    return fileResponse(await readItemReference(await driveAccess(link), link.folderId!, id, link.driveId, link.existing.mediaType, link.existing.size));
  }
  const kind = file?.type.startsWith('video/') ? 'video' : 'photo';
  await validateEvidenceMedia(kind, file);
  if (link.existing) {
    if (link.existing.mediaType !== file!.type || link.existing.size !== file!.size) {
      throw new DriveError('This reference has already been uploaded.', 409);
    }
    return Response.json(link.existing, { headers });
  }
  const driveId = await uploadItemReference(await driveAccess(link), link.folderId!, id, kind, file);
  const saved = await serviceRpc('bloom_reference_save', { p_family: link.family, p_user: link.user, p_record: record,
    p_id: id, p_media_type: file!.type, p_size: file!.size, p_drive_root: link.folderId, p_drive_id: driveId });
  return Response.json(await saved.json(), { headers });
}

Deno.serve(async (request) => {
  if (!origin || request.headers.get('origin') !== origin) return new Response(null, { status: 403 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST' || request.headers.get('x-bloom-drive') !== '1') return new Response(null, { status: 405, headers });
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return new Response(null, { status: 401, headers });
  try {
    const value = await input(request);
    const { action, record, id, category, code, file } = value;
    if (action === 'evidence-upload' || action === 'evidence-preview') return await evidenceRequest(value, authorization, request.headers.get('x-bloom-admin'));
    if (action === 'reference-upload' || action === 'reference-preview') return await referenceRequest(value, authorization, request.headers.get('x-bloom-admin'));
    const receipt = receiptActions.has(action ?? '');
    if (receipt && (typeof record !== 'string' || !/^[A-Za-z0-9-]{1,112}$/.test(record))) {
      throw new DriveError('Choose a valid expense.', 400);
    }
    const response = await rpc('bloom_drive_request', { p_record: receipt ? record : null }, authorization, anon,
      request.headers.get('x-bloom-admin'));
    const link: Link = await response.json();
    if (action === 'status') return Response.json({ folderId: link.folderId, managed: link.managed, canConnect: link.canConnect, configured }, { headers });
    if (!configured) throw new DriveError('Shared Drive setup is pending.', 503);
    if (action === 'connect') return Response.json(await connect(link, code), { headers });
    if (!receipt && !fileActions.has(action ?? '')) throw new DriveError('Invalid Drive request.', 400);
    if ((action === 'receipt-upload' || action === 'folder-upload') && !file) throw new DriveError('Choose a file.', 400);
    const token = await driveAccess(link);
    const folder = link.folderId!;
    switch (action) {
      case 'receipt-list': return Response.json(await driveReceipts(token, folder, record), { headers });
      case 'receipt-preview': return fileResponse(await readDriveReceipt(token, folder, record, id));
      case 'receipt-upload': return Response.json(await uploadDriveReceipt(token, folder, record, file), { headers });
      case 'receipt-unlink': await unlinkDriveReceipt(token, folder, record, id); break;
      case 'folder-list': return Response.json(await driveFiles(token, folder, category), { headers });
      case 'folder-download': return fileResponse(await openDriveFile(token, folder, category, id));
      case 'folder-upload': await uploadDriveFile(token, folder, category, file); break;
    }
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const status = error instanceof DriveError ? error.status : 502;
    return Response.json({ error: error instanceof DriveError
      || /^(Use a Drive|Use a Receipts|Use the Google account|Open Drive using|This |Choose |The receipt changed|Google Drive access expired)/.test(message)
        ? message : 'Bloom could not finish the Drive request. Try again.' }, { status, headers });
  }
});
