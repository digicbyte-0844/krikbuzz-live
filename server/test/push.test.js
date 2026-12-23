import { test } from 'node:test';
import assert from 'node:assert/strict';
import webpush from 'web-push';
import { isPushEndpoint } from '../src/push/webpush.js';
import { startTestServer } from './helpers.js';

test('isPushEndpoint accepts browser push services only', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-pn1p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/abc',
  ]) assert.equal(isPushEndpoint(ok), true, ok);
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://169.254.169.254/opc/v2/',
    'https://redis:6379/',
    'https://evil.example/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.example/',
    'https://evilnotify.windows.com.example/',
    'https://fcm.googleapis.com:8443/x',
    'https://fcm.googleapis.com@evil.example/',
    'not a url',
  ]) assert.equal(isPushEndpoint(bad), false, bad);
});

test('subscribe: stores a browser subscription and rejects other addresses', async () => {
  const keys = webpush.generateVAPIDKeys();
  const t = await startTestServer({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey });
  try {
    const subscribe = (endpoint) =>
      t.api('POST', '/api/push/subscribe', {
        body: { matchId: 'demo', subscription: { endpoint, keys: { p256dh: 'x', auth: 'y' } } },
      });
    assert.equal((await t.api('GET', '/api/push/public-key')).body.publicKey, keys.publicKey);
    assert.equal((await subscribe('https://fcm.googleapis.com/fcm/send/abc')).status, 201);
    assert.equal((await subscribe('https://169.254.169.254/')).status, 400);
  } finally {
    await t.close();
  }
});
