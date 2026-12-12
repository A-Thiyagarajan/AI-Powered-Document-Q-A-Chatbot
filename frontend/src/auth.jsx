import { createContext, useContext, useEffect, useState } from 'react';
import axios from 'axios';
import { Bot, Eye, EyeOff, LoaderCircle, LogIn, UserPlus } from 'lucide-react';
import './auth.css';

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const authApi = axios.create({ baseURL, withCredentials: true });
const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    authApi.get('/auth/me').then(({ data }) => setUser(data.user)).catch(() => setUser({ name: 'Guest', email: '', guest: true })).finally(() => setLoading(false));
    const expire = () => setUser({ name: 'Guest', email: '', guest: true });
    window.addEventListener('documind-session-expired', expire);
    return () => window.removeEventListener('documind-session-expired', expire);
  }, []);
  async function signIn(email, password) { const { data } = await authApi.post('/auth/login', { email, password }); setUser(data.user); }
  async function register(name, email, password) { const { data } = await authApi.post('/auth/register', { name, email, password }); setUser(data.user); }
  async function signOut() { try { await authApi.post('/auth/logout'); } finally { setUser({ name: 'Guest', email: '', guest: true }); } }
  function continueAsGuest() { setUser({ name: 'Guest', email: '', guest: true }); }
  function openSignIn() { setUser(null); }
  return <AuthContext.Provider value={{ user, loading, signIn, register, signOut, continueAsGuest, openSignIn }}>{children}</AuthContext.Provider>;
}

export function AuthGate({ children }) {
  const auth = useAuth();
  const [registering, setRegistering] = useState(false);
  if (auth.loading) return <div className="auth-loading"><LoaderCircle className="auth-spin" /> Restoring your secure session…</div>;
  if (!auth.user) return <AuthPage registering={registering} setRegistering={setRegistering} />;
  return children;
}

function AuthPage({ registering, setRegistering }) {
  const { signIn, register, continueAsGuest } = useAuth();
  const [name, setName] = useState(''); const [email, setEmail] = useState('');
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault(); setError('');
    if (registering && password !== confirm) { setError('Passwords do not match.'); return; }
    setBusy(true);
    try { registering ? await register(name, email, password) : await signIn(email, password); }
    catch (e) { setError(e.response?.data?.error || 'Could not complete your request. Please try again.'); }
    finally { setBusy(false); }
  }
  return <main className="auth-screen"><section className="auth-card">
    <div className="auth-brand"><span><Bot size={22} /></span><b>documind<span>AI</span></b></div>
    <div className="auth-intro"><p>YOUR PERSONAL KNOWLEDGE SPACE</p><h1>{registering ? 'Create your account' : 'Welcome back'}</h1><span>{registering ? 'Start building a private workspace for your documents.' : 'Sign in to continue to your document workspace.'}</span></div>
    <form onSubmit={submit}>
      {registering && <label>Full name<input autoComplete="name" value={name} onChange={e => setName(e.target.value)} required minLength={2} maxLength={100} /></label>}
      <label>Email address<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>Password<div className="password-field"><input type={visible ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} required minLength={registering ? 10 : 1} />{!registering && <button type="button" onClick={() => setVisible(v => !v)} aria-label={visible ? 'Hide password' : 'Show password'}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>}</div>{registering && <small>At least 10 characters, including a letter and a number.</small>}</label>
      {registering && <label>Confirm password<input type={visible ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} required /></label>}
      {error && <div className="auth-error" role="alert">{error}</div>}
      <button className="auth-submit" disabled={busy}>{busy ? <LoaderCircle className="auth-spin" size={17} /> : registering ? <UserPlus size={17} /> : <LogIn size={17} />}{registering ? 'Create account' : 'Sign in'}</button>
    </form>
    <p className="auth-switch">{registering ? 'Already have an account?' : 'New to DocuMind?'} <button onClick={() => { setError(''); setRegistering(v => !v); }}>{registering ? 'Sign in' : 'Create an account'}</button></p>
    <button type="button" className="guest-button" onClick={continueAsGuest}>Continue without an account</button>
  </section><p className="auth-privacy">Guest data stays in this browser. Sign in to keep a separate personal workspace.</p></main>;
}
