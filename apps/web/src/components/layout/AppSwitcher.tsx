import { BarChart3, Code2, FlaskConical, MessageSquare } from 'lucide-react';
import { cn } from '@/lib/utils';
import { navigateTo, useAppRoute } from '@/hooks/route';

const APPS = [
  { app: 'chat', label: 'Chat', icon: MessageSquare, path: '/' },
  { app: 'code', label: 'Code', icon: Code2, path: '/code' },
  { app: 'lab', label: 'Model Lab', short: 'Lab', icon: FlaskConical, path: '/lab' },
  { app: 'usage', label: 'Usage', icon: BarChart3, path: '/usage' },
] as const;

/**
 * Switches between the AI workspace, the Code workspace, Model Lab and Usage (one product, one runtime).
 * `fill` spreads the tabs across a narrow container (the chat sidebar) with short labels on one line.
 */
export function AppSwitcher({ className, compact, fill }: { className?: string; compact?: boolean; fill?: boolean }) {
  const route = useAppRoute();
  return (
    <nav className={cn('flex items-center gap-0.5 rounded-full bg-surface/60 p-0.5', className)} aria-label="NeuroFlow apps">
      {APPS.map(({ app, label, icon: Icon, path, ...rest }) => {
        const text = fill && 'short' in rest ? rest.short : label;
        const active = route.app === app;
        return (
          <button
            key={app}
            onClick={() => navigateTo(path)}
            className={cn(
              'flex h-7 items-center rounded-full text-xs font-medium whitespace-nowrap transition',
              fill ? 'flex-auto justify-center gap-1 px-1' : 'gap-1.5 px-2.5',
              active ? 'bg-surface text-ink shadow-soft' : 'text-muted hover:text-ink',
            )}
            aria-current={active ? 'page' : undefined}
            aria-label={label}
            title={text === label ? undefined : label}
            data-testid={`app-${app}`}
          >
            <Icon className={cn('size-3.5', active && 'text-accent')} />
            {!compact && text}
          </button>
        );
      })}
    </nav>
  );
}
