/**
 * Sign in / create account in a native <dialog>: showModal() gives focus
 * trapping, Escape to close and an inert background for free.
 */
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth.jsx';
import { Icon } from './Icon.jsx';
import { InlineError } from './States.jsx';

const DEMO = {
  fan: { email: 'fan@krikbuzz.live', password: 'Fan@12345' },
  admin: { email: 'admin@krikbuzz.live', password: 'Admin@12345' },
};

export function AuthDialog() {
  const { dialogOpen, closeDialog, login, signup } = useAuth();
  const ref = useRef(null);
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (dialogOpen && !d.open) d.showModal();
    if (!dialogOpen && d.open) d.close();
  }, [dialogOpen]);

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((x) => ({ ...x, [k]: undefined }));
  };

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      if (mode === 'login') await login(form.email, form.password);
      else await signup(form.name, form.email, form.password);
      setForm({ name: '', email: '', password: '' });
      closeDialog();
    } catch (err) {
      if (err.details?.length) setErrors(Object.fromEntries(err.details.map((d) => [d.field, d.message])));
      setError(err.status === 400 ? 'Please fix the highlighted fields.' : err.message);
    } finally {
      setBusy(false);
    }
  }

  const field = (key, label, props) => (
    <div className="field">
      <label htmlFor={`auth-${key}`}>{label}</label>
      <input
        id={`auth-${key}`}
        className="input"
        value={form[key]}
        onChange={set(key)}
        aria-invalid={Boolean(errors[key])}
        aria-describedby={errors[key] ? `auth-${key}-err` : undefined}
        required
        {...props}
      />
      {errors[key] && (
        <p id={`auth-${key}-err`} className="field-error">
          {errors[key]}
        </p>
      )}
    </div>
  );

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="auth-title" onClose={closeDialog}>
      <form onSubmit={submit} noValidate>
        <div className="dialog-head">
          <h2 id="auth-title">{mode === 'login' ? 'Welcome back' : 'Join the stands'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={closeDialog} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        <div className="segmented" role="group" aria-label="Sign in or create account">
          <button type="button" className="segment" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
            Sign in
          </button>
          <button type="button" className="segment" aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
            Create account
          </button>
        </div>

        {mode === 'signup' && field('name', 'Display name', { autoComplete: 'nickname', maxLength: 40 })}
        {field('email', 'Email', { type: 'email', autoComplete: 'email' })}
        {field('password', 'Password', {
          type: 'password',
          autoComplete: mode === 'login' ? 'current-password' : 'new-password',
          minLength: mode === 'signup' ? 8 : undefined,
        })}

        <InlineError>{error}</InlineError>
        {mode === 'signup' && (
          <p className="muted small agree">
            By creating an account you agree to the <a href="/terms">terms</a> and <a href="/privacy">privacy policy</a>.
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
        </button>

        {mode === 'login' && (
          <div className="demo-logins">
            <span className="muted small">Try a demo account:</span>
            <button type="button" className="chip-btn" onClick={() => setForm((f) => ({ ...f, ...DEMO.fan }))}>
              Fan
            </button>
            <button type="button" className="chip-btn" onClick={() => setForm((f) => ({ ...f, ...DEMO.admin }))}>
              Admin
            </button>
          </div>
        )}
      </form>
    </dialog>
  );
}
