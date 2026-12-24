import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { PostSocial } from '../components/PostSocial';
import { RouteGlyph, RouteShape } from '../components/RouteShape';
import { Avatar, errorMessage, I, Spinner, useToast, WhoText } from '../components/ui';
import { feedPage, followingIds, forget, getProfiles, getRoute, getRoutes, leaderboardFrom, publicRoutes, routePosts, routeStats, searchUsers, unreadNotices, userPosts, type FeedPage, type LeaderRow } from '../lib/data';
import { db } from '../lib/firebase';
import { formatDelta, formatDistance, formatLap, formatSeconds } from '../lib/format';
import { useMe } from '../lib/session';
import type { Post, Profile, Route } from '../lib/types';

/**
 * Who has seen the Feed this session. The first time, it shows the phone's copy at once
 * (an app start needs no network wait) and then reloads it from the server.
 */
const opened = new Set<string>();

/** The home course card: your best (posted or not), your laps there, and the board. */
interface Home {
  route: Route;
  pb: number | null;
  laps: number;
  board: LeaderRow[];
}

// shortcut: the 50 fastest posted laps make the standings; with more on the route, a slower driver sees no position here (the route page has it).
const BOARD_POSTS = 50;
// shortcut: the 30 followed drivers who posted last; page the strip if people follow more.
const STRIP_MAX = 30;
/** A driver's dot goes when you tap them, or once the lap is this old. */
const NEW_MS = 7 * 24 * 3600_000;
const seenKey = (uid: string) => `feed-seen:${uid}`;
function readSeen(uid: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(seenKey(uid)) ?? '{}');
  } catch {
    return {};
  }
}

