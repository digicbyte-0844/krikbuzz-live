/**
 * Bonus: push notifications for wickets (Web Push + VAPID).
 * Disabled unless VAPID keys are configured. Dead subscriptions (404/410 from
 * the push service) are deleted automatically.
 */
import webpush from 'web-push';
import { log } from '../logger.js';

// The server POSTs to whatever endpoint is stored, so only real browser push
// services are accepted. Anything else would let a visitor aim our server at
// an address of their choice (SSRF).
const PUSH_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge on Android, Samsung Internet
  '.push.services.mozilla.com', // Firefox
  '.notify.windows.com', // Edge on Windows
  '.push.apple.com', // Safari
];

export function isPushEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  return PUSH_HOSTS.some((h) => (h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h));
}

export function createPush({ config, db }) {
  const { publicKey, privateKey, subject } = config.vapid;
  const enabled = Boolean(publicKey && privateKey);
  if (enabled) webpush.setVapidDetails(subject, publicKey, privateKey);

  return {
    enabled,
    publicKey: enabled ? publicKey : null,

    async subscribe(matchId, userId, subscription) {
      await db.query(
        `INSERT INTO push_subscriptions (endpoint, match_id, user_id, subscription) VALUES ($1, $2, $3, $4)
         ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, subscription = EXCLUDED.subscription`,
        [subscription.endpoint, matchId, userId ?? null, JSON.stringify(subscription)],
      );
    },

    async unsubscribe(endpoint) {
      await db.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
    },

    async notifyWicket(ball) {
      if (!enabled) return;
      const { rows } = await db.query(`SELECT endpoint, subscription FROM push_subscriptions WHERE match_id = $1`, [
        ball.matchId,
      ]);
      const payload = JSON.stringify({
        title: `WICKET! ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}`,
        body: `${ball.dismissed} ${ball.wicketKind === 'run out' ? 'run out' : `${ball.wicketKind}, b ${ball.bowler}`} (${ball.score.overs} ov)`,
        tag: `wicket-${ball.matchId}`,
        url: '/',
      });
      await Promise.allSettled(
        rows.map(async (row) => {
          try {
            await webpush.sendNotification(row.subscription, payload, { TTL: 60, timeout: 5000 });
          } catch (err) {
            if (err.statusCode === 404 || err.statusCode === 410) await this.unsubscribe(row.endpoint);
            else log.warn('push failed', { status: err.statusCode });
          }
        }),
      );
    },
  };
}
