/** Pages outside the match centre: privacy, terms, 404, and the crash screen. */
import { Component } from 'react';

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <a href="/privacy">Privacy policy</a>
      <a href="/terms">Terms and conditions</a>
    </footer>
  );
}

export function Page({ children }) {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="app-header">
        <div className="wrap">
          <a className="brand" href="/">
            <img src="/icon.svg" alt="" width="32" height="32" />
            Krikbuzz Live
          </a>
          <a className="btn" href="/">
            Live match
          </a>
        </div>
      </header>
      <main id="main" className="wrap page">
        {children}
        <SiteFooter />
      </main>
    </>
  );
}

export function NotFound() {
  return (
    <Page>
      <div className="card error-page">
        <p className="error-code num" aria-hidden="true">
          404
        </p>
        <h1>That one went out of the ground</h1>
        <p className="muted">We couldn't find this page. The link may be old or mistyped.</p>
        <a className="btn btn-primary" href="/">
          Back to the live match
        </a>
      </div>
    </Page>
  );
}

/** Shown instead of a blank screen if the app itself crashes. */
export class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('The app crashed', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Page>
        <div className="card error-page" role="alert">
          <h1>Something went wrong</h1>
          <p className="muted">The page hit a problem. Reload to get back to the match.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </Page>
    );
  }
}