export function Feed() {
  const { profile } = useMe();
  const toast = useToast();
  const [follows, setFollows] = useState<string[] | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<FeedPage['cursor']>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [routes, setRoutes] = useState<Map<string, Route>>(new Map());
  /** The fastest posted lap of each route in the feed, in ms. */
  const [records, setRecords] = useState<Map<string, number>>(new Map());
  /** undefined while it loads, null without a home course. */
  const [home, setHome] = useState<Home | null | undefined>(undefined);
  const [people, setPeople] = useState<Profile[]>([]);
  const [seen, setSeen] = useState(() => readSeen(profile.id));
  /** The driver picked in the strip: only their laps show. */
  const [picked, setPicked] = useState<string | null>(null);
  const [theirs, setTheirs] = useState<Post[] | null>(null);
  /** Moves on every refresh, so likes, comments and a picked driver's laps load again. */
  const [round, setRound] = useState(0);
  const [newCount, setNewCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);

  const loadRoutes = useCallback(async (list: Post[]) => {
    const missing = list.map((p) => p.routeId).filter((id) => !routes.has(id));
    if (!missing.length) return;
    const got = await getRoutes(missing);
    setRoutes((prev) => new Map([...prev, ...got]));
  }, [routes]);

  const loadFirst = useCallback(async () => {
    setError(null);
    try {
      const ids = await followingIds(profile.id);
      setFollows(ids);
      const page = await feedPage(ids, null);
      setPosts(page.posts);
      setCursor(page.cursor);
      setNewCount(0);
      void loadRoutes(page.posts);
      // Whoever posted last comes first.
      const strip = [...new Set([...page.posts.map((p) => p.userId), ...ids])].slice(0, STRIP_MAX);
      getProfiles(strip).then((m) => setPeople(strip.flatMap((id) => m.get(id) ?? [])), () => undefined);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  const homeId = profile.homeRouteId;
  const loadHome = useCallback(async () => {
    try {
      const [stats, route, top] = await Promise.all([
        routeStats(profile.id),
        homeId ? getRoute(homeId) : null,
        homeId ? routePosts(homeId, BOARD_POSTS).catch(() => []) : [],
      ]);
      const mine = homeId ? stats[homeId] : undefined;
      setHome(route && route.isPublic && !route.hidden ? { route, pb: mine?.pb ?? null, laps: mine?.laps ?? 0, board: leaderboardFrom(top) } : null);
    } catch {
      setHome((h) => h ?? null);
    }
  }, [profile.id, homeId]);

  /** Skip the session cache (first open, pull to refresh, the new-laps pill). */
  const refresh = useCallback(async () => {
    forget('follow', 'feed', 'social', 'posts:');
    setRound((r) => r + 1);
    await Promise.all([loadFirst(), loadHome()]);
  }, [loadFirst, loadHome]);

  useEffect(() => {
    const first = Promise.all([loadFirst(), loadHome()]);
    if (!opened.has(profile.id)) {
      opened.add(profile.id);
      void first.then(refresh);
    }
  }, [loadFirst, loadHome, refresh, profile.id]);

  useEffect(() => {
    setTheirs(null);
    if (!picked) return;
    let live = true;
    userPosts(picked, 20).then(
      (list) => {
        if (!live) return;
        setTheirs(list);
        void loadRoutes(list);
      },
      (e) => {
        if (!live) return;
        setTheirs([]);
        toast(errorMessage(e), 'error');
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, round, toast]);

  useEffect(() => {
    let live = true;
    for (const id of new Set([...posts, ...(theirs ?? [])].map((p) => p.routeId))) {
      routePosts(id, 1).then(
        ([top]) => live && top && setRecords((prev) => (prev.get(id) === top.totalMs ? prev : new Map(prev).set(id, top.totalMs))),
        () => undefined, // no record: the card shows only the time
      );
    }
    return () => {
      live = false;
    };
  }, [posts, theirs, round]);

  // Live "new laps" pill: watch for posts newer than the top of the feed.
  const newest = posts[0]?.createdAt;
  useEffect(() => {
    if (!follows?.length || !newest) return;
    const q = query(
      collection(db, 'posts'),
      where('userId', 'in', follows.slice(0, 30)),
      where('hidden', '==', false),
      where('createdAt', '>', newest),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    return onSnapshot(
      q,
      (snap) => setNewCount(snap.size),
      () => undefined,
    );
  }, [follows, newest]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore || !follows) return;
    setLoadingMore(true);
    try {
      const page = await feedPage(follows, cursor);
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...page.posts.filter((p) => !seen.has(p.id))];
      });
      setCursor(page.cursor);
      void loadRoutes(page.posts);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, follows, loadingMore, loadRoutes, toast]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && void loadMore(), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  usePullToRefresh(refresh);

  const newLaps = (uid: string) => {
    const since = Math.max(seen[uid] ?? 0, Date.now() - NEW_MS);
    return posts.filter((p) => p.userId === uid && (p.createdAt?.toMillis() ?? 0) > since);
  };
  /** Tap a driver for only their laps, again for everyone's. */
  function pick(uid: string) {
    if (picked === uid) return setPicked(null);
    setPicked(uid);
    const next = { ...readSeen(profile.id), [uid]: Date.now() };
    setSeen(next);
    try {
      localStorage.setItem(seenKey(profile.id), JSON.stringify(next));
    } catch {
      /* storage blocked: the dot is back next time */
    }
  }
  const isRecord = (p: Post) => p.totalMs <= (records.get(p.routeId) ?? -1);

  const pickedName = people.find((p) => p.id === picked)?.username;
  const shown = picked ? (theirs ?? []) : posts;
  const card = (p: Post) => <PostCard key={p.id} post={p} route={routes.get(p.routeId)} best={records.get(p.routeId)} round={round} />;
  const standings = home && home.board.length > 0 && <Standings home={home} me={profile.id} />;

  // The header is clear at the top of the page and frosted once laps scroll under it.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const [q, setQ] = useState('');
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    unreadNotices(profile.id).then(setUnread, () => undefined);
  }, [profile.id]);

  return (
    <main className="ph sl docked">
      <div className="sb" />
      <h1 className="visually-hidden">Purple Sector</h1>
      <div className={`top-r${scrolled ? ' on' : ''}`}>
        <Link to={`/u/${profile.username}`} aria-label="Your profile" style={{ flex: 'none', display: 'grid' }}>
          <Avatar name={profile.username} hue={profile.avatarHue} uid={profile.id} size={44} />
        </Link>
        <label className="glass field" style={{ height: 44, flex: 1, minWidth: 0, borderRadius: 999, color: 'var(--ink-2)' }}>
          <I n="search" size={18} />
          <span className="visually-hidden">Search routes and drivers</span>
          <input type="search" placeholder="Routes and drivers" value={q} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="search" onChange={(e) => {
            if (!q) window.scrollTo(0, 0); // the results start at the top
            setQ(e.target.value);
          }} />
        </label>
        <Link to="/notifications" className={`glass ib${unread ? ' ndot' : ''}`} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}>
          <I n="bell" />
        </Link>
      </div>
      {q.trim() && (
        <div className="bento">
          <HomeSearch q={q} />
        </div>
      )}
      {/* Hidden, not unmounted, so the feed and its scroll loader survive a search. */}
      {!q.trim() && (home || people.length > 0) && (
        <div className="hm-ppl" role="group" aria-label="People you follow: pick one to see only their laps">
          <Link className="hm-pf" to="/routes" aria-label="Post one of your laps">
            <span className="hm-ring me">
              <Avatar name={profile.username} hue={profile.avatarHue} uid={profile.id} size={56} />
              <i className="hm-plus">+</i>
            </span>
            <span className="sub">Post a lap</span>
          </Link>
          {people.map((p) => {
            const fresh = newLaps(p.id);
            const record = fresh.some(isRecord);
            return (
              <button
                key={p.id}
                className="hm-pf"
                aria-pressed={picked === p.id}
                aria-label={`${p.username}${record ? ', new route record' : fresh.length ? `, ${fresh.length} new ${fresh.length === 1 ? 'lap' : 'laps'}` : ''}`}
                onClick={() => pick(p.id)}
              >
                <span className="hm-ring">
                  <Avatar name={p.username} hue={p.avatarHue} uid={p.id} size={56} />
                  {fresh.length > 0 && <i className={`hm-nd${record ? ' rec' : ''}`} />}
                </span>
                <span className="sub ellipsis">{p.username}</span>
              </button>
            );
          })}
          <Link className="hm-pf" to="/explore" aria-label="Find drivers to follow">
            <span className="hm-ring find">
              <I n="search" />
            </span>
            <span className="sub">Find</span>
          </Link>
        </div>
      )}
      <div className="bento" hidden={!!q.trim()}>
        {home === undefined ? (
          <div className="glass tl w2 skeleton" style={{ height: 316 }} />
        ) : home ? (
          <HomeCourse home={home} me={profile.id} follows={follows ?? []} />
        ) : (
          <section className="glass tl w2 hm">
            <h2 className="h1" style={{ fontSize: 24 }}>Pick the route you drive most</h2>
            <p className="sub" style={{ margin: '6px 0 16px' }}>Set it as your home course on its page, and your best lap and the standings show right here.</p>
            <Link className="solid" to="/explore">
              Find a route
            </Link>
          </section>
        )}
        {newCount > 0 && !picked && (
          <button className="glass tl w2" style={{ textAlign: 'center', padding: 8 }} onClick={() => void refresh()}>
            <span className="k">
              {newCount} new {newCount === 1 ? 'lap' : 'laps'} ↑
            </span>
          </button>
        )}
        {error && (
          <p className="glass tl w2 err" role="alert">
            {error}
          </p>
        )}
        {(picked || posts.length > 0) && (
          <div className="hm-feed w2">
            <h2 className="h2" aria-live="polite">{picked ? `${pickedName}’s laps` : 'Latest laps'}</h2>
            {picked && <Link to={`/u/${pickedName}`}>Profile</Link>}
          </div>
        )}
        {loading || (picked && !theirs) ? (
          <>
            <div className="glass tl w2 skeleton" style={{ height: 240 }} />
            <div className="glass tl w2 skeleton" style={{ height: 240 }} />
          </>
        ) : picked ? (
          shown.length ? shown.map(card) : <p className="sub w2" style={{ padding: '0 12px' }}>No posted laps yet.</p>
        ) : (
          <>
            {!posts.length && standings}
            {follows && follows.length === 0 ? (
              <section className="glass tl w2 hm">
                <h2 className="h2">Follow drivers</h2>
                <p className="sub" style={{ margin: '6px 0 16px' }}>Their posted laps show up here, ready to race against.</p>
                <Link className="solid quiet" to="/explore">
                  Find drivers
                </Link>
              </section>
            ) : !posts.length ? (
              !error && <p className="sub w2" style={{ padding: 12 }}>The drivers you follow haven&rsquo;t posted a lap yet. New laps show up here, newest first.</p>
            ) : (
              // The standings sit after the second lap, or after the only one.
              shown.map((p, i) => (
                <Fragment key={p.id}>
                  {card(p)}
                  {i === Math.min(1, shown.length - 1) && standings}
                </Fragment>
              ))
            )}
          </>
        )}
        {/* Always mounted: the scroll loader watches it from the first render. */}
        <div ref={sentinel} className="w2" style={{ minHeight: 48, display: picked || !posts.length ? 'none' : 'grid', placeItems: 'center' }}>
          {loadingMore ? <Spinner /> : !cursor && <span className="sub">You&rsquo;re all caught up</span>}
        </div>
      </div>
      <div className="foot-fade" />
    </main>
  );
}

