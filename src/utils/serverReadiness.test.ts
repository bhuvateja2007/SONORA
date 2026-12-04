import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { createSonoraApp } from '../../server';

async function startTestServer(app: Awaited<ReturnType<typeof createSonoraApp>>): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  return await new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo | null;
      if (!addr) {
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
    server.on('error', reject);
  });
}

function extractCookieMap(res: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie') as string]
        : [];

  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0] ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const value = firstPart.slice(eqIdx + 1).trim();
      cookies[name] = value;
    }
  }
  return cookies;
}

function buildCookieHeader(jar: Record<string, string>): string {
  return Object.entries(jar)
    .filter(([, val]) => Boolean(val))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

test('Server Readiness: sealed session + Drive connection survive cold-start restart, logout stops auto-login, unauthorized returns 403', async () => {
  process.env.VERCEL = '1';
  process.env.SONORA_SESSION_SECRET = 'sonora-test-secret-key-at-least-32-chars-long!';
  const originalFetch = globalThis.fetch;
  const fakeDriveToken = 'ya29.test_secret_token_never_leak_to_client';

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({
          email: 'rahulsharrrrrrr@gmail.com',
          email_verified: true,
          name: 'Rahul',
          picture: 'https://example.com/avatar.png',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      return new Response(
        JSON.stringify({
          scope: 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://www.googleapis.com/drive/v3/files?pageSize=1')) {
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };

  let serverA: http.Server | null = null;
  let serverB: http.Server | null = null;

  try {
    const appA = await createSonoraApp();
    const startedA = await startTestServer(appA);
    serverA = startedA.server;
    const baseA = startedA.baseUrl;

    // 1. Unauthorized email must be rejected with HTTP 403
    const unauthRes = await originalFetch(`${baseA}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ email: 'intruder@example.com' }),
    });
    assert.equal(unauthRes.status, 403);
    const unauthJson = (await unauthRes.json()) as { code?: string };
    assert.equal(unauthJson.code, 'OWNER_IDENTITY_MISMATCH');

    // 2. Canonical owner verifies with Google token -> receives sealed HttpOnly cookie, zero token leaks in JSON
    const verifyRes = await originalFetch(`${baseA}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        email: 'rahulsharrrrrrr@gmail.com',
        googleAccessToken: fakeDriveToken,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyText = await verifyRes.text();
    assert.equal(verifyText.includes(fakeDriveToken), false, 'OAuth token must never appear in verify JSON');
    const jar = extractCookieMap(verifyRes);
    assert.ok(jar.sonora_owner_session, 'HttpOnly sealed owner session cookie must be issued');

    // 2b. Connect Google Drive -> promotes session to connected and updates sealed HttpOnly cookie
    const connectRes = await originalFetch(`${baseA}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
        'X-Google-Access-Token': fakeDriveToken,
        Cookie: buildCookieHeader(jar),
      },
      body: JSON.stringify({}),
    });
    assert.equal(connectRes.status, 200);
    const connectText = await connectRes.text();
    assert.equal(connectText.includes(fakeDriveToken), false, 'OAuth token must never leak in drive-connect JSON');
    const connectJson = JSON.parse(connectText) as { ok: boolean; driveSync: { status: string } };
    assert.equal(connectJson.ok, true);
    assert.equal(connectJson.driveSync.status, 'connected');
    Object.assign(jar, extractCookieMap(connectRes));

    // Close instance A completely and boot fresh instance B (cold start / dev server restart simulation)
    await new Promise<void>((resolve) => serverA?.close(() => resolve()));
    serverA = null;

    const appB = await createSonoraApp();
    const startedB = await startTestServer(appB);
    serverB = startedB.server;
    const baseB = startedB.baseUrl;

    // 3. Reloading against brand-new server instance B with sealed cookie stays authenticated & Drive-connected
    const bootRes = await originalFetch(`${baseB}/api/auth/bootstrap`, {
      method: 'GET',
      headers: {
        Cookie: buildCookieHeader(jar),
      },
    });
    assert.equal(bootRes.status, 200);
    const bootText = await bootRes.text();
    assert.equal(bootText.includes(fakeDriveToken), false, 'OAuth token must never leak in bootstrap JSON');
    const bootJson = JSON.parse(bootText) as {
      authenticated: boolean;
      driveSync: { status: string };
    };
    assert.equal(bootJson.authenticated, true);
    assert.equal(bootJson.driveSync.status, 'connected');

    // 4. Explicit logout sets sonora_logged_out=1 and revokes sealed cookie -> reload returns 401
    const logoutRes = await originalFetch(`${baseB}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: buildCookieHeader(jar),
        'X-Sonora-Client': 'sonora-web-v1',
      },
    });
    assert.equal(logoutRes.status, 200);
    const logoutCookies = extractCookieMap(logoutRes);
    assert.equal(logoutCookies.sonora_logged_out, '1');
    Object.assign(jar, logoutCookies);

    const postLogoutBoot = await originalFetch(`${baseB}/api/auth/bootstrap`, {
      method: 'GET',
      headers: {
        Cookie: buildCookieHeader(jar),
      },
    });
    assert.equal(postLogoutBoot.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
    if (serverA) await new Promise<void>((resolve) => serverA?.close(() => resolve()));
    if (serverB) await new Promise<void>((resolve) => serverB?.close(() => resolve()));
  }
});

test('Server Streaming & Prefetch: warm head cache serves 206 Range bytes rapidly without token leaks', async () => {
  process.env.VERCEL = '1';
  process.env.SONORA_SESSION_SECRET = 'sonora-test-secret-key-at-least-32-chars-long!';
  const originalFetch = globalThis.fetch;
  const fakeDriveToken = 'ya29.stream_secret_token_never_leak';
  const testFileId = '1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye';
  const audioPayload = Buffer.alloc(128 * 1024);
  for (let i = 0; i < audioPayload.length; i += 1) {
    audioPayload[i] = (i * 13 + 7) & 0xff;
  }

  let upstreamCallCount = 0;

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({
          email: 'rahulsharrrrrrr@gmail.com',
          email_verified: true,
          name: 'Rahul',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith(`https://www.googleapis.com/drive/v3/files/${testFileId}?alt=media`)) {
      upstreamCallCount += 1;
      const range =
        init?.headers && !Array.isArray(init.headers)
          ? (init.headers as Record<string, string>).Range || (init.headers as Record<string, string>).range
          : undefined;
      const match = range?.match(/^bytes=(\d+)-(\d*)$/);
      const start = match ? Number(match[1]) : 0;
      const end = match && match[2] ? Math.min(Number(match[2]), audioPayload.length - 1) : audioPayload.length - 1;
      const slice = audioPayload.subarray(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Content-Range': `bytes ${start}-${end}/${audioPayload.length}`,
          'Content-Length': String(slice.length),
          'Accept-Ranges': 'bytes',
        },
      });
    }
    return originalFetch(input, init);
  };

  let server: http.Server | null = null;
  try {
    const app = await createSonoraApp();
    const started = await startTestServer(app);
    server = started.server;
    const base = started.baseUrl;

    const verifyRes = await originalFetch(`${base}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        email: 'rahulsharrrrrrr@gmail.com',
        googleAccessToken: fakeDriveToken,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const cookieHeader = buildCookieHeader(extractCookieMap(verifyRes));

    // Pre-warm via /api/owner/drive-prefetch
    const prefetchRes = await originalFetch(`${base}/api/owner/drive-prefetch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
        Cookie: cookieHeader,
      },
      body: JSON.stringify({ fileIds: [testFileId] }),
    });
    assert.equal(prefetchRes.status, 200);
    const prefetchJson = (await prefetchRes.json()) as { ok: boolean; warmed: string[] };
    assert.equal(prefetchJson.ok, true);
    assert.deepEqual(prefetchJson.warmed, [testFileId]);
    assert.equal(upstreamCallCount, 1);

    // Measure cached 206 Range start latency (must hit memory cache with 0 extra upstream Drive fetches)
    const t0 = performance.now();
    const rangeRes = await originalFetch(`${base}/api/owner/drive-stream/${testFileId}`, {
      method: 'GET',
      headers: {
        Cookie: cookieHeader,
        Range: 'bytes=0-65535',
      },
    });
    const elapsedMs = performance.now() - t0;

    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-65535/${audioPayload.length}`);
    assert.equal(upstreamCallCount, 1, 'Warm head-chunk cache hit must avoid extra upstream Drive fetch');
    assert.ok(elapsedMs < 30, `Warm head-chunk range latency expected <30ms, measured ${elapsedMs.toFixed(2)}ms`);

    const received = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(received.length, 65536);
    assert.equal(Buffer.compare(received, audioPayload.subarray(0, 65536)), 0);

    // Verify no Google token in any response header
    for (const [k, v] of rangeRes.headers.entries()) {
      assert.equal(v.includes(fakeDriveToken), false, `Token leaked in header ${k}`);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
  }
});
