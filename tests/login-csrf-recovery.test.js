const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const LOGIN = 'http://192.168.1.200:5555/api/users/kioskMobileLogin';
const message = 'Your session security token is missing or expired. Refresh and try again.';

function fixture(native, answer) {
  const calls = [];
  const respond = async (url, options) => {
    calls.push({ url, ...options });
    return answer(calls.length, new Headers(options.headers));
  };
  const host = {
    location: { href: 'http://localhost/' },
    crypto: require('node:crypto').webcrypto,
    fetch: respond,
    Capacitor: { getPlatform: () => native ? 'android' : 'web', Plugins: {
      LocalNetwork: { request: async options => {
        const response = await respond(options.url, options);
        return { status: response.status, headers: Object.fromEntries(response.headers),
          data: Buffer.from(await response.text()).toString('base64') };
      }, cancelRequest: async () => {} },
    } },
  };
  vm.runInNewContext(fs.readFileSync('assets/common/access.js', 'utf8'),
    { window: host, URL, Headers, Response, Uint8Array, atob, DOMException, module: { exports: {} } });
  return { fetch: host.CaptainFetch, calls };
}
const denied = (body = { code: 'CSRF_TOKEN_MISMATCH', message }, token = 'fresh-token') =>
  Response.json(body, { status: 403, headers: token ? { 'X-CSRF-TOKEN': token } : {} });
const options = { method: 'POST', body: JSON.stringify({ username: 'test', password: 'fixture-only' }) };

for (const native of [false, true]) {
  for (const legacy of [false, true]) {
    test(`${native ? 'Wi-Fi bridge' : 'browser'} login recovers once from ${legacy ? 'legacy' : 'coded'} CSRF rejection`, async () => {
      const f = fixture(native, (_, headers) => headers.get('X-XSRF-TOKEN') === 'fresh-token'
        ? Response.json({ token: 'grant' }) : denied(legacy ? { message } : undefined));
      const response = await f.fetch(LOGIN, options);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { token: 'grant' });
      assert.equal(f.calls.length, 2);
      assert.ok(f.calls.every(call => call.url === LOGIN && call.body === options.body));
      if (!native) assert.ok(f.calls.every(call => call.credentials === 'omit' && call.redirect === 'error'));
    });
  }
}

test('a second CSRF refusal is returned intact without looping', async () => {
  const f = fixture(true, () => denied());
  const response = await f.fetch(LOGIN, options);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).message, message);
  assert.equal(f.calls.length, 2);
});

test('ordinary refusal, missing challenge and failed password are not retried', async () => {
  for (const answer of [() => denied({ message: 'Captain is disabled' }),
    () => denied(undefined, ''), () => Response.json({ message: 'Invalid password' }, { status: 401 })]) {
    const f = fixture(true, answer);
    const response = await f.fetch(LOGIN, options);
    assert.ok(response.status >= 400);
    assert.ok(await response.json());
    assert.equal(f.calls.length, 1);
  }
});

test('orders and lost login replies are never replayed', async () => {
  const order = fixture(true, () => denied());
  assert.equal((await order.fetch(LOGIN.replace('users/kioskMobileLogin', 'sales/qrOrder'), options)).status, 403);
  assert.equal(order.calls.length, 1);
  const lost = fixture(true, () => { throw Error('reply lost'); });
  await assert.rejects(lost.fetch(LOGIN, options), /reply lost/);
  assert.equal(lost.calls.length, 1);
});

test('login recovery preserves cancellation and does not retain the token for another request', async () => {
  const controller = new AbortController();
  const f = fixture(true, () => { controller.abort(); return denied(); });
  await assert.rejects(f.fetch(LOGIN, { ...options, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(f.calls.length, 1);
  const other = fixture(false, () => Response.json({ token: 'grant' }));
  await other.fetch(LOGIN, options);
  assert.equal(new Headers(other.calls[0].headers).has('X-XSRF-TOKEN'), false);
});
