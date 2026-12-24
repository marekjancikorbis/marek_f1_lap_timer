import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode, type TouchEvent as ReactTouchEvent } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { goBack } from '../lib/navStack';
import { band, project, spring } from '../lib/pullSheet';
import { getPhoto, getProfile } from '../lib/data';
import { useMe } from '../lib/session';
import { PageSkeleton } from './Skeleton';
import { nameOf } from '../lib/format';
import type { SectorColourName } from '../lib/types';

// ---------------------------------------------------------------- avatar

/** Initials on the driver's pastel colour (the mockup's .av), or their photo once it loads (pass uid). */
export function Avatar({ name, hue = 210, size = 40, uid }: { name: string; hue?: number; size?: number; uid?: string }) {
  const photo = useLoaded(uid, getPhoto);
  // petra_r -> PR, Tomáš Kolář -> TK, perf -> PE
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const initials = (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? '').slice(0, 2)) || '?';
  return (
    <span
      className="av"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size / 3),
        background: photo ? `center / cover url(${photo})` : `oklch(86% 0.07 ${hue})`,
      }}
    >
      {!photo && initials.toUpperCase()}
    </span>
  );
}

/**
 * A driver's current display name, where only their @handle was stored (posts, notifications).
 * The @handle follows whenever the name differs from it, so nobody can pass as someone else by name.
 */
export function UserName({ uid, fallback }: { uid: string; fallback: string }) {
  const p = useLoaded(uid, getProfile);
  const name = p ? nameOf(p) : fallback;
  return (
    <>
      {name}
      {name !== fallback && <span className="mute"> @{fallback}</span>}
    </>
  );
}

/** Display name over @handle, for lists of drivers. */
export function WhoText({ p }: { p: { username: string; displayName?: string } }) {
  return (
    <span style={{ minWidth: 0 }}>
      <span className="h2 ellipsis" style={{ display: 'block' }}>{nameOf(p)}</span>
      <span className="sub ellipsis" style={{ display: 'block' }}>@{p.username}</span>
    </span>
  );
}

function useLoaded<T>(id: string | undefined, load: (id: string) => Promise<T | null>): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    setValue(null);
    if (!id) return;
    let live = true;
    load(id).then((v) => live && setValue(v), () => undefined);
    return () => {
      live = false;
    };
  }, [id, load]);
  return value;
}

// ---------------------------------------------------------------- sector strip

const STRIP: Record<SectorColourName, string> = { purple: 'var(--s-p)', green: 'var(--s-g)', yellow: 'var(--s-y)' };
export const STRIP_LABEL: Record<SectorColourName, string> = { purple: 'best ever', green: 'faster', yellow: 'slower' };

/** The mockup's .st: one short bar per sector; a sector without a time stays faint. */
export function SectorStrip({ colours, height = 5, wide }: { colours: (SectorColourName | null)[]; height?: number; wide?: boolean }) {
  return (
    <div className="st" role="img" aria-label={colours.map((c, i) => `Sector ${i + 1} ${c ? STRIP_LABEL[c] : 'no data'}`).join(', ')}>
      {colours.map((c, i) => (
        <i key={i} className={c ? c[0] : undefined} style={{ height, ...(wide ? { flex: 1, width: 'auto' } : null) }} />
      ))}
    </div>
  );
}

export const COLOUR_VAR: Record<SectorColourName, string> = STRIP;

// ---------------------------------------------------------------- head / back

/** A detail screen's top: the glass back button (and any buttons on the right), then the title. */
export function ScreenHead({ title, back, right }: { title?: ReactNode; back?: boolean | string; right?: ReactNode }) {
  const nav = useNavigate();
  return (
    <header className="head">
      {(back || right) && (
        <div className="head-bar">
          {back ? (
            <button
              className="glass ib"
              aria-label="Back"
              onClick={() => (typeof back === 'string' ? nav(back) : goBack(nav))}
            >
              <I n="back" />
            </button>
          ) : (
            <span />
          )}
          <div style={{ display: 'flex', gap: 8 }}>{right}</div>
        </div>
      )}
      {title && (typeof title === 'string' ? <h1 className="title">{title}</h1> : title)}
    </header>
  );
}

// ---------------------------------------------------------------- tab bar

