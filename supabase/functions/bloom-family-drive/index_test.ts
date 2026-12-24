import assert from 'node:assert/strict';

Deno.test('connecting Drive succeeds when PostgREST returns an empty confirmation', async () => {
  const project = 'https://drive-test.supabase.example';
  const origin = 'https://dev.bloom.example';
  const family = '11111111-1111-4111-8111-111111111111';
  const owner = '22222222-2222-4222-8222-222222222222';
  const folderId = 'private-test-folder';
  const variables = {
    SUPABASE_URL: project,
    SUPABASE_ANON_KEY: 'test-public-key',
    SUPABASE_SERVICE_ROLE_KEY: 'test-server-key',
    BLOOM_DRIVE_ORIGIN: origin,
    BLOOM_DRIVE_CLIENT_ID: 'test-google-id',
    BLOOM_DRIVE_CLIENT_SECRET: 'test-google-secret',
    BLOOM_DRIVE_TOKEN_KEY: btoa('\0'.repeat(32)),
  };
  const previous = Object.keys(variables).map((name) => [name, Deno.env.get(name)] as const);
  const originalFetch = globalThis.fetch;
  const serve = Object.getOwnPropertyDescriptor(Deno, 'serve')!;
  let handle: ((request: Request) => Promise<Response>) | undefined;
  let saved = false;
  let proofWrites = 0;
  const proof = '33333333-3333-4333-8333-333333333333';
  try {
    for (const [name, value] of Object.entries(variables)) Deno.env.set(name, value);
    Object.defineProperty(Deno, 'serve', { configurable: true, value: (handler: typeof handle) => { handle = handler; } });
    globalThis.fetch = async (input, options) => {
      const url = new URL(String(input));
      switch (url.origin + url.pathname) {
        case project + '/rest/v1/rpc/bloom_drive_request':
          return Response.json({ family, user: owner, folderId, managed: saved, canConnect: true });
        case project + '/rest/v1/rpc/bloom_drive_save_secret': {
          assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer test-server-key');
          const body = JSON.parse(String(options?.body));
          assert.equal(body.p_previous, folderId);
          assert.equal(body.p_folder, folderId);
          assert.ok(body.p_credential && !body.p_credential.includes('test-refresh-token'));
          saved = true;
          return new Response(null, { status: 204 });
        }
        case project + '/rest/v1/rpc/bloom_evidence_request': {
          assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer test-owner-session');
          const body = JSON.parse(String(options?.body));
          if (body.p_record === 'outside-task') return new Response(null, { status: 403 });
          assert.equal(body.p_action, 'upload');
          assert.equal(body.p_id, proof);
          return Response.json({ family, user: owner, folderId: null, managed: false, requirement: 'gps', gps: true, existing: null });
        }
        case project + '/rest/v1/rpc/bloom_evidence_save': {
          assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer test-server-key');
          const body = JSON.parse(String(options?.body));
          assert.equal(body.p_drive_id, null);
          assert.equal(body.p_drive_root, null);
          assert.equal(body.p_size, 0);
          assert.equal(body.p_latitude, 17.4);
          proofWrites++;
          return Response.json({ id: body.p_id, task: body.p_record, mediaType: null });
        }
        case 'https://oauth2.googleapis.com/token':
          return Response.json({ access_token: 'test-access-token', refresh_token: 'test-refresh-token',
            scope: 'https://www.googleapis.com/auth/drive.file' });
        case 'https://www.googleapis.com/drive/v3/files/' + folderId:
          return Response.json({ mimeType: 'application/vnd.google-apps.folder', ownedByMe: true,
            appProperties: { bloomFamily: family } });
        case 'https://www.googleapis.com/drive/v3/files/' + folderId + '/permissions':
          return Response.json({ permissions: [{ type: 'user' }] });
        default: throw new Error('Unexpected request to ' + url.pathname);
      }
    };

    await import('./index.ts');
    assert.ok(handle);
    function request(body: string) {
      return new Request(project + '/functions/v1/bloom-family-drive', {
        method: 'POST', headers: { origin, authorization: 'Bearer test-owner-session',
          'content-type': 'application/json', 'x-bloom-drive': '1' }, body,
      });
    }
    const response = await handle(request(JSON.stringify({ action: 'connect', code: 'test-oauth-code' })));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { folderId, managed: true, canConnect: true, configured: true });
    assert.ok(saved);

    const malformed = await handle(request('{'));
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'Invalid Drive request.' });

    const evidence = { action: 'evidence-upload', record: 'check-in', id: proof, occurrence: 'done:check-in:undated',
      capturedAt: new Date().toISOString(), latitude: 17.4, longitude: 78.5, accuracy: 15 };
    assert.equal((await handle(request(JSON.stringify({ ...evidence, latitude: undefined })))).status, 400);
    assert.equal((await handle(request(JSON.stringify({ ...evidence, record: 'outside-task' })))).status, 403);
    assert.equal(proofWrites, 0);
    const gps = await handle(request(JSON.stringify(evidence)));
    assert.equal(gps.status, 200);
    assert.equal((await gps.json()).id, proof);
    assert.equal(proofWrites, 1);
  } finally {
    globalThis.fetch = originalFetch;
    Object.defineProperty(Deno, 'serve', serve);
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
