import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { driveFiles, driveReceipts, ensureDriveRoot, openDriveFile, unlinkDriveReceipt, uploadDriveFile, uploadDriveReceipt,
  validateEvidenceMedia, uploadTaskEvidence, readTaskEvidence, embeddedImageMetadata } from '../src/drive.js';
import { decryptAttachment, encryptAttachment } from '../src/attachments.js';

test('the Drive adapter uploads to the Bloom subfolder and does not fetch an outside item', async (context) => {
  const folderMime = 'application/vnd.google-apps.folder';
  const root = 'test-root-123';
  const child = 'test-subfolder-123';
  const legal = 'encrypted-12345';
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url);
    requests.push({ path, options });
    const q = path.searchParams.get('q');
    const data = path.pathname === '/drive/v3/files/' + root ? { id: root, mimeType: folderMime } :
      q?.includes(root) ? { files: [{ id: child, name: 'Attachments' }] } :
      q?.includes(child) ? { files: [
        { id: legal, name: 'note.bloom-attachment', size: '16' },
        { id: 'regular-pdf-1', name: 'statement.pdf', size: '16' }
      ] } : { id: 'new-encrypted' };
    return new Response(JSON.stringify(data), { status: 200 });
  });
  assert.deepEqual((await driveFiles('test-token', root, 'attachments')).map(({ id }) => id), [legal]);
  await assert.rejects(openDriveFile('test-token', root, 'attachments', 'outside-98765'), /unavailable/);
  assert.ok(requests.every(({ path }) => !path.pathname.includes('outside-98765')));
  await uploadDriveFile('test-token', root, 'attachments', new File(['encrypted fixture'], 'note.bloom-attachment'));
  const upload = requests.at(-1);
  assert.match(upload.path.pathname, /upload\/drive\/v3\/files/);
  assert.match(await upload.options.body.text(), /"parents":\["test-subfolder-123"\]/);
});

test('a general attachment round-trips without plaintext in its envelope', async () => {
  const data = 'synthetic PDF contents';
  const sealed = await encryptAttachment(new File([data], 'private.pdf'), '', 'family attachment test password', '2026-11-23');
  assert.match(sealed.name, /-attachment\.bloom-attachment$/);
  assert.ok(!(await sealed.text()).includes(data));
  const opened = await decryptAttachment(sealed, 'family attachment test password');
  assert.equal(opened.name, 'private.pdf');
  assert.equal(await opened.text(), data);
});

test('Dev and production link separate folders even with the same Google account', async (context) => {
  const folders = [];
  const matching = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'POST') {
      const folder = { id: 'folder-' + (folders.length + 1), ...JSON.parse(options.body) };
      folders.push(folder);
      return Response.json({ id: folder.id });
    }
    const query = new URL(url).searchParams.get('q');
    const family = /value='([^']+)'/.exec(query)?.[1];
    matching.push(family);
    return Response.json({ files: folders.filter(({ appProperties }) => appProperties.bloomFamily === family) });
  });

  const token = 'fixture';
  const prodFamily = 'prod-family-01';
  const devFamily = 'dev-family-01';
  const production = await ensureDriveRoot(token, prodFamily);
  const preview = await ensureDriveRoot(token, devFamily, true);
  assert.notEqual(preview, production);
  assert.deepEqual(folders.map(({ name }) => name), ['Bloom', 'Bloom (Dev)']);
  assert.deepEqual(matching, [prodFamily, devFamily]);
  assert.equal(await ensureDriveRoot(token, devFamily, true), preview);
  assert.equal(folders.length, 2);
});

