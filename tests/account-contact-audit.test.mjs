import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Offline only: the Firebase Auth boundary is mocked; no reset email is sent.
function loadAuth({ resetError = null } = {}) {
  const calls = [];
  const auth = { currentUser: null };
  const context = vm.createContext({
    console, auth, db: {}, authReady: Promise.resolve(),
    sendPasswordResetEmail: async (instance, email) => { calls.push({ instance, email }); if (resetError) throw resetError; },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, window: { dispatchEvent() {} }, CustomEvent: class {}
  });
  const source = readFileSync(new URL('../auth.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/export (?=(?:const|async function|function)\b)/g, '');
  vm.runInContext(source, context);
  return { context, calls, auth };
}

test('password reset uses Firebase Auth via a mocked boundary and never enumerates accounts', async () => {
  const ok = loadAuth();
  const sent = await ok.context.requestPasswordReset('  shopper@example.com ');
  assert.deepEqual(ok.calls.map(call => call.email), ['shopper@example.com']);
  assert.equal(ok.calls[0].instance, ok.auth);
  const missing = loadAuth({ resetError: Object.assign(new Error('private'), { code: 'auth/user-not-found' }) });
  assert.equal(await missing.context.requestPasswordReset('nobody@example.com'), sent, 'unknown account gets the identical response');
  assert.match(sent, /If an account uses that email/);
});

test('password reset rejects bad input locally and maps provider errors to safe copy', async () => {
  const h = loadAuth();
  for (const email of ['', '   ', 'not-an-email', 'a@b', `${'a'.repeat(250)}@x.com`]) await assert.rejects(h.context.requestPasswordReset(email), /email address/i);
  assert.equal(h.calls.length, 0, 'invalid input never reaches Firebase');
  for (const [code, pattern] of [['auth/too-many-requests', /wait/i], ['auth/network-request-failed', /connection/i], ['auth/internal-error', /unavailable/i]]) {
    const failing = loadAuth({ resetError: Object.assign(new Error('private SDK detail'), { code }) });
    await assert.rejects(failing.context.requestPasswordReset('shopper@example.com'), error => pattern.test(error.message) && !/private/.test(error.message));
  }
});

test('account page exposes reset and the market banner without autofocus', () => {
  const html = readFileSync('account.html', 'utf8');
  assert.match(html, /<button[^>]*id="reset-password"[^>]*type="button"[^>]*>Forgot password\?<\/button>/);
  assert.match(html, /<script src="market-banner\.js"><\/script>/);
  assert.match(html, /account\.js\?v=4/);
  assert.doesNotMatch(html, /autofocus/);
  assert.match(readFileSync('account.js', 'utf8'), /auth\.js\?v=4/);
});

test('reset button calls the helper, disables while sending and reports the safe status', async () => {
  const handlers = {}; const elements = new Map(); let requested;
  const node = id => {
    if (!elements.has(id)) elements.set(id, { id, innerHTML: '', textContent: '', hidden: false, disabled: false, addEventListener(type, fn) { handlers[`${id}:${type}`] = fn; } });
    return elements.get(id);
  };
  node('email-auth-form').elements = { 'auth-email': { value: 'shopper@example.com', focus() {} }, 'auth-password': { value: '' } };
  const timers = [];
  const context = vm.createContext({
    document: { getElementById: node, querySelectorAll: () => [] }, window: {}, setTimeout: fn => timers.push(fn), watchUser() {}, getUserOrders: async () => [],
    requestPasswordReset: async value => { requested = value; assert.equal(node('reset-password').disabled, true); return 'SAFE STATUS'; }
  });
  vm.runInContext(readFileSync(new URL('../account.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, ''), context);
  await handlers['reset-password:click']();
  assert.equal(requested, 'shopper@example.com');
  assert.equal(node('auth-message').textContent, 'SAFE STATUS');
  assert.equal(node('reset-password').disabled, true, 'brief cooldown discourages repeated sends');
  timers.forEach(fn => fn());
  assert.equal(node('reset-password').disabled, false);
});

test('reset failures re-enable the button immediately and show the error', async () => {
  const handlers = {}; const elements = new Map();
  const node = id => {
    if (!elements.has(id)) elements.set(id, { id, innerHTML: '', textContent: '', hidden: false, disabled: false, addEventListener(type, fn) { handlers[`${id}:${type}`] = fn; } });
    return elements.get(id);
  };
  node('email-auth-form').elements = { 'auth-email': { value: '', focus() {} }, 'auth-password': { value: '' } };
  const context = vm.createContext({
    document: { getElementById: node, querySelectorAll: () => [] }, window: {}, setTimeout() {}, watchUser() {}, getUserOrders: async () => [],
    requestPasswordReset: async () => { throw new Error('Enter the email address you use to sign in.'); }
  });
  vm.runInContext(readFileSync(new URL('../account.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, ''), context);
  await handlers['reset-password:click']();
  assert.match(node('auth-message').textContent, /email address/);
  assert.equal(node('reset-password').disabled, false);
});

test('contact external links are isolated and announce a new tab', () => {
  const html = readFileSync('contact.html', 'utf8');
  const blank = html.match(/<a\b[^>]*target="_blank"[^>]*>/g) || [];
  assert.ok(blank.length >= 2);
  for (const link of blank) {
    assert.match(link, /rel="[^"]*\bnoopener\b[^"]*"/, link);
    assert.match(link, /rel="[^"]*\bnoreferrer\b[^"]*"/, link);
    assert.match(link, /aria-label="[^"]*new tab[^"]*"/i, link);
  }
});

test('App Check stays enforced but no longer runs an eager page-load exchange', () => {
  const source = readFileSync('store.js', 'utf8');
  assert.match(source, /isTokenAutoRefreshEnabled:\s*false/);
  assert.match(source, /await requireCommerceAttestation\(\);\s*try \{ return await paymentIntentCallable/);
  assert.match(source, /await requireCommerceAttestation\(\);\s*try \{ return await preorderCallable/);
  assert.match(source, /getToken\(commerceAppCheck, false\)/);
  assert.doesNotMatch(source, /FIREBASE_APPCHECK_DEBUG_TOKEN|setTokenAutoRefreshEnabled/);
  const functions = readFileSync('firebase/functions/index.js', 'utf8');
  assert.match(functions, /runWith\(\{[^}]*\benforceAppCheck\b/);
  assert.match(functions, /exports\.createPreorder = callable\(commerce\.createPreorder, \[\], true\)/);
});