/** Your home course: its map, your best, position and gap to the record, and Drive. */
function HomeCourse({ home: { route, pb, board }, me, follows }: { home: Home; me: string; follows: string[] }) {
  const record = board[0]?.post;
  const rank = board.find((r) => r.post.userId === me)?.rank;
  const here = board.filter((r) => follows.includes(r.post.userId)).slice(0, 3).map((r) => r.post);
  return (
    <section className="glass tl w2 hm hm-home" aria-label="Home course">
      <Link className="hm-map" to={`/r/${route.id}`} aria-label={`${route.name}, route`}>
        <RouteShape route={route} height={180} ticks={false} map />
        <span className="hm-label">Home course</span>
        <span className="hm-credit">© Mapbox © OpenStreetMap</span>
      </Link>
      <div className="hm-in">
        {here.length > 0 && (
          <Link className="hm-pile" to={`/r/${route.id}`} aria-label={`Also driven by ${here.map((p) => p.username).join(', ')}`}>
            {here.map((p) => (
              <Avatar key={p.userId} name={p.username} hue={p.avatarHue} uid={p.userId} size={28} />
            ))}
          </Link>
        )}
        <h2 className="h1 hm-title">
          {route.name} <span className="sub">{formatDistance(route.lengthM)}</span>
        </h2>
        <div className="hm-stats">
          <span>
            <span className="sub">Your best</span>
            <span className={`t ${pb != null ? 'hm-big' : 't3'}`}>{pb != null ? formatLap(pb) : 'Not driven'}</span>
          </span>
          {record && (
            <span>
              <span className="sub">{pb != null ? 'To record' : 'Record'}</span>
              <span className="t t3">{pb == null ? formatLap(record.totalMs) : record.userId === me && pb === record.totalMs ? 'Yours' : formatDelta(pb - record.totalMs)}</span>
            </span>
          )}
          {pb != null && rank != null && (
            <span>
              <span className="sub">Position</span>
              <span className="t t3">{ordinal(rank)}</span>
            </span>
          )}
        </div>
        <Link className="solid" to={`/drive/${route.id}`}>
          <I n="flag" sm />
          Drive
        </Link>
      </div>
    </section>
  );
}