test('receipts stay in the linked private Receipts folder and unlinking leaves the file in Drive', async (context) => {
  const root = 'private-root-123';
  const parent = 'private-receipts-123';
  const id = 'private-receipt-123';
  const record = 'expense-123';
  let broad = false;
  let linked = false;
  const calls = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const query = parsed.searchParams.get('q') ?? '';
    calls.push(options.method ?? 'GET');
    if (path.endsWith('/permissions')) {
      return Response.json({ permissions: [{ type: broad ? 'anyone' : 'user' }] });
    }
    if (path.endsWith('/' + root)) return Response.json({ id: root, mimeType: 'application/vnd.google-apps.folder' });
    if (query.includes("name = 'Receipts'")) return Response.json({ files: [{ id: parent }] });
    if (query.includes(parent)) {
      assert.match(query, /bloomReceipt/);
      assert.match(query, /expense-123/);
      return Response.json({ files: linked ? [{ id, name: 'shop.pdf', mimeType: 'application/pdf', size: '12' }] : [] });
    }
    if (options.method === 'POST') {
      assert.match(await options.body.text(), /"parents":\["private-receipts-123"\]/);
      assert.match(await options.body.text(), /"appProperties":\{"bloomReceipt":"expense-123"\}/);
      linked = true;
      return Response.json({ id, name: 'shop.pdf' });
    }
    assert.equal(options.method, 'PATCH');
    assert.equal(path, '/drive/v3/files/' + id);
    assert.deepEqual(JSON.parse(options.body), { appProperties: { bloomReceipt: null } });
    linked = false;
    return Response.json({ id });
  });
  const file = new File(['%PDF fixture'], 'shop.pdf', { type: 'application/pdf' });
  broad = true;
  await assert.rejects(uploadDriveReceipt('test-token', root, record, file), /specific people/);
  assert.ok(!calls.includes('POST'));
  broad = false;
  const receipt = await uploadDriveReceipt('test-token', root, record, file);
  assert.equal(receipt.url, 'https://drive.google.com/file/d/' + id + '/view');
  await assert.rejects(unlinkDriveReceipt('test-token', root, record, 'outside-98765'), /unavailable/);
  assert.deepEqual(await driveReceipts('test-token', root, record), [receipt]);
  await unlinkDriveReceipt('test-token', root, record, id);
  assert.deepEqual(await driveReceipts('test-token', root, record), []);
  assert.ok(!calls.includes('DELETE'));
});

test('large receipt photos use a Drive upload session limited to the Drive endpoint', async (context) => {
  const root = 'private-root-123';
  const parent = 'private-receipts-123';
  const upload = 'https://www.googleapis.com/upload/drive/v3/files';
  const session = upload + '?uploadType=resumable&upload_id=test-fixture';
  const file = new File([new Uint8Array(6_000_000)], 'phone.jpg', { type: 'image/jpeg' });
  let sessionUrl = 'https://example.org/upload?upload_id=test-fixture';
  let written = false;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url);
    if (path.pathname.endsWith('/permissions')) return Response.json({ permissions: [{ type: 'user' }] });
    if (path.pathname.endsWith('/' + root)) return Response.json({ mimeType: 'application/vnd.google-apps.folder' });
    if (path.searchParams.has('q')) return Response.json({ files: [{ id: parent }] });
    if (options.method === 'POST') {
      assert.ok(url.startsWith(upload + '?uploadType=resumable'));
      assert.equal(options.headers['X-Upload-Content-Length'], '6000000');
      assert.deepEqual(JSON.parse(options.body).appProperties, { bloomReceipt: 'expense-123' });
      return new Response(null, { headers: { Location: sessionUrl } });
    }
    assert.equal(options.method, 'PUT');
    assert.equal(url, session);
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, file);
    written = true;
    return Response.json({ id: 'private-receipt-123' });
  });

  await assert.rejects(uploadDriveReceipt('test-token', root, 'expense-123', file), /start the upload/);
  assert.equal(written, false);
  sessionUrl = session;
  await uploadDriveReceipt('test-token', root, 'expense-123', file);
  assert.equal(written, true);
});

