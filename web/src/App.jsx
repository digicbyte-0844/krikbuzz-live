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
import { LiveRail } from './components/LiveRail.jsx';
import { SiteFooter } from './components/Page.jsx';
import { Announcer } from './components/Announcer.jsx';
import { TabList, TabPanel } from './components/Tabs.jsx';
import { ErrorState, Skeleton } from './components/States.jsx';

export default function App() {
  const m = useMatch();
  const { user } = useAuth();
  const [tab, setTab] = useState('live');
  const [unreadChat, setUnreadChat] = useState(0);
  const seenChat = useRef(0); // id of the newest message seen

  const innings = useMemo(() => buildScorecard(m.balls), [m.balls]);

  // Unread badge on the Chat tab while the fan is elsewhere.
  useEffect(() => {
    const newest = m.chat.at(-1)?.id ?? 0;
    if (tab === 'chat') {
      seenChat.current = newest;
      setUnreadChat(0);
    } else if (seenChat.current === 0) {
      seenChat.current = newest;
    } else {
      setUnreadChat(m.chat.filter((msg) => msg.id > seenChat.current).length);
    }
  }, [m.chat, tab]);

  const tabs = [
    { id: 'live', label: 'Live' },
    { id: 'scorecard', label: 'Scorecard' },
    { id: 'predict', label: 'Predict' },
    { id: 'chat', label: 'Chat', badge: unreadChat > 0 ? Math.min(unreadChat, 99) : 0 },
    { id: 'ask', label: 'Ask' },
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

      <main id="main">
        {m.status === 'loading' && (
          <div className="hero hero-loading" aria-busy="true">
            <div className="wrap">
              <span className="visually-hidden">Loading the match…</span>
              <Skeleton lines={5} />
            </div>
          </div>
        )}
        {m.status === 'error' && (
          <div className="wrap content">
            <ErrorState title="Couldn't load the match" message={m.error?.message} onRetry={m.retry} />
          </div>
        )}
        {m.status === 'ready' && (
          <>
            <TabList tabs={tabs} active={tab} onChange={setTab} label="Match centre" />
            <ScoreHero match={m.match} balls={m.balls} innings={innings} game={m.game} compact={tab !== 'live'} />
            <div className="wrap content">
              {user?.role === 'admin' && <AdminBar />}
              <TabPanel id="live" active={tab}>
                <div className="live-grid">
                  <LiveRail
                    innings={innings}
                    balls={m.balls}
                    match={m.match}
                    nextPrediction={m.nextPrediction}
                    leaderboard={m.leaderboard}
                    onTab={setTab}
                  />
                  <BallFeed balls={m.balls} summaries={m.inningsSummaries} />
                </div>
              </TabPanel>
              <TabPanel id="scorecard" active={tab}>
                <Scorecard innings={innings} balls={m.balls} oversPerInnings={m.match.oversPerInnings} />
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
              <SiteFooter />
            </div>
          </>
        )}
      </main>

      <Announcer ball={m.latestEvent} />
      <AuthDialog />
    </>
  );
}
