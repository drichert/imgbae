import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Images } from 'lucide-react';

type Session = { enabled: false } | { enabled: true; remainingMs: number };

export default function SessionGate({ children }: { children: (logout?: () => void) => ReactNode }) {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (busy || session?.enabled === false) return;
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch('/api/session', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const next: Session = await response.json();
        if (!controller.signal.aborted) setSession(next);
      } catch {
        if (!controller.signal.aborted && !session) setError('Could not connect to imgbae.');
      }
    }
    if (!session) void check();
    const timeout = session?.enabled && session.remainingMs
      ? window.setTimeout(() => setSession({ enabled: true, remainingMs: 0 }), session.remainingMs)
      : undefined;
    const poll = session?.enabled && session.remainingMs ? window.setInterval(check, 30000) : undefined;
    window.addEventListener('focus', check);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
      window.clearInterval(poll);
      window.removeEventListener('focus', check);
    };
  }, [session, busy]);

  async function changeSession(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/session', event ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: new FormData(event.currentTarget).get('password') }),
      } : { method: 'DELETE' });
      const result = await response.json();
      if (response.ok) setSession(result);
      else setError(result.error || 'Please try again.');
    } catch {
      setError('Could not connect to imgbae.');
    } finally {
      setBusy(false);
    }
  }

  if (!session) return <div className="sign-in">{error && <button onClick={() => location.reload()}>{error} Retry</button>}</div>;
  if (!session.enabled) return children();
  if (session.remainingMs) return <>
    {children(() => { if (!busy) void changeSession(); })}
    {error && <div className="logout-error" role="alert">Sign out failed. {error}</div>}
  </>;

  return <div className="sign-in">
    <form onSubmit={changeSession}>
      <h1><span className="mark"><Images size={23} strokeWidth={1.8} /></span>imgbae<span className="brand-dot">.</span></h1>
      <label htmlFor="password">Library password</label>
      <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={1024} autoFocus />
      {error && <span role="alert">{error}</span>}
      <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  </div>;
}
