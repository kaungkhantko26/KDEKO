import { icons, type LucideProps } from 'lucide-react';
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { ColorName } from '../../shared/schema.ts';

/** `app:<Name>` icons are the app's real icon, rendered by the host. */
export const appIconName = (icon: string) => (icon.startsWith('app:') ? icon.slice(4) : null);
export const appIconUrl = (app: string) => `/api/apps/icon/${encodeURIComponent(app)}`;

export function AppIcon({ app, size }: { app: string; size: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [app]);
  if (failed) {
    const C = icons.AppWindow;
    return <C size={size * 0.6} strokeWidth={1.75} />;
  }
  return <img src={appIconUrl(app)} alt="" width={size} height={size} draggable={false} className="select-none" style={{ width: size, height: size }} onError={() => setFailed(true)} />;
}

export function Icon({ name, ...props }: { name: string } & LucideProps) {
  const app = appIconName(name);
  if (app) return <AppIcon app={app} size={Number(props.size ?? 24)} />;
  // Own-property check: names like "constructor" would otherwise resolve to Object.prototype members and crash rendering.
  const C = Object.hasOwn(icons, name) ? icons[name as keyof typeof icons] : icons.Square;
  return <C strokeWidth={1.75} {...props} />;
}

export const colorVars = (c: ColorName) => ({ color: `var(--c-${c}-fg)`, background: `var(--c-${c}-bg)` });

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'ghost' | 'outline' | 'primary' | 'danger'; size?: 'sm' | 'md' };
export function Button({ variant = 'outline', size = 'md', className = '', ...rest }: BtnProps) {
  const base = 'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-40 disabled:pointer-events-none select-none';
  const sizes = { sm: 'h-7 px-2 text-[13px]', md: 'h-8 px-3 text-sm' };
  const variants = {
    ghost: 'text-muted hover:bg-hover active:bg-press',
    outline: 'border border-line-strong text-fg hover:bg-hover active:bg-press',
    primary: 'bg-accent text-white hover:bg-accent-hover',
    danger: 'border border-line-strong text-danger hover:bg-[var(--c-red-bg)]',
  };
  return <button type="button" className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...rest} />;
}

export const inputClass =
  'w-full h-8 rounded-md border border-line-strong bg-transparent px-2.5 text-sm outline-none placeholder:text-faint focus:border-accent focus:shadow-[0_0_0_1px_var(--accent)] transition-shadow';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  );
}

export function Modal({ onClose, children, title, width = 420 }: { onClose: () => void; children: ReactNode; title?: string; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="kd-in max-h-[92vh] w-full overflow-auto rounded-t-xl bg-bg shadow-popover sm:rounded-lg"
        style={{ maxWidth: width }}
      >
        {title && <div className="px-5 pt-5 text-base font-semibold">{title}</div>}
        {children}
      </div>
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mt-10 mb-2 flex items-center justify-between border-b border-line pb-1.5 first:mt-0">
      <h2 className="text-[15px] font-semibold">{children}</h2>
      {right}
    </div>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="7" fill="var(--fg)" />
      <g fill="var(--bg)">
        <rect x="8" y="8" width="7" height="7" rx="1.5" />
        <rect x="17" y="8" width="7" height="7" rx="1.5" />
        <rect x="8" y="17" width="7" height="7" rx="1.5" />
        <rect x="17" y="17" width="7" height="7" rx="1.5" opacity=".45" />
      </g>
    </svg>
  );
}

export function timeAgo(ts: number | null): string {
  if (!ts) return 'Never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString();
}

export const bytes = (n: number) => (n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : `${Math.round(n / 1e9)} GB`);
