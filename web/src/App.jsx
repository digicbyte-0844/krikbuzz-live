import { useEffect, useMemo, useRef, useState } from 'react';
import { buildScorecard } from '@shared/cricket.js';
import { useMatch } from './hooks/useMatch.js';
import { useAuth } from './hooks/useAuth.jsx';
import { Header } from './components/Header.jsx';
import { ScoreHero } from './components/ScoreHero.jsx';
import { BallFeed } from './components/BallFeed.jsx';
import { Scorecard } from './components/Scorecard.jsx';
import { Predict } from './components/Predict.jsx';
import { Chat } from './components/Chat.jsx';
import { Ask } from './components/Ask.jsx';
import { AuthDialog } from './components/AuthDialog.jsx';
import { AdminBar } from './components/AdminBar.jsx';
import { Announcer } from './components/Announcer.jsx';
import { TabList, TabPanel } from './components/Tabs.jsx';
import { ErrorState, Skeleton } from './components/States.jsx';

export default function App() {
  const m = useMatch();
  const { user } = useAuth();
  const [tab, setTab] = useState('live');
  const [unreadChat, setUnreadChat] = useState(0);
  const seenChat = useRef(0);

  const innings = useMemo(() => buildScorecard(m.balls), [m.balls]);

  // Unread badge on the Chat tab while the fan is elsewhere.
  useEffect(() => {
    if (tab === 'chat') {
      seenChat.current = m.chat.length;
      setUnreadChat(0);
    } else if (seenChat.current === 0) {
      seenChat.current = m.chat.length;
    } else {
      setUnreadChat(Math.max(0, m.chat.length - seenChat.current));
    }
  }, [m.chat.length, tab]);

  const tabs = [
    { id: 'live', label: 'Live', icon: '●' },
    { id: 'scorecard', label: 'Scorecard', icon: '▦' },
    { id: 'predict', label: 'Predict', icon: '🎯' },
    { id: 'chat', label: 'Chat', icon: '💬', badge: unreadChat > 0 ? Math.min(unreadChat, 99) : 0 },
    { id: 'ask', label: 'Ask', icon: '✦' },
  ];

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to match
      </a>
      <Header connection={m.connection} stale={m.stale} />
      {m.stale && (
        <p className="offline-banner" role="status">
          You're offline. Showing the last saved scorecard; it will catch up automatically.
        </p>
      )}

      <main id="main" className="layout">
        {m.status === 'loading' && (
          <div className="hero" aria-busy="true">
            <span className="visually-hidden">Loading the match…</span>
            <Skeleton lines={5} />
          </div>
        )}
        {m.status === 'error' && (
          <ErrorState title="Couldn't load the match" message={m.error?.message} onRetry={m.retry} />
        )}
        {m.status === 'ready' && (
          <>
            <aside className="layout-side">
              <ScoreHero match={m.match} balls={m.balls} innings={innings} game={m.game} compact={tab !== 'live'} />
              {user?.role === 'admin' && <AdminBar />}
            </aside>

            <div className="layout-main">
              <TabList tabs={tabs} active={tab} onChange={setTab} label="Match centre" />
              <TabPanel id="live" active={tab}>
                <BallFeed balls={m.balls} summaries={m.inningsSummaries} />
              </TabPanel>
              <TabPanel id="scorecard" active={tab}>
                <Scorecard innings={innings} />
              </TabPanel>
              <TabPanel id="predict" active={tab}>
                <Predict
                  nextPrediction={m.nextPrediction}
                  balls={m.balls}
                  leaderboard={m.leaderboard}
                  lastOverResult={m.lastOverResult}
                />
              </TabPanel>
              <TabPanel id="chat" active={tab}>
                <Chat messages={m.chat} />
              </TabPanel>
              <TabPanel id="ask" active={tab}>
                <Ask />
              </TabPanel>
            </div>
          </>
        )}
      </main>

      <Announcer ball={m.latestEvent} />
      <AuthDialog />
    </>
  );
}
