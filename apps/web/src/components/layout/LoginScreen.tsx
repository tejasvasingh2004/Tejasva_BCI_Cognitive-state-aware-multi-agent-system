import { useEffect, useRef, useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PASSWORD_MIN_LENGTH } from '@neuroflow/contracts';
import { api, ApiRequestError } from '@/lib/api';
import { keys } from '@/hooks/queries';
import { Button } from '@/components/ui/button';
import { Sparkle } from '@/components/ui/sparkle';
import { cn } from '@/lib/utils';

type Tab = 'signin' | 'signup';

/** Session storage key: which tab to open first (set by "Create your own account" in a demo). */
export const AUTH_TAB_KEY = 'nf-auth-tab';

/** Reads (once) and clears a one-shot flag from the URL, e.g. ?demo=1 from the website's "Try the demo". */
function takeParam(name: string): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get(name);
  if (value === null) return null;
  url.searchParams.delete(name);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  return value;
}

function initialTab(): Tab {
  const saved = sessionStorage.getItem(AUTH_TAB_KEY);
  sessionStorage.removeItem(AUTH_TAB_KEY);
  return saved === 'signup' ? 'signup' : 'signin';
}

/** Reads (once) and clears the error the Google callback puts in the URL, so a reload does not show it again. */
function takeAuthError(): string | null {
  const url = new URL(window.location.href);
  const message = url.searchParams.get('auth_error');
  if (message === null) return null;
  url.searchParams.delete('auth_error');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  return message.slice(0, 200);
}

const inputClass =
  'mt-1.5 h-11 rounded-full border border-line bg-surface/80 px-4 text-sm text-ink outline-none focus:border-accent/50';

/**
 * Sign-in screen for AUTH_MODE=production: email + password, plus self-service sign-up and
 * "Continue with Google" when the API has them enabled (/v1/auth/config).
 */
export function LoginScreen() {
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ['auth-config'], queryFn: api.authConfig, staleTime: 60_000 });
  const signupOpen = config.data?.signup ?? false;
  const google = config.data?.google ?? false;

  const demo = config.data?.demo ?? false;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [wantsDemo] = useState(() => takeParam('demo') !== null);
  const demoStarted = useRef(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(takeAuthError);
  const [busy, setBusy] = useState(false);
  const mode: Tab = signupOpen ? tab : 'signin';

  const startDemo = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.demo();
      await qc.invalidateQueries({ queryKey: keys.me });
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not reach NeuroFlow.');
      setBusy(false);
    }
  };

  // Links from the website (?demo=1) open the demo directly once the API confirms it is on.
  useEffect(() => {
    if (wantsDemo && demo && !demoStarted.current) {
      demoStarted.current = true;
      void startDemo();
    }
  }, [wantsDemo, demo]);

  const switchTab = (next: Tab) => {
    setTab(next);
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') await api.signup(name.trim(), email.trim(), password);
      else await api.login(email.trim(), password);
      setPassword('');
      await qc.invalidateQueries({ queryKey: keys.me });
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not reach NeuroFlow.');
    } finally {
      setBusy(false);
    }
  };

  const subtitle =
    mode === 'signup'
      ? 'You get your own private workspace.'
      : signupOpen || google
        ? 'Welcome back.'
        : 'Use the account your administrator created for you.';

  return (
    <div className="flex h-full items-center justify-center p-6">
      <motion.form
        onSubmit={(e) => void submit(e)}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass flex w-full max-w-sm flex-col rounded-[28px] px-8 py-9"
        data-testid="login-form"
      >
        <Sparkle className="mx-auto size-9" />
        <h1 className="mt-4 text-center text-xl font-semibold text-ink">{mode === 'signup' ? 'Create your NeuroFlow account' : 'Sign in to NeuroFlow'}</h1>
        <p className="mt-1 text-center text-sm text-muted">{subtitle}</p>

        {signupOpen && (
          <div role="tablist" aria-label="Sign in or create an account" className="mt-6 grid grid-cols-2 rounded-full border border-line bg-surface/60 p-1">
            {(['signin', 'signup'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={mode === t}
                onClick={() => switchTab(t)}
                className={cn(
                  'h-9 rounded-full text-sm font-medium transition-colors',
                  mode === t ? 'bg-ink text-surface' : 'text-muted hover:text-ink',
                )}
              >
                {t === 'signin' ? 'Sign in' : 'Create account'}
              </button>
            ))}
          </div>
        )}

        {google && (
          <>
            <a
              href={api.googleSignInUrl}
              className="mt-6 flex h-11 items-center justify-center gap-2.5 rounded-full border border-line bg-surface/80 text-sm font-medium text-ink transition-colors hover:border-accent/50"
              data-testid="google-sign-in"
            >
              <GoogleMark />
              Continue with Google
            </a>
            <div className="mt-5 flex items-center gap-3 text-xs text-muted">
              <span className="h-px flex-1 bg-line" />
              or with email
              <span className="h-px flex-1 bg-line" />
            </div>
          </>
        )}

        {mode === 'signup' && (
          <>
            <label className={cn('text-xs font-medium text-muted', google ? 'mt-4' : 'mt-7')} htmlFor="name">
              Name
            </label>
            <input id="name" autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </>
        )}
        <label className={cn('text-xs font-medium text-muted', mode === 'signup' ? 'mt-4' : google ? 'mt-4' : 'mt-7')} htmlFor="email">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete={mode === 'signup' ? 'email' : 'username'}
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
        <label className="mt-4 text-xs font-medium text-muted" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          required
          minLength={mode === 'signup' ? PASSWORD_MIN_LENGTH : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
        />
        {mode === 'signup' && <p className="mt-1.5 px-4 text-xs text-muted">At least {PASSWORD_MIN_LENGTH} characters.</p>}
        {error && (
          <p role="alert" className="mt-4 rounded-2xl bg-rose-soft px-4 py-2 text-center text-xs text-rose-600 dark:text-rose-300">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="mt-6" disabled={busy}>
          {mode === 'signup' ? (busy ? 'Creating account…' : 'Create account') : busy ? 'Signing in…' : 'Sign in'}
        </Button>
        {demo && (
          <div className="mt-5 border-t border-line pt-5 text-center">
            <Button type="button" variant="outline" size="lg" className="w-full" disabled={busy} onClick={() => void startDemo()} data-testid="try-demo">
              Try the demo, no sign-up
            </Button>
            <p className="mt-2 text-xs text-muted">A private workspace with example chats, deleted after a day.</p>
          </div>
        )}
      </motion.form>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-[18px]" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
