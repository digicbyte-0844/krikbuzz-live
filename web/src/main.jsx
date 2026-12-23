import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { ErrorBoundary, NotFound } from './components/Page.jsx';
import { Privacy, Terms } from './components/Legal.jsx';
import { AuthProvider } from './hooks/useAuth.jsx';
import '@fontsource-variable/instrument-sans/wdth.css';
import './styles.css';

// Four pages need no router. The server knows the same list (server/src/app.js).
const PAGES = {
  '/': { View: App },
  '/privacy': { View: Privacy, title: 'Privacy policy' },
  '/terms': { View: Terms, title: 'Terms and conditions' },
};
const { View, title } = PAGES[window.location.pathname.replace(/(.)\/$/, '$1')] ?? { View: NotFound, title: 'Page not found' };
if (title) document.title = `${title} | Krikbuzz Live`;

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <View />
      </AuthProvider>
    </ErrorBoundary>
  </StrictMode>,
);

// PWA: offline scorecard + wicket push. Production only, so dev never serves stale files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
