import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, tokenStore } from '../lib/api.js';

const AuthContext = createContext(null);
const USER_KEY = 'kb.user';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      return tokenStore.get() ? JSON.parse(localStorage.getItem(USER_KEY)) : null;
    } catch {
      return null;
    }
  });
  const [dialogOpen, setDialogOpen] = useState(false);

  const save = useCallback(({ token, user: u }) => {
    tokenStore.set(token);
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    setUser(u);
  }, []);

  const logout = useCallback(() => {
    tokenStore.set(null);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  }, []);

  // Validate a stored token once on load (it may have expired).
  useEffect(() => {
    if (!tokenStore.get()) return;
    api('/api/auth/me')
      .then(({ user: u }) => setUser(u))
      .catch((err) => {
        if (err.status === 401 || err.status === 404) logout();
      });
  }, [logout]);

  const value = useMemo(
    () => ({
      user,
      login: async (email, password) => save(await api('/api/auth/login', { method: 'POST', body: { email, password } })),
      signup: async (name, email, password) =>
        save(await api('/api/auth/signup', { method: 'POST', body: { name, email, password } })),
      logout,
      dialogOpen,
      openDialog: () => setDialogOpen(true),
      closeDialog: () => setDialogOpen(false),
    }),
    [user, save, logout, dialogOpen],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
