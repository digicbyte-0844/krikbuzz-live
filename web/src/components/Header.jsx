import { useAuth } from '../hooks/useAuth.jsx';
import { PushToggle } from './PushToggle.jsx';

const CONNECTION = {
  live: { label: 'Live', cls: 'pill-live' },
  connecting: { label: 'Connecting', cls: 'pill-wait' },
  reconnecting: { label: 'Reconnecting', cls: 'pill-wait' },
  offline: { label: 'Offline', cls: 'pill-off' },
};

export function ConnectionPill({ connection, stale }) {
  const c = CONNECTION[connection] ?? CONNECTION.connecting;
  return (
    <span className={`pill ${c.cls}`} role="status" aria-live="polite">
      <span className="pill-dot" aria-hidden="true" />
      {c.label}
      {stale && connection !== 'live' ? <span className="visually-hidden">, showing last saved score</span> : null}
    </span>
  );
}

export function Header({ connection, stale }) {
  const { user, logout, openDialog } = useAuth();
  return (
    <header className="app-header">
      <div className="wrap">
        <div className="brand">
          <img src="/icon.svg" alt="" width="32" height="32" />
          Krikbuzz Live
        </div>
        <div className="header-actions">
          <ConnectionPill connection={connection} stale={stale} />
          <PushToggle />
          {user ? (
            <div className="user-chip">
              <span className="avatar" aria-hidden="true">
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="user-name">
                {user.name}
                {user.role === 'admin' && <span className="role-tag">admin</span>}
              </span>
              <button type="button" className="btn" onClick={logout}>
                Sign out
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary" onClick={openDialog}>
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
