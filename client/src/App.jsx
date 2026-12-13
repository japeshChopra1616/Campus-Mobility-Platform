/**
 * App.jsx — top level: shows the login screen, or the dashboard for the logged-in role.
 * The session (token + user) is kept in sessionStorage, which is per browser tab,
 * so two tabs can be logged in as different users for a live demo.
 */
import { useEffect, useState } from 'react';
import { setToken } from './api.js';
import Login from './components/Login.jsx';
import Dashboard from './components/Dashboard.jsx';
import { ToastProvider } from './components/Toasts.jsx';

const load = () => {
  try { return JSON.parse(sessionStorage.getItem('session') || 'null'); } catch { return null; }
};

export default function App() {
  const [session, setSession] = useState(() => {
    const s = load();
    if (s) setToken(s.token);
    return s;
  });

  const onLogin = (s) => {
    setToken(s.token);
    sessionStorage.setItem('session', JSON.stringify(s));
    setSession(s);
  };
  const onLogout = () => {
    setToken(null);
    sessionStorage.removeItem('session');
    setSession(null);
  };

  // api.js announces a 401 (expired or invalid token): go back to the login screen.
  useEffect(() => {
    window.addEventListener('session-expired', onLogout);
    return () => window.removeEventListener('session-expired', onLogout);
  }, []);

  return (
    <ToastProvider>
      {session ? <Dashboard session={session} onLogout={onLogout} /> : <Login onLogin={onLogin} />}
    </ToastProvider>
  );
}
