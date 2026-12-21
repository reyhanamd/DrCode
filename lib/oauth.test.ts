import test from 'node:test';
import assert from 'node:assert/strict';
import {
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  parseCookieHeader,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from './oauth';

test('createOAuthState and consumeOAuthState enforce single-use and nonce binding', () => {
  const { state, nonce } = createOAuthState();
  assert.equal(state.length, 64);
  assert.equal(nonce.length, 64);

  // Wrong nonce must fail and consume state
  assert.equal(consumeOAuthState(state, 'wrong-nonce'), false);
  assert.equal(consumeOAuthState(state, nonce), false);

  // Fresh state succeeds exactly once
  const fresh = createOAuthState();
  assert.equal(consumeOAuthState(fresh.state, fresh.nonce), true);
  assert.equal(consumeOAuthState(fresh.state, fresh.nonce), false);

  // Missing inputs rejected
  assert.equal(consumeOAuthState(undefined, fresh.nonce), false);
  assert.equal(consumeOAuthState(fresh.state, undefined), false);
});

test('getRedirectUri and isAllowedRequestOrigin strictly derive from APP_URL', () => {
  const prev = process.env['APP_URL'];
  process.env['APP_URL'] = 'https://example-dev.run.app/';
  try {
    assert.equal(getRedirectUri('/auth/callback'), 'https://example-dev.run.app/auth/callback');
    assert.equal(isAllowedRequestOrigin('https://example-dev.run.app'), true);
    assert.equal(isAllowedRequestOrigin('https://other-app.run.app'), false);
    assert.equal(isAllowedRequestOrigin('https://evil.com'), false);
    assert.equal(isAllowedRequestOrigin(undefined), false);
    assert.equal(isAllowedRequestOrigin('not-a-url'), false);
  } finally {
    if (prev === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prev;
  }
});

test('session store saves, retrieves, and deletes server-side tokens', () => {
  const sid = 'test-session-id-123';
  assert.equal(getSessionToken(sid), null);
  saveSessionToken(sid, 'gho_secret_token');
  assert.equal(getSessionToken(sid), 'gho_secret_token');
  deleteSessionToken(sid);
  assert.equal(getSessionToken(sid), null);
});

test('parseCookieHeader extracts exact cookie value', () => {
  const header = 'foo=bar; oauth_session=abc%2B123; baz=qux';
  assert.equal(parseCookieHeader(header, 'oauth_session'), 'abc+123');
  assert.equal(parseCookieHeader(header, 'missing'), undefined);
  assert.equal(parseCookieHeader(null, 'oauth_session'), undefined);
});

test('renderOAuthCallbackHtml escapes script-breaking characters and posts to window.location.origin', () => {
  const html = renderOAuthCallbackHtml(false, '</script><script>alert(1)</script>');
  assert.ok(!html.includes('</script><script>alert(1)'));
  assert.ok(html.includes('window.opener.postMessage(msg, window.location.origin)'));
  const okHtml = renderOAuthCallbackHtml(true);
  assert.ok(okHtml.includes('OAUTH_AUTH_SUCCESS'));
});
