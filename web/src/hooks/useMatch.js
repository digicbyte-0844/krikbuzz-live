/**
 * useMatch: everything live about one match.
 *
 * 1. Load the summary (all balls of the current game) over REST.
 * 2. Open /ws?matchId=..&since=<last seq we have>. The server replays every
 *    ball we missed, in order, then streams live ones.
 * 3. On disconnect: reconnect with exponential backoff + jitter, again with
 *    since=<last seq>. Nothing is ever missed, and duplicates are dropped by seq.
 * 4. If the very first load fails (offline), show the last saved summary.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { nextOpenOver } from '@shared/cricket.js';
import { api, MATCH_ID, wsUrl } from '../lib/api.js';

const SNAPSHOT_KEY = `kb.snapshot.${MATCH_ID}`;
const MAX_CHAT = 100;

const initial = {
  status: 'loading', // loading | ready | error
  connection: 'connecting', // connecting | live | reconnecting | offline
  error: null,
  stale: false,
  match: null,
  game: 1,
  balls: [],
  lastSeq: 0,
  nextPrediction: null,
  inningsSummaries: [],
  chat: [],
  leaderboard: [],
  lastOverResult: null,
  latestEvent: null,
};

function reducer(state, action) {
  switch (action.type) {
    case 'summary': {
      const s = action.summary;
      return {
        ...state,
        status: 'ready',
        error: null,
        stale: Boolean(action.stale),
        match: s.match,
        game: s.game,
        balls: s.balls,
        lastSeq: s.lastSeq,
        nextPrediction: s.nextPrediction,
        inningsSummaries: s.inningsSummaries ?? [],
      };
    }
    case 'error':
      return state.status === 'ready' ? state : { ...state, status: 'error', error: action.error };
    case 'connection':
      return { ...state, connection: action.connection, stale: action.connection === 'live' ? false : state.stale };
    case 'ball': {
      const ball = action.ball;
      if (ball.seq <= state.lastSeq) return state; // duplicate
      const newGame = ball.game !== state.game;
      return {
        ...state,
        balls: newGame ? [ball] : [...state.balls, ball],
        game: ball.game,
        inningsSummaries: newGame ? [] : state.inningsSummaries,
        lastSeq: ball.seq,
        nextPrediction: action.nextPrediction,
        latestEvent: ball,
      };
    }
    case 'commentary':
      return {
        ...state,
        balls: state.balls.map((b) =>
          b.seq === action.seq ? { ...b, commentary: action.text, commentarySource: action.source } : b,
        ),
      };
    case 'chat_history':
      return { ...state, chat: action.messages };
    case 'chat':
      if (state.chat.some((m) => m.id === action.message.id)) return state;
      return { ...state, chat: [...state.chat, action.message].slice(-MAX_CHAT) };
    case 'leaderboard':
      return { ...state, leaderboard: action.leaderboard };
    case 'over_result':
      return { ...state, lastOverResult: action.result, leaderboard: action.result.leaderboard ?? state.leaderboard };
    case 'innings_summary':
      return {
        ...state,
        inningsSummaries: [...state.inningsSummaries.filter((s) => s.innings !== action.summary.innings), action.summary],
      };
    default:
      return state;
  }
}

export function useMatch() {
  const [state, dispatch] = useReducer(reducer, initial);
  const lastSeqRef = useRef(0);
  const oversRef = useRef(5);
  const wsRef = useRef(null);
  const retryRef = useRef(0);
  const timerRef = useRef(null);
  const unmounted = useRef(false);

  const loadSummary = useCallback(async () => {
    try {
      const summary = await api(`/api/matches/${MATCH_ID}`);
      lastSeqRef.current = summary.lastSeq;
      oversRef.current = summary.match.oversPerInnings;
      dispatch({ type: 'summary', summary });
      try {
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(summary));
      } catch {
        /* storage full: not critical */
      }
      return true;
    } catch (error) {
      const saved = localStorage.getItem(SNAPSHOT_KEY);
      if (saved) {
        const summary = JSON.parse(saved);
        lastSeqRef.current = summary.lastSeq;
        oversRef.current = summary.match.oversPerInnings;
        dispatch({ type: 'summary', summary, stale: true });
      } else {
        dispatch({ type: 'error', error });
      }
      return false;
    }
  }, []);

  const connect = useCallback(() => {
    if (unmounted.current) return;
    clearTimeout(timerRef.current);
    wsRef.current?.close();

    const ws = new WebSocket(wsUrl(MATCH_ID, lastSeqRef.current));
    wsRef.current = ws;
    dispatch({ type: 'connection', connection: retryRef.current ? 'reconnecting' : 'connecting' });

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (msg.type) {
        case 'ball':
          if (msg.seq <= lastSeqRef.current) return;
          lastSeqRef.current = msg.seq;
          dispatch({ type: 'ball', ball: msg, nextPrediction: nextOpenOver(msg, oversRef.current) });
          break;
        case 'replay_complete':
          retryRef.current = 0;
          dispatch({ type: 'connection', connection: 'live' });
          break;
        case 'commentary':
          dispatch({ type: 'commentary', seq: msg.seq, text: msg.text, source: msg.source });
          break;
        case 'chat':
          dispatch({ type: 'chat', message: msg.message });
          break;
        case 'over_result':
          dispatch({ type: 'over_result', result: msg });
          break;
        case 'innings_summary':
          dispatch({ type: 'innings_summary', summary: msg });
          break;
        default:
          break;
      }
    };

    ws.onclose = () => {
      if (unmounted.current || wsRef.current !== ws) return;
      retryRef.current += 1;
      const delay = Math.min(10_000, 500 * 2 ** Math.min(retryRef.current, 5)) * (0.7 + Math.random() * 0.6);
      dispatch({ type: 'connection', connection: navigator.onLine ? 'reconnecting' : 'offline' });
      timerRef.current = setTimeout(connect, delay);
    };
  }, []);

  useEffect(() => {
    unmounted.current = false;
    (async () => {
      await loadSummary();
      connect();
      api(`/api/matches/${MATCH_ID}/chat`).then((r) => dispatch({ type: 'chat_history', messages: r.messages })).catch(() => {});
      api(`/api/matches/${MATCH_ID}/leaderboard`).then((r) => dispatch({ type: 'leaderboard', leaderboard: r.leaderboard })).catch(() => {});
    })();

    const reconnectNow = () => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        retryRef.current = Math.max(retryRef.current, 1);
        connect();
      }
    };
    const onOffline = () => dispatch({ type: 'connection', connection: 'offline' });
    const onVisible = () => document.visibilityState === 'visible' && reconnectNow();
    window.addEventListener('online', reconnectNow);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      unmounted.current = true;
      clearTimeout(timerRef.current);
      wsRef.current?.close();
      window.removeEventListener('online', reconnectNow);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [connect, loadSummary]);

  const retry = useCallback(async () => {
    if (await loadSummary()) connect();
  }, [loadSummary, connect]);

  return { ...state, retry };
}
