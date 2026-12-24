import { Clock } from 'lucide-react';
import { api } from '@/lib/api';
import { AUTH_TAB_KEY } from './LoginScreen';

/** Hours (at least 1) until a demo workspace is deleted. */
function hoursLeft(expiresAt: string): number {
  return Math.max(1, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 3_600_000));
}

/** Shown in one-click demo workspaces: when they are deleted, and a way to make a real account. */
export function DemoNotice({ expiresAt }: { expiresAt: string }) {
  const createAccount = () => {
    sessionStorage.setItem(AUTH_TAB_KEY, 'signup');
    void api.logout().finally(() => window.location.assign('/'));
  };
  return (
    <div className="rounded-2xl border border-accent/20 bg-violet-soft/60 px-3 py-2.5 text-xs text-ink-soft" data-testid="demo-notice">
      <div className="flex items-center gap-1.5 font-medium text-ink">
        <Clock className="size-3.5 text-accent" /> Demo workspace
      </div>
      <p className="mt-1 leading-5">Private to you and deleted in {hoursLeft(expiresAt)}h. Limits are small.</p>
      <button onClick={createAccount} className="mt-1.5 font-medium text-accent hover:underline">
        Create your own account
      </button>
    </div>
  );
}
