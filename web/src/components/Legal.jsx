/**
 * Privacy policy and terms. Every statement here describes what the code does,
 * so update these pages together with the code (tables: server/src/db/schema.sql).
 */
import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../hooks/useAuth.jsx';
import { InlineError } from './States.jsx';
import { Page } from './Page.jsx';

const UPDATED = '23 December 2026';
const CONTACT = 'https://github.com/digicbyte-0844/krikbuzz-live/issues';

const Contact = () => (
  <section>
    <h2>Contact</h2>
    <p>
      Questions or problems? <a href={CONTACT}>Open an issue on GitHub</a>. Issues are public, so please leave out
      personal details.
    </p>
  </section>
);

function DeleteAccount() {
  const { user, logout } = useAuth();
  const [step, setStep] = useState('idle'); // idle | confirm | busy | done
  const [error, setError] = useState('');

  async function remove() {
    setStep('busy');
    setError('');
    try {
      await api('/api/auth/me', { method: 'DELETE' });
      setStep('done');
      logout();
    } catch (err) {
      setError(err.message);
      setStep('idle');
    }
  }

  if (step === 'done') return <p role="status">Your account and its data have been deleted.</p>;
  if (!user) return <p>To delete your account, sign in on the match page, then come back here.</p>;
  return (
    <div className="delete-account">
      {step === 'idle' ? (
        <button type="button" className="btn" onClick={() => setStep('confirm')}>
          Delete my account
        </button>
      ) : (
        <>
          <p role="alert">
            Delete the account <strong>{user.name}</strong>, with its predictions, points and chat messages? This cannot be
            undone.
          </p>
          <button type="button" className="btn btn-danger" onClick={remove} disabled={step === 'busy'}>
            {step === 'busy' ? 'Deleting…' : 'Yes, delete it'}
          </button>{' '}
          <button type="button" className="btn" onClick={() => setStep('idle')} disabled={step === 'busy'}>
            Keep it
          </button>
        </>
      )}
      <InlineError>{error}</InlineError>
    </div>
  );
}

export function Privacy() {
  return (
    <Page>
      <article className="card legal">
        <h1>Privacy policy</h1>
        <p className="muted">Last updated {UPDATED}</p>
        <p>
          Krikbuzz Live is a demo project built for a coding contest. You can follow the match and ask questions without an
          account. There are no ads and no tracking, and we do not sell your data.
        </p>

        <section>
          <h2>What we store</h2>
          <ul>
            <li>
              <strong>Your account:</strong> name, email address and a scrambled (hashed) password. We cannot read your
              password, and we do not send you email.
            </li>
            <li>
              <strong>What you do:</strong> your predictions, points and chat messages. Everyone can see your name, points
              and chat messages.
            </li>
            <li>
              <strong>Wicket alerts:</strong> if you turn them on, the address your browser gives us for sending them.
              Turning alerts off deletes it.
            </li>
            <li>
              <strong>Your IP address:</strong> used for about a minute to stop too many requests. It is not in our
              database, but the server's error log can include it if a request fails.
            </li>
          </ul>
        </section>

        <section>
          <h2>What stays on your device</h2>
          <p>
            We do not use cookies. Your browser stores your sign-in and the last scorecard, so the app works offline.
            Signing out removes the sign-in.
          </p>
        </section>

        <section>
          <h2>Who else handles data</h2>
          <ul>
            <li>
              <strong>AI service:</strong> chat messages (to check for abuse) and the questions you ask are sent to an
              outside AI service, currently Groq. We do not send your name or email, so please don't type personal details.
            </li>
            <li>
              <strong>Voice questions:</strong> your browser turns speech into text and may use its maker's servers. We
              receive only the text.
            </li>
            <li>
              <strong>Wicket alerts:</strong> delivered through your browser maker's push service.
            </li>
            <li>
              <strong>Hosting:</strong> the site and its database run on Oracle Cloud.
            </li>
          </ul>
        </section>

        <section>
          <h2>How long we keep it</h2>
          <p>
            Until you delete your account or the demo is taken down. Daily backups are replaced after three days, so
            deleted data can remain in them for that long.
          </p>
        </section>

        <section>
          <h2>Delete your data</h2>
          <DeleteAccount />
        </section>
        <Contact />
      </article>
    </Page>
  );
}

export function Terms() {
  return (
    <Page>
      <article className="card legal">
        <h1>Terms and conditions</h1>
        <p className="muted">Last updated {UPDATED}</p>
        <p>By using Krikbuzz Live you agree to these terms. If you don't agree, please don't use it.</p>

        <section>
          <h2>What this is</h2>
          <p>
            A demo project built for a coding contest. The match is simulated: the teams, players and scores are made up,
            and it is not connected to any real team, league or broadcaster.
          </p>
        </section>

        <section>
          <h2>Your account</h2>
          <ul>
            <li>Use a password you don't use anywhere else, and keep it to yourself.</li>
            <li>If you are under 18, ask a parent or guardian before you sign up.</li>
            <li>The Fan and Admin demo accounts are shared, so don't put anything private in them.</li>
          </ul>
        </section>

        <section>
          <h2>Chat rules</h2>
          <p>
            No abuse, hate, threats, sexual content, spam, scams or other people's personal details. Messages are checked
            automatically, and we may remove messages or accounts that break these rules.
          </p>
        </section>

        <section>
          <h2>Predictions</h2>
          <p>
            Predictions are for fun. Points have no cash value, there are no prizes, and nothing here is betting or betting
            advice.
          </p>
        </section>

        <section>
          <h2>AI content</h2>
          <p>
            Commentary, summaries and some answers are written by AI. They are checked against the match data, but they can
            still be wrong.
          </p>
        </section>

        <section>
          <h2>Fair use</h2>
          <p>Don't try to break into the site, overload it or use other people's accounts.</p>
        </section>

        <section>
          <h2>No guarantee</h2>
          <p>
            The site is free and provided as it is. It may change, stop or lose data at any time. As far as the law allows,
            we are not responsible for losses from using it.
          </p>
        </section>
        <Contact />
      </article>
    </Page>
  );
}