/** The home course's top three, and you when you're further down. */
function Standings({ home: { route, laps, board }, me }: { home: Home; me: string }) {
  const mine = board.find((r) => r.post.userId === me);
  const rows = [...board.slice(0, 3), ...(mine && mine.rank > 3 ? [mine] : [])];
  const note = ({ rank, post }: LeaderRow) => {
    if (post.userId === me) return `${rank === 1 ? 'Record, ' : ''}${laps} ${laps === 1 ? 'lap' : 'laps'}`;
    if (!mine) return rank === 1 ? 'Record' : `${formatSeconds(post.totalMs - board[0].post.totalMs, 2)} off the record`;
    const by = mine.post.totalMs - post.totalMs;
    const gap = `${formatSeconds(Math.abs(by), 2)} ${by >= 0 ? 'ahead' : 'behind'}`;
    return rank === 1 ? `Record, ${gap}` : `${gap}${by >= 0 ? ' of' : ''} you`;
  };
  return (
    <section className="glass tl w2 hm hm-stand" aria-labelledby="hm-stand">
      <div className="hm-shead">
        <h2 className="h2" id="hm-stand">Standings</h2>
        <Link to={`/r/${route.id}`} aria-label={`See all standings on ${route.name}`}>See all</Link>
      </div>
      <div className="rows">
        {rows.map((r) => (
          <Link key={r.post.id} to={r === mine ? `/r/${route.id}/history` : `/lap/${r.post.id}`} className={r === mine ? 'you' : undefined}>
            <span className="hm-pos">{r.rank}</span>
            <Avatar name={r.post.username} hue={r.post.avatarHue} uid={r.post.userId} size={36} />
            <span className="hm-nm">
              <b className="ellipsis">{r === mine ? 'You' : r.post.username}</b>
              <span className="sub ellipsis">{note(r)}</span>
            </span>
            <span className={`t t4${r.rank === 1 ? ' hm-rec' : ''}`}>{formatLap(r.post.totalMs)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** One posted lap. mine: your best on its route, null if you haven't driven it, undefined on your own lap. */
function PostCard({ post: p, route, best, round }: { post: Post; route?: Route; best: number | undefined; round: number }) {
  const record = best != null && p.totalMs <= best;
  return (
    <article className="glass tl w2 hm hm-post">
      <div className="hm-top">
        <Link to={`/u/${p.username}`} aria-label={`${p.username}, profile`}>
          <Avatar name={p.username} hue={p.avatarHue} uid={p.userId} size={44} />
        </Link>
        <div className="hm-nm">
          <b className="ellipsis">{p.username}</b>
          <span className="sub ellipsis">
            {dayMonth(p.createdAt?.toDate() ?? new Date(p.startedAt))}
            {p.car && ` · ${p.car}`}
          </span>
        </div>
        {(record || p.isPB) && <span className={`dl hm-tag${record ? ' best' : ''}`}>{record ? 'Record' : 'Personal best'}</span>}
      </div>
      {p.caption && <p>{p.caption}</p>}
      <Link className="hm-body" to={`/lap/${p.id}`} aria-label={`${p.username}, ${p.routeName}, ${formatLap(p.totalMs)}`}>
        <span className="hm-nm">
          <span className="h2 ellipsis">{p.routeName}</span>
          <span className="hm-stats">
            <span>
              <span className="sub">Time</span>
              <span className="t t3">{formatLap(p.totalMs)}</span>
            </span>
            {best != null && !record && (
              <span>
                <span className="sub">To record</span>
                <span className="t t3 hm-loss">{formatDelta(p.totalMs - best)}</span>
              </span>
            )}
          </span>
        </span>
        <span className="hm-pic">{route && <RouteGlyph route={route} strokeWidth={44} />}</span>
      </Link>
      <PostSocial post={p} round={round}>
        <Link className="solid quiet sm" to={`/drive/${p.routeId}?ref=post:${p.id}`} aria-label={`Race ${p.username} on ${p.routeName}`}>
          <I n="flag" sm />
          Race
        </Link>
      </PostSocial>
    </article>
  );
}

/** 1st, 2nd, 3rd, 11th, 21st */
function ordinal(n: number) {
  const s = n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return n + s;
}

/** 9 Nov */
function dayMonth(d: Date) {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Minimal pull-to-refresh at the top of the page. */
function usePullToRefresh(refresh: () => Promise<void> | void) {
  useEffect(() => {
    let startY: number | null = null;
    let pulled = 0;
    const indicator = document.createElement('div');
    indicator.className = 'ptr';
    document.body.appendChild(indicator);
    const onStart = (e: TouchEvent) => {
      startY = window.scrollY <= 0 ? e.touches[0].clientY : null;
      pulled = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (startY == null) return;
      pulled = Math.max(0, e.touches[0].clientY - startY);
      // Rubber-band: the further you pull, the less it follows.
      const shown = (pulled * 80 * 0.55) / (80 + 0.55 * pulled);
      indicator.style.transform = `translate(-50%, ${shown}px)`;
      indicator.style.opacity = String(Math.min(1, pulled / 90));
    };
    const onEnd = async () => {
      if (startY == null) return;
      startY = null;
      indicator.style.transition = 'transform 300ms var(--ease-out), opacity 300ms';
      if (pulled > 90) {
        indicator.classList.add('spinning');
        await refresh();
        indicator.classList.remove('spinning');
      }
      indicator.style.transform = 'translate(-50%, 0)';
      indicator.style.opacity = '0';
      window.setTimeout(() => (indicator.style.transition = ''), 300);
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      indicator.remove();
    };
  }, [refresh]);
}

/** Home's search: drivers by name or @handle, and public routes by name (the same as Explore's). */
function HomeSearch({ q }: { q: string }) {
  const toast = useToast();
  const term = q.trim().toLowerCase();
  const [drivers, setDrivers] = useState<Profile[] | null>(null);
  const [routes, setRoutes] = useState<Route[] | null>(null);
  useEffect(() => {
    publicRoutes().then(setRoutes, (e) => toast(errorMessage(e), 'error'));
  }, [toast]);
  useEffect(() => {
    setDrivers(null);
    const t = window.setTimeout(() => searchUsers(term).then(setDrivers, (e) => toast(errorMessage(e), 'error')), 220);
    return () => window.clearTimeout(t);
  }, [term, toast]);
  const found = routes?.filter((r) => r.name.toLowerCase().includes(term.replace(/^@/, ''))).slice(0, 20) ?? null;
  return (
    <div className="glass tl w2">
      <div className="k">Routes</div>
      {found === null ? <Spinner /> : found.length === 0 ? <p className="lbl" style={{ padding: '10px 0' }}>No route matches “{q.trim()}”.</p> : (
        <div className="rows">
          {found.map((r) => (
            <Link key={r.id} to={`/r/${r.id}`} style={{ gridTemplateColumns: '1fr auto' }}>
              <span className="h2 ellipsis" style={{ minWidth: 0 }}>{r.name}</span>
              <I n="fwd" style={{ color: 'var(--ink-2)' }} />
            </Link>
          ))}
        </div>
      )}
      <div className="k" style={{ marginTop: 14 }}>Drivers</div>
      {drivers === null ? <Spinner /> : drivers.length === 0 ? <p className="lbl" style={{ padding: '10px 0' }}>No driver&rsquo;s name or @username starts with “{q.trim().replace(/^@/, '')}”.</p> : (
        <div className="rows">
          {drivers.map((p) => (
            <Link key={p.id} to={`/u/${p.username}`}>
              <Avatar name={p.username} hue={p.avatarHue} uid={p.id} />
              <WhoText p={p} />
              <I n="fwd" style={{ color: 'var(--ink-2)' }} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