test('task proof uploads require valid media, owner-only Drive permissions and a scoped proof file', async (context) => {
  const root = 'private-root-123';
  const folder = 'task-evidence-123';
  const id = 'proof-drive-123';
  const proof = '82100000-0000-4000-8000-000000000009';
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x11])], 'capture.jpg', { type: 'image/jpeg' });
  let uploaded;
  let shared = true;
  let downloads = 0;
  let uploads = 0;
  await assert.rejects(validateEvidenceMedia('photo', new File(['<html>'], 'fake.jpg', { type: 'image/jpeg' })), /valid photo/);
  await assert.rejects(validateEvidenceMedia('video', file), /supported photo/);
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const query = parsed.searchParams.get('q') ?? '';
    if (path.endsWith('/permissions')) return Response.json({ permissions: [{ type: 'user', role: 'owner' }, ...(shared ? [{ type: 'user', role: 'reader' }] : [])] });
    if (query.includes("name = 'Task evidence'")) return Response.json({ files: [{ id: folder }] });
    if (query.includes('bloomProof')) return Response.json({ files: uploaded ? [{ id, mimeType: file.type, size: String(file.size) }] : [] });
    if (path.startsWith('/upload/')) {
      uploads++;
      const body = await options.body.text();
      assert.ok(body.includes('"parents":["' + folder + '"]'));
      const hash = /"bloomProofHash":"([0-9a-f]{64})"/.exec(body)?.[1];
      assert.ok(hash);
      uploaded = { bloomProof: proof, bloomProofHash: hash };
      return Response.json({ id, mimeType: file.type, size: String(file.size) });
    }
    if (path.endsWith('/' + id) && parsed.searchParams.get('alt') === 'media') { downloads++; return new Response(file); }
    if (path.endsWith('/' + id)) return Response.json({ id, parents: [folder], mimeType: file.type, size: String(file.size), appProperties: uploaded });
    throw new Error('Unexpected Drive proof request');
  });
  await assert.rejects(uploadTaskEvidence('token', root, proof, 'photo', file), /only its Google account owner/);
  assert.equal(uploads, 0);
  shared = false;
  assert.equal(await uploadTaskEvidence('token', root, proof, 'photo', file), id);
  assert.equal(await uploadTaskEvidence('token', root, proof, 'photo', file), id);
  assert.equal(uploads, 1);
  await assert.rejects(readTaskEvidence('token', root, '82100000-0000-4000-8000-000000000010', id, file.type, file.size), /unavailable/);
  assert.equal(downloads, 0);
  assert.deepEqual(new Uint8Array(await (await readTaskEvidence('token', root, proof, id, file.type, file.size)).arrayBuffer()), new Uint8Array(await file.arrayBuffer()));
  assert.equal(downloads, 1);
});

test('task proof photos must arrive without EXIF, XMP or text metadata, and HEIC is refused', async () => {
  const jpeg = (...segments) => new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9]);
  const segment = (marker, body) => [0xff, marker, 0x00, body.length + 2, ...body];
  const exif = [...new TextEncoder().encode('Exif\0\0GPS')];
  const jfif = [...new TextEncoder().encode('JFIF\0')];
  const clean = jpeg(segment(0xe0, jfif), segment(0xdb, [0, 1, 2]));
  const tagged = jpeg(segment(0xe0, jfif), segment(0xe1, exif));
  assert.equal(embeddedImageMetadata(clean, 'image/jpeg'), false);
  assert.equal(embeddedImageMetadata(tagged, 'image/jpeg'), true);
  assert.equal(embeddedImageMetadata(jpeg(segment(0xed, [1, 2])), 'image/jpeg'), true);
  await validateEvidenceMedia('photo', new File([clean], 'photo.jpg', { type: 'image/jpeg' }));
  await assert.rejects(validateEvidenceMedia('photo', new File([tagged], 'photo.jpg', { type: 'image/jpeg' })), /location or device details/);

  const chunk = (type, body = []) => [0, 0, 0, body.length, ...new TextEncoder().encode(type), ...body, 0, 0, 0, 0];
  const png = (...chunks) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunks.flat()]);
  assert.equal(embeddedImageMetadata(png(chunk('IHDR', [1]), chunk('IDAT', [2]), chunk('IEND')), 'image/png'), false);
  assert.equal(embeddedImageMetadata(png(chunk('IHDR', [1]), chunk('eXIf', [2]), chunk('IEND')), 'image/png'), true);
  assert.equal(embeddedImageMetadata(png(chunk('IHDR', [1]), chunk('iTXt', [2]), chunk('IEND')), 'image/png'), true);

  const riff = (type, size) => [...new TextEncoder().encode(type), size, 0, 0, 0, ...new Array(size + (size % 2)).fill(0)];
  const webp = (...chunks) => new Uint8Array([...new TextEncoder().encode('RIFF'), 0, 0, 0, 0, ...new TextEncoder().encode('WEBP'), ...chunks.flat()]);
  assert.equal(embeddedImageMetadata(webp(riff('VP8X', 10), riff('VP8 ', 3)), 'image/webp'), false);
  assert.equal(embeddedImageMetadata(webp(riff('VP8X', 10), riff('EXIF', 3)), 'image/webp'), true);
  assert.equal(embeddedImageMetadata(webp(riff('VP8X', 10), riff('XMP ', 4)), 'image/webp'), true);

  const heic = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0]);
  await assert.rejects(validateEvidenceMedia('photo', new File([heic], 'photo.heic', { type: 'image/heic' })), /converts photos to JPEG/);
});
