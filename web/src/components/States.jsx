/** Loading, empty and error states shared by every panel. */

export function Skeleton({ lines = 3, className = '' }) {
  return (
    <div className={`skeleton-group ${className}`} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton" style={{ width: `${90 - i * 17}%` }} />
      ))}
    </div>
  );
}

export function LoadingPanel({ label = 'Loading' }) {
  return (
    <div className="panel-state" role="status">
      <span className="visually-hidden">{label}…</span>
      <Skeleton lines={4} />
    </div>
  );
}

export function EmptyState({ icon = '🏏', title, children, action }) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">{icon}</div>
      <p className="empty-title">{title}</p>
      {children && <p className="empty-text">{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', message, onRetry }) {
  return (
    <div className="error-state" role="alert">
      <div className="empty-icon" aria-hidden="true">⚠️</div>
      <p className="empty-title">{title}</p>
      {message && <p className="empty-text">{message}</p>}
      {onRetry && (
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function InlineError({ children }) {
  if (!children) return null;
  return (
    <p className="inline-error" role="alert">
      {children}
    </p>
  );
}
