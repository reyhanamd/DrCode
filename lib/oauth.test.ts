import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRODUCTION_DOMAIN,
  getAppUrl,
  resolveRedirectUriForRequest,
  createOAuthState,
  consumeOAuthStateWithMeta,
  upsertCredentialSession,
  getCredentialSession,
  clearCredentialFields,
  maskSecretHint,
  encryptCredentialVault,
  decryptCredentialVault,
} from './oauth';

test('PRODUCTION_DOMAIN and redirect URI resolution prioritize drcode03.vercel.app cleanly', () => {
  assert.equal(PRODUCTION_DOMAIN, 'https://drcode03.vercel.app');

  const prevApp = process.env['APP_URL'];
  const prevPub = process.env['NEXT_PUBLIC_APP_URL'];
  delete process.env['APP_URL'];
  delete process.env['NEXT_PUBLIC_APP_URL'];
  try {
    assert.equal(getAppUrl(), 'https://drcode03.vercel.app');
    assert.equal(
      resolveRedirectUriForRequest({
        origin: 'https://drcode03.vercel.app',
        host: 'drcode03.vercel.app',
      }),
      'https://drcode03.vercel.app/auth/callback'
    );
    assert.equal(
      resolveRedirectUriForRequest({
        origin: 'https://ais-dev-jbbyy2wuz2676d7v275p3f-799205699644.asia-southeast1.run.app',
        host: 'ais-dev-jbbyy2wuz2676d7v275p3f-799205699644.asia-southeast1.run.app',
      }),
      'https://drcode03.vercel.app/auth/callback'
    );
  } finally {
    if (prevApp !== undefined) process.env['APP_URL'] = prevApp;
    if (prevPub !== undefined) process.env['NEXT_PUBLIC_APP_URL'] = prevPub;
  }
});

test('createOAuthState and consumeOAuthStateWithMeta validate CSRF nonce once', () => {
  const { state, nonce, redirectUri } = createOAuthState('/');
  assert.equal(redirectUri, 'https://drcode03.vercel.app/auth/callback');

  const valid = consumeOAuthStateWithMeta(state, nonce);
  assert.equal(valid.valid, true);
  assert.equal(valid.redirectUri, 'https://drcode03.vercel.app/auth/callback');

  // Reusing same state fails
  const replay = consumeOAuthStateWithMeta(state, nonce);
  assert.equal(replay.valid, false);
});

test('credential session helpers store, mask, and clear GitHub PAT cleanly', () => {
  const { credId } = upsertCredentialSession(undefined, {
    githubToken: 'ghp_1234567890abcdef1234',
  });
  const stored = getCredentialSession(credId);
  assert.equal(stored?.githubToken, 'ghp_1234567890abcdef1234');
  assert.equal(maskSecretHint(stored?.githubToken), 'ghp_••••1234');

  clearCredentialFields(credId, ['github']);
  assert.equal(getCredentialSession(credId), null);
});

test('encryptCredentialVault and decryptCredentialVault persist tokens statelessly and reject tampering', () => {
  const sealed = encryptCredentialVault({
    githubToken: 'ghp_statelessvaulttoken9988',
    githubLogin: 'octocat',
    authSource: 'pat',
  });
  const opened = decryptCredentialVault(sealed);
  assert.equal(opened?.githubToken, 'ghp_statelessvaulttoken9988');
  assert.equal(opened?.githubLogin, 'octocat');
  assert.equal(opened?.authSource, 'pat');

  // Tampering invalidates GCM auth tag
  const tampered = `${sealed.slice(0, -2)}AA`;
  assert.equal(decryptCredentialVault(tampered), null);
});
