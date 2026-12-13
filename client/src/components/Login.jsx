/** Login and passenger sign-up. Drivers are onboarded by an admin. */
import { useState } from 'react';
import { api } from '../api.js';

const DEMO = [
  { email: 'aarav@campus.edu', label: '🎒 Passenger' },
  { email: 'ramesh@campus.edu', label: '🛺 Driver' },
  { email: 'admin@campus.edu', label: '📊 Admin' },
];

export default function Login({ onLogin }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (body, path = mode === 'login' ? '/auth/login' : '/auth/register') => {
    setError('');
    setBusy(true);
    try {
      onLogin(await api('POST', path, body));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="login">
      <div className="login-card">
        <div className="brand"><span className="brand-mark">◉</span> Campus Mobility</div>
        <p className="muted">Ride dispatch for campus e-rickshaws</p>

        <form onSubmit={(e) => { e.preventDefault(); submit(form); }}>
          {mode === 'register' && (
            <label>Name <input value={form.name} onChange={set('name')} required autoComplete="name" /></label>
          )}
          <label>Email <input type="email" value={form.email} onChange={set('email')} required autoComplete="username" /></label>
          <label>Password <input type="password" value={form.password} onChange={set('password')} required
            minLength={mode === 'register' ? 8 : undefined} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
          <button className="btn primary wide" disabled={busy}>{mode === 'login' ? 'Log in' : 'Create passenger account'}</button>
          <p className="error" role="alert">{error}</p>
        </form>

        <button className="btn ghost wide small" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'New here? Create a passenger account' : 'Already have an account? Log in'}
        </button>

        <div className="demo">
          <p className="muted small">Demo accounts (password: <code>password123</code>)</p>
          <div className="tabs">
            {DEMO.map((d) => (
              <button key={d.email} className="tab" disabled={busy}
                onClick={() => submit({ email: d.email, password: 'password123' }, '/auth/login')}>{d.label}</button>
            ))}
          </div>
          <p className="muted small">Tip: open a second browser window and log in as a different role to watch updates sync live.</p>
        </div>
      </div>
    </section>
  );
}