export function TabBar() {
  const { profile } = useMe();
  // One route's laps belong to Times, though they live under the route's address.
  const inTimes = /^\/r\/[^/]+\/history/.test(useLocation().pathname);
  const tabs: { to: string; label: string; icon: IconName; end?: boolean }[] = [
    { to: '/', label: 'Home', icon: 'home', end: true },
    { to: '/explore', label: 'Explore', icon: 'map' },
    { to: '/drive', label: 'Drive', icon: 'flag', end: true },
    { to: '/routes', label: 'Times', icon: 'watch' },
    // Your profile's own address, not /me (a redirect), so the tab lights up there.
    { to: `/u/${profile.username}`, label: 'Profile', icon: 'user' },
  ];
  const path = useLocation().pathname;
  // Icons only from the first scroll or touch on the screen; full again only when the bar itself is touched.
  const [mini, setMini] = useState(false);
  const dockRef = useRef<HTMLElement>(null);
  const wasMini = useRef(false); // the grow pop only after a shrink, not when the bar first appears
  if (mini) wasMini.current = true;
  useEffect(() => {
    let usedAt = 0;
    const onDown = (e: PointerEvent) => {
      const onDock = !!dockRef.current?.contains(e.target as Node);
      if (onDock) usedAt = Date.now();
      setMini(!onDock);
    };
    // A tab change scrolls the new screen to the top; that isn't the user scrolling.
    const onScroll = () => Date.now() - usedAt > 800 && setMini(true);
    // Capture: also catches scrolling inside sheets and lists, and taps on content that stops propagation.
    window.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onDown, { capture: true });
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, []);
  const lit = inTimes ? 3 : tabs.findIndex(({ to, end }) => (end ? path === to : path === to || path.startsWith(`${to}/`)));
  return (
    <nav ref={dockRef} className={`glass dock${mini ? ' mini' : wasMini.current ? ' grow' : ''}`} aria-label="Main" style={{ '--i': lit } as CSSProperties}>
      {/* The lit tab's pill slides from tab to tab (Drive has its own button, so none there). */}
      <span className={`dock-pill${lit < 0 || lit === 2 ? ' off' : ''}`} aria-hidden="true" />
      {tabs.map(({ to, label, icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          aria-label={to === '/drive' ? label : undefined}
          className={({ isActive }) => `tab${to === '/drive' ? ' go' : ''}${isActive || (inTimes && to === '/routes') ? ' on' : ''}`}
        >
          <I n={icon} />
          {to !== '/drive' && label}
        </NavLink>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------- icons (the mockup's own set)

const ICONS = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  map: <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14" />,
  flag: <path d="M5 21V4h12l-2 4 2 4H5" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
  bell: <path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />,
  back: <path d="m15 5-7 7 7 7" />,
  fwd: <path d="m9 5 7 7-7 7" />,
  share: <path d="M12 3v13M7 8l5-5 5 5M5 14v6h14v-6" />,
  vol: <path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" />,
  mute: <path d="M4 9v6h4l5 4V5L8 9zM16 9l5 6M21 9l-5 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  play: <path d="M7 4.5v15l13-7.5z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  routes: (
    <>
      <circle cx="6" cy="19" r="2.5" />
      <circle cx="18" cy="5" r="2.5" />
      <path d="M8.5 19h8a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7h8" />
    </>
  ),
  watch: (
    <>
      <circle cx="12" cy="13.5" r="7.5" />
      <path d="M12 9.5v4l2.5 2M9.5 2.5h5M12 2.5V6" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6 6 18" />,
  loc: <path d="M12 2 4 21l8-4 8 4z" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),

  heart: <path d="M12 20.5 4.4 13a4.9 4.9 0 0 1 0-7 4.9 4.9 0 0 1 7 0l.6.6.6-.6a4.9 4.9 0 0 1 7 0 4.9 4.9 0 0 1 0 7z" />,
  talk: <path d="M4 5h16v11H10l-5 4v-4H4z" />,
  check: <path d="m5 12 5 5L20 7" />,
  trophy: <path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5a3 3 0 0 0 3.5 4M16 6h3.5a3 3 0 0 1-3.5 4M12 13v4M8 21h8M9.5 17h5" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />,
  camera: (
    <>
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </>
  ),
} as const;
export type IconName = keyof typeof ICONS;

/** One of the mockup's line icons (svg.i: 22 px, round caps, stroke 1.9). */
export function I({ n, size, style, sm }: { n: IconName; size?: number; style?: CSSProperties; sm?: boolean }) {
  return (
    <svg className={sm ? 'i sm' : 'i'} viewBox="0 0 24 24" aria-hidden="true" style={size ? { width: size, height: size, ...style } : style}>
      {ICONS[n]}
    </svg>
  );
}

// ---------------------------------------------------------------- spinner / empty

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label} />;
}

/** A whole screen loading: a grey sketch of the screen at this address instead of a lone spinner. */
export function Loading() {
  return <PageSkeleton path={useLocation().pathname} />;
}

export function Empty({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty-note">
      {icon}
      <b>{title}</b>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

// ---------------------------------------------------------------- controls

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

/** The mockup's .seg: a glass track, the chosen side a lighter pill. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  flat,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  /** The quieter version on a sheet: a plain tint, the chosen side a lighter tint. */
  flat?: boolean;
}) {
  return (
    <div className={`glass sheet seg${flat ? ' flat' : ''}`} role="group" aria-label={label} style={{ '--i': Math.max(0, options.findIndex((o) => o.value === value)), '--n': options.length } as CSSProperties}>
      <span className="seg-thumb" aria-hidden="true" />
      {options.map((o) => (
        <button key={o.value} type="button" className={o.value === value ? 'on' : undefined} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- sheet

/**
 * A modal sheet. Rises from the bottom and leaves the same way. Drag it down from anywhere (with its content at
 * the top) to dismiss: it follows the finger 1:1, resists being pulled up, and on release a flick's projected
 * resting point decides: past half its height it carries on down at the finger's speed, else it springs back.
 */
export function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(open);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (open) {
      setShown(true);
      setLeaving(false);
      // reopened mid-exit after a drag: drop the drag's inline position so the entrance runs again
      ref.current?.style.removeProperty('animation');
      ref.current?.style.removeProperty('transform');
      ref.current?.style.removeProperty('--y');
    } else setLeaving(true);
  }, [open]);
  // The exit unmounts on animationend; this fallback (--d-exit + 50ms) makes sure it can't stick if that never fires.
  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => setShown(false), 310);
    return () => window.clearTimeout(t);
  }, [leaving]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('input, textarea, button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const drag = useRef<{ y0: number; dy: number; on: boolean; trail: { y: number; t: number }[] } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const place = (y: number) => ref.current && (ref.current.style.transform = y ? `translateY(${y}px)` : '');
  const onTouchStart = (e: ReactTouchEvent) => {
    stop.current?.();
    drag.current = { y0: e.touches[0].clientY, dy: 0, on: false, trail: [{ y: e.touches[0].clientY, t: e.timeStamp }] };
  };
  const onTouchMove = (e: ReactTouchEvent) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el) return;
    const y = e.touches[0].clientY;
    const dy = y - d.y0;
    if (!d.on) {
      // Only a downward pull with the content at its top takes the sheet; anything else scrolls.
      if (Math.abs(dy) < 8) return;
      if (dy < 0 || el.scrollTop > 0) return void (drag.current = null);
      d.on = true;
      d.y0 = y;
    }
    d.dy = y - d.y0;
    d.trail = [...d.trail.filter((p) => e.timeStamp - p.t < 100), { y, t: e.timeStamp }];
    el.style.animation = 'none';
    place(d.dy < 0 ? -band(-d.dy) : d.dy);
  };
  const onTouchEnd = (e: ReactTouchEvent) => {
    const d = drag.current;
    drag.current = null;
    const el = ref.current;
    if (!d?.on || !el) return;
    const first = d.trail[0];
    const v = e.timeStamp > first.t ? ((d.dy - (first.y - d.y0)) / (e.timeStamp - first.t)) * 1000 : 0;
    const h = el.offsetHeight;
    const from = Math.max(0, d.dy);
    const away = from + project(v) > h / 2;
    stop.current = spring(from, away ? h + 24 : 0, v, place, () => {
      stop.current = null;
      if (away) {
        el.style.setProperty('--y', `${h + 24}px`);
        onClose();
      }
    });
  };

  if (!shown) return null;
  return (
    <div className={`scrim${leaving ? ' out' : ''}`} onClick={onClose} onAnimationEnd={(e) => leaving && e.target === e.currentTarget && setShown(false)}>
      <div
        ref={ref}
        className={`glass sheet sheet-b modal${leaving ? ' out' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div className="grab" />
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- toast

type ToastFn = (message: string, kind?: 'info' | 'error') => void;
const ToastCtx = createContext<ToastFn>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: string; kind: 'info' | 'error'; out?: boolean } | null>(null);
  const show = useCallback<ToastFn>((message, kind = 'info') => {
    const id = Date.now();
    setToast({ id, message, kind });
    // Leaves the way it came (down and fading), then goes.
    window.setTimeout(() => setToast((t) => (t?.id === id ? { ...t, out: true } : t)), kind === 'error' ? 5000 : 2800);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className="toast-host" aria-live="polite">
        {toast && (
          <div
            key={toast.id}
            className={`glass sheet toast${toast.kind === 'error' ? ' error' : ''}${toast.out ? ' out' : ''}`}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            onAnimationEnd={() => toast.out && setToast((t) => (t?.id === toast.id ? null : t))}
          >
            {toast.message}
          </div>
        )}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/** Human message for Firestore / Auth errors. */
export function errorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code.includes('permission-denied')) return "You don't have permission to do that.";
  if (code.includes('unavailable') || code.includes('network')) return 'No connection. Try again when you have signal.';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found')
    return 'Email or password is wrong.';
  if (code === 'auth/email-already-in-use') return 'An account with this email already exists. Sign in instead.';
  if (code === 'auth/weak-password') return 'Use a password of at least 6 characters.';
  if (code === 'auth/invalid-email') return 'That email address looks wrong.';
  if (code === 'auth/too-many-requests') return 'Too many attempts. Wait a minute and try again.';
  if (code === 'auth/popup-closed-by-user') return 'Sign-in window was closed.';
  if (code === 'auth/account-exists-with-different-credential')
    return 'This email already has an account with a password. Sign in with email and password.';
  if (code === 'auth/unauthorized-domain') return "Sign-in isn't allowed from this web address.";
  if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found')
    return 'This sign-in method is not enabled yet.';
  if (code.includes('failed-precondition')) return 'The database is still building an index. Try again in a minute.';
  return (e as Error)?.message || 'Something went wrong.';
}
