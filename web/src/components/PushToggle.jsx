/** Bonus: wicket alerts through Web Push. Hidden when the server or browser can't do push. */
import { useEffect, useState } from 'react';
import { Icon } from './Icon.jsx';
import { api, MATCH_ID } from '../lib/api.js';

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function PushToggle() {
  const [key, setKey] = useState(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;

  useEffect(() => {
    if (!supported) return;
    api('/api/push/public-key')
      .then((r) => r.enabled && setKey(r.publicKey))
      .catch(() => {});
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setOn(Boolean(sub)))
      .catch(() => {});
  }, [supported]);

  if (!supported || !key) return null;

  async function toggle() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: existing.endpoint } });
        await existing.unsubscribe();
        setOn(false);
        return;
      }
      if ((await Notification.requestPermission()) !== 'granted') return;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
      await api('/api/push/subscribe', { method: 'POST', body: { matchId: MATCH_ID, subscription: sub.toJSON() } });
      setOn(true);
    } catch {
      /* permission denied or push service unavailable: leave it off */
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`btn btn-icon ${on ? 'is-on' : ''}`}
      aria-pressed={on}
      onClick={toggle}
      disabled={busy}
      title={on ? 'Wicket alerts on' : 'Get wicket alerts'}
    >
      <Icon name={on ? 'bell' : 'bellOff'} />
      <span className="visually-hidden">Wicket alerts</span>
    </button>
  );
}
