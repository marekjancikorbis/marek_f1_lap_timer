import { collection, getCountFromServer, query, where } from 'firebase/firestore';
import type mapboxgl from 'mapbox-gl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapView } from '../components/MapView';
import { RouteGlyph } from '../components/RouteShape';
import { Avatar, errorMessage, I, Spinner, useToast, WhoText } from '../components/ui';
import { myRoutes, publicRoutes, routePosts, searchUsers, setPostCount } from '../lib/data';
import { db } from '../lib/firebase';
import { formatDistance, formatLap } from '../lib/format';
import { lngLatPairs } from '../lib/geo';
import { useMe } from '../lib/session';
import type { Profile, Route } from '../lib/types';

/** What a route on the map is, which sets its colour. */
type Kind = 'official' | 'creator' | 'private';

const KIND_COLOUR: Record<Kind, string> = { official: '#ffffff', creator: '#ffffff', private: '#ffffff' };
type Filter = 'all' | Kind;
const FILTER_LABEL: Record<Filter, string> = { all: 'All routes', official: 'Official', creator: 'Creators', private: 'Your routes' };

const kindOf = (r: Route): Kind => (!r.isPublic ? 'private' : r.official ? 'official' : 'creator');

/** Mapbox expression: the colour for a feature's `kind`. */
const KIND_PAINT = ['match', ['get', 'kind'], 'official', KIND_COLOUR.official, 'creator', KIND_COLOUR.creator, KIND_COLOUR.private] as unknown as string;

/** Where the map was last left (per device), so the next visit opens there without a jump. */
const CAMERA_KEY = 'explore-camera';
function savedCamera(): { center: [number, number]; zoom: number } | null {
  try {
    return JSON.parse(localStorage.getItem(CAMERA_KEY) ?? 'null');
  } catch {
    return null;
  }
}

/**
 * Explore: the map of routes, a search page for routes and drivers (like a maps app's), and a
 * preview card for the tapped route. The shell keeps it
 * mounted (hidden when off the tab), so it loads once in the background and opens instantly.
 */
export default function MapScreen({ visible = true }: { visible?: boolean }) {
  const toast = useToast();
  const { profile, isAdmin } = useMe();
  const [routes, setRoutes] = useState<Route[] | null>(null);
  /** Counted here for routes from before counts were kept on the route. */
  const [oldCounts, setOldCounts] = useState<Record<string, number>>({});
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const [camera] = useState(savedCamera);
  const [mapReady, setMapReady] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  /** The full-screen search page is open. */
  const [finding, setFinding] = useState(false);
  /** The route whose preview card is up. */
  const [picked, setPicked] = useState<Route | null>(null);
  const [recent, setRecent] = useState<Recent[]>(readRecent);
  const [drivers, setDrivers] = useState<Profile[] | null>(null);
  const [searching, setSearching] = useState(false);
  const term = q.trim().toLowerCase();

  // Drivers by username prefix, debounced.
  useEffect(() => {
    if (!term) {
      setDrivers(null);
      return;
    }
    setSearching(true);
    const t = window.setTimeout(() => {
      searchUsers(term)
        .then(setDrivers)
        .catch((e) => toast(errorMessage(e), 'error'))
        .finally(() => setSearching(false));
    }, 220);
    return () => window.clearTimeout(t);
  }, [term, q, toast]);

  // What the map and list show: the chip, then the search text.
  const shown = useMemo(() => {
    if (!routes) return null;
    return filter === 'all' ? routes : routes.filter((r) => kindOf(r) === filter);
  }, [routes, filter]);
  // The map's handlers are added once, so they look routes up here.
  const routesRef = useRef(routes);
  routesRef.current = routes;

  // The map's tiles get the network first; routes load once it has drawn (or after a few
  // seconds, if the map can't load), then go on top.
  const [routesDue, setRoutesDue] = useState(false);
  useEffect(() => {
    if (mapReady) setRoutesDue(true);
    const t = window.setTimeout(() => setRoutesDue(true), 4000);
    return () => window.clearTimeout(t);
  }, [mapReady]);
  // Each visit to the tab refetches the routes, so new ones show without reloading the map.
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    if (visible) setVisit((v) => v + 1);
  }, [visible]);

  useEffect(() => {
    if (!routesDue) return;
    // Public routes for everyone, plus your own private ones (only you can read those).
    Promise.all([publicRoutes(), myRoutes(profile.id).catch(() => [])])
      .then(async ([pub, mine]) => {
        setRoutes([...pub, ...mine.filter((r) => !r.isPublic && !r.hidden)]);
        // Routes from before counts were kept: count them once here; a moderator's visit stores it.
        // shortcut: a post landing between this count and the store is missed until the next recount.
        const old = pub.filter((r) => r.postCountV !== 1).slice(0, 150);
        const entries = await Promise.all(
          old.map(async (r) => {
            const c = await getCountFromServer(query(collection(db, 'posts'), where('routeId', '==', r.id), where('hidden', '==', false))).catch(() => null);
            if (c && isAdmin) void setPostCount(r.id, c.data().count).catch(() => undefined);
            return [r.id, c?.data().count ?? 0] as const;
          }),
        );
        if (entries.length) setOldCounts(Object.fromEntries(entries));
      })
      .catch((e) => {
        toast(errorMessage(e), 'error');
        setRoutes([]);
      });
  }, [routesDue, visit, toast, isAdmin, profile.id]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of routes ?? []) c[r.id] = r.postCountV === 1 ? Math.max(0, r.postCount ?? 0) : (oldCounts[r.id] ?? Math.max(0, r.postCount ?? 0));
    return c;
  }, [routes, oldCounts]);

  /** The routes the map was last fitted to: counts arriving must not move the map. */
  const fitted = useRef<string | null>(null);

  const draw = useCallback(() => {
    const map = mapRef.current;
    const routes = shown;
    if (!map || !routes) return;
    const starts: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: routes.map((r) => ({
        type: 'Feature',
        properties: { id: r.id, name: r.name, laps: counts[r.id] ?? 0, kind: kindOf(r) },
        geometry: { type: 'Point', coordinates: [r.start.lng, r.start.lat] },
      })),
    };
    const lines: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: routes.map((r) => ({
        type: 'Feature',
        properties: { id: r.id, name: r.name, kind: kindOf(r) },
        geometry: { type: 'LineString', coordinates: lngLatPairs(r.coords) },
      })),
    };
    // Fit when the set of routes changes (a chip, a search), not when only counts change.
    // The first time, a saved view stays put: it's where the driver left the map.
    const key = routes.map((r) => r.id).join();
    const refit = () => {
      if (fitted.current !== key && (fitted.current !== null || !camera)) fit(map, routes);
      fitted.current = key;
    };
    const s = map.getSource('starts') as mapboxgl.GeoJSONSource | undefined;
    if (s) {
      s.setData(starts);
      (map.getSource('lines') as mapboxgl.GeoJSONSource).setData(lines);
      refit();
      return;
    }
    map.addSource('lines', { type: 'geojson', data: lines });
    map.addSource('starts', { type: 'geojson', data: starts, cluster: true, clusterRadius: 48, clusterMaxZoom: 11 });
    map.addLayer({
      id: 'lines-casing',
      type: 'line',
      source: 'lines',
      minzoom: 10,
      paint: { 'line-color': '#0b0b0c', 'line-width': 8 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    map.addLayer({
      id: 'lines',
      type: 'line',
      source: 'lines',
      minzoom: 10,
      paint: { 'line-color': KIND_PAINT, 'line-width': 4.5 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    map.addLayer({
      id: 'clusters',
      type: 'circle',
      source: 'starts',
      filter: ['has', 'point_count'],
      paint: {
        // Clusters mix kinds, so they stay neutral; zoom in to see colours.
        'circle-color': '#ffffff',
        'circle-stroke-color': '#0b0b0c',
        'circle-stroke-width': 3,
        'circle-radius': ['step', ['get', 'point_count'], 18, 10, 24, 50, 30],
      },
    });
    map.addLayer({
      id: 'cluster-count',
      type: 'symbol',
      source: 'starts',
      filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 14, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'] },
      paint: { 'text-color': '#0b0b0c' },
    });
    // Pin size grows with the number of posted laps: busy routes read first.
    map.addLayer({
      id: 'pins',
      type: 'circle',
      source: 'starts',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': KIND_PAINT,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2.5,
        'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'laps']], 0, 7, 3, 11, 10, 18],
      },
    });
    map.addLayer({
      id: 'pin-labels',
      type: 'symbol',
      source: 'starts',
      filter: ['!', ['has', 'point_count']],
      minzoom: 9,
      layout: {
        'text-field': ['get', 'name'],
        'text-size': 13,
        'text-offset': [0, 1.5],
        'text-anchor': 'top',
        'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#0b0b0c', 'text-halo-width': 1.5 },
    });
    const open = (e: mapboxgl.MapMouseEvent & { features?: mapboxgl.MapboxGeoJSONFeature[] }) => {
      const id = e.features?.[0]?.properties?.id;
      const r = routesRef.current?.find((x) => x.id === id);
      if (r) setPicked(r);
    };
    map.on('click', 'pins', open);
    map.on('click', 'lines', open);
    // A tap on empty map puts the card away.
    map.on('click', (e) => {
      if (!map.queryRenderedFeatures(e.point, { layers: ['pins', 'lines', 'clusters'] }).length) setPicked(null);
    });
    map.on('click', 'clusters', (e) => {
      const f = e.features?.[0];
      if (!f) return;
      (map.getSource('starts') as mapboxgl.GeoJSONSource).getClusterExpansionZoom(f.properties!.cluster_id, (err, zoom) => {
        if (err || zoom == null) return;
        map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
      });
    });
    for (const layer of ['pins', 'lines', 'clusters']) {
      map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
    }
    refit();
  }, [shown, counts, camera]);

  useEffect(draw, [draw]);


  // The picked route fills the map between the search and its card.
  useEffect(() => {
    const map = mapRef.current;
    if (map && picked) map.fitBounds(picked.bbox as [number, number, number, number], { padding: { top: 150, bottom: 300, left: 40, right: 40 }, maxZoom: 15 });
  }, [picked]);

  const onReady = useCallback(
    (map: mapboxgl.Map) => {
      mapRef.current = map;
      setMapReady(true);
      draw();
      const keep = () => {
        try {
          const c = map.getCenter();
          localStorage.setItem(CAMERA_KEY, JSON.stringify({ center: [c.lng, c.lat], zoom: map.getZoom() }));
        } catch {
          // Private mode or storage full: the next visit just starts on the whole country.
        }
      };
      map.on('moveend', keep);
      return () => {
        map.off('moveend', keep);
        mapRef.current = null;
      };
    },
    [draw],
  );

  const remember = (item: Recent) => {
    const next = [item, ...recent.filter((x) => x.id !== item.id)].slice(0, 6);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Not saved: recents are a convenience.
    }
  };
  const close = () => {
    setFinding(false);
    setQ('');
  };
  const pick = (r: Route) => {
    remember({ id: r.id, kind: 'route', title: r.name, sub: describe(r) });
    close();
    setPicked(r);
  };

  const byLaps = (list: Route[]) => [...list].sort((a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0) || a.name.localeCompare(b.name));
  const matches = term && routes ? byLaps(routes.filter((r) => r.name.toLowerCase().includes(term.replace(/^@/, '')))).slice(0, 20) : [];
  const popular = routes ? byLaps(routes.filter((r) => r.isPublic)).slice(0, 8) : null;
  const routeRow = (r: Route) => (
    <button key={r.id} onClick={() => pick(r)} style={{ gridTemplateColumns: '48px 1fr auto' }}>
      <RouteGlyph route={r} strokeWidth={56} style={{ width: 48, height: 36 }} />
      <span style={{ minWidth: 0 }}>
        <span className="h2 ellipsis" style={{ display: 'block' }}>{r.name}</span>
        <span className="sub ellipsis" style={{ display: 'block' }}>{describe(r)}</span>
      </span>
      <span className="sub">{counts[r.id] ? `${counts[r.id]} ${counts[r.id] === 1 ? 'lap' : 'laps'}` : ''}</span>
    </button>
  );

  return (
    <main className="ph soft fixed explore" hidden={!visible}>
      <div className="map">
        <MapView onReady={onReady} center={camera?.center ?? [15.5, 49.8]} zoom={camera?.zoom ?? 6} height="100%" label="Routes" />
      </div>
      <div className="edge" />
      <div className="sb" />
      <div className="xp-top">
        <button className="glass field xp-bar" onClick={() => setFinding(true)}>
          <I n="search" size={18} />
          <span className="ellipsis">Search routes and drivers</span>
        </button>
        <div className="xp-chips" role="group" aria-label="Show">
          {(['all', 'official', 'private'] as Filter[]).map((f) => (
            <button key={f} className="glass chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {FILTER_LABEL[f]}
            </button>
          ))}
        </div>
      </div>

      {picked && (
        <section className="glass xp-card" aria-label={`${picked.name}, route`}>
          <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr auto', gap: 14, alignItems: 'center' }}>
            <RouteGlyph route={picked} strokeWidth={56} style={{ width: 64, height: 48 }} />
            <div style={{ minWidth: 0 }}>
              <div className="h2 ellipsis">{picked.name}</div>
              <div className="sub ellipsis">
                {describe(picked)}
                {counts[picked.id] ? ` · ${counts[picked.id]} ${counts[picked.id] === 1 ? 'lap' : 'laps'}` : ''}
              </div>
            </div>
            <button className="ib" aria-label="Close" onClick={() => setPicked(null)}>
              <I n="x" size={18} />
            </button>
          </div>
          {picked.isPublic && (
            <div className="between" style={{ marginTop: 12 }}>
              <span className="k">Record</span>
              <RecordCell routeId={picked.id} acc={!!picked.official} />
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 14 }}>
            <Link className="solid" style={{ height: 46 }} to={`/drive/${picked.id}`}>
              <I n="flag" sm />
              Drive
            </Link>
            <Link className="solid sec" style={{ height: 46 }} to={`/r/${picked.id}`}>
              Details
            </Link>
          </div>
        </section>
      )}

      {finding && (
        <div className="xp-find" role="dialog" aria-label="Search">
          <div className="sb" />
          <div className="xp-find-top">
            <label className="glass field" style={{ color: 'var(--ink-2)' }}>
              <button aria-label="Back to the map" onClick={close} style={{ display: 'grid' }}>
                <I n="back" size={20} />
              </button>
              <span className="visually-hidden">Search routes and drivers</span>
              <input
                type="search"
                placeholder="Routes and drivers"
                value={q}
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="search"
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') close();
                  if (e.key === 'Enter' && matches[0]) pick(matches[0]);
                }}
              />
              {searching ? (
                <Spinner label="Searching" />
              ) : (
                q && (
                  <button aria-label="Clear search" onClick={() => setQ('')} style={{ display: 'grid' }}>
                    <I n="x" size={18} />
                  </button>
                )
              )}
            </label>
          </div>
          <div className="xp-find-body">
            {!term ? (
              <>
                {recent.length > 0 && (
                  <>
                    <div className="k">Recent</div>
                    <div className="rows">
                      {recent.map((x) => {
                        const r = x.kind === 'route' ? routes?.find((r) => r.id === x.id) : undefined;
                        const inner = (
                          <>
                            <span className="xp-ic"><I n="history" size={18} /></span>
                            <span style={{ minWidth: 0 }}>
                              <span className="h2 ellipsis" style={{ display: 'block' }}>{x.title}</span>
                              <span className="sub ellipsis" style={{ display: 'block' }}>{x.sub}</span>
                            </span>
                            <I n="fwd" style={{ color: 'var(--ink-2)' }} />
                          </>
                        );
                        return x.kind === 'user' ? (
                          <Link key={x.id} to={`/u/${x.username}`} onClick={close}>{inner}</Link>
                        ) : r ? (
                          <button key={x.id} onClick={() => pick(r)}>{inner}</button>
                        ) : null;
                      })}
                    </div>
                  </>
                )}
                <div className="k" style={{ marginTop: recent.length ? 18 : 0 }}>Popular routes</div>
                {popular === null ? (
                  <div style={{ display: 'grid', placeItems: 'center', padding: 20 }}><Spinner /></div>
                ) : popular.length === 0 ? (
                  <p className="lbl" style={{ padding: '10px 0' }}>No routes yet. When a creator publishes one, it shows up here with its leaderboard.</p>
                ) : (
                  <div className="rows">{popular.map(routeRow)}</div>
                )}
              </>
            ) : (
              <>
                <div className="k">Routes</div>
                {routes === null ? (
                  <div style={{ display: 'grid', placeItems: 'center', padding: 20 }}><Spinner /></div>
                ) : matches.length === 0 ? (
                  <p className="lbl" style={{ padding: '10px 0' }}>No route name contains “{q.trim()}”.</p>
                ) : (
                  <div className="rows">{matches.map(routeRow)}</div>
                )}
                <div className="k" style={{ marginTop: 18 }}>Drivers</div>
                {drivers && drivers.length === 0 && !searching ? (
                  <p className="lbl" style={{ padding: '10px 0' }}>No driver&rsquo;s name or @username starts with “{q.trim().replace(/^@/, '')}”.</p>
                ) : (
                  <div className="rows">
                    {(drivers ?? []).map((p) => (
                      <Link
                        key={p.id}
                        to={`/u/${p.username}`}
                        onClick={() => {
                          remember({ id: p.id, kind: 'user', username: p.username, title: p.displayName || p.username, sub: `@${p.username}` });
                          close();
                        }}
                      >
                        <Avatar name={p.username} hue={p.avatarHue} uid={p.id} />
                        <WhoText p={p} />
                        <I n="fwd" style={{ color: 'var(--ink-2)' }} />
                      </Link>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

/** A route's one-line description: length and what kind it is. */
const describe = (r: Route) =>
  `${formatDistance(r.lengthM)} · ${r.official ? 'Official' : !r.isPublic ? 'Private' : r.isLoop ? 'Lap' : r.startType[0].toUpperCase() + r.startType.slice(1)}`;

/** What the search page lists under Recent (per device). */
type Recent = { id: string; kind: 'route' | 'user'; title: string; sub: string; username?: string };
const RECENT_KEY = 'explore-recent';
function readRecent(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** The route record, as on the leaderboard's first row. */
function RecordCell({ routeId, acc }: { routeId: string; acc: boolean }) {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    routePosts(routeId, 1)
      .then((p) => live && p[0] && setTop(p[0].totalMs))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [routeId]);
  if (top == null) return null;
  return <span className={`t t4${acc ? ' acc' : ''}`}>{formatLap(top)}</span>;
}

function fit(map: mapboxgl.Map, routes: Route[]) {
  if (!routes.length) return;
  let w = 180, s = 90, e = -180, n = -90;
  routes.forEach((r) => {
    w = Math.min(w, r.bbox[0]);
    s = Math.min(s, r.bbox[1]);
    e = Math.max(e, r.bbox[2]);
    n = Math.max(n, r.bbox[3]);
  });
  // Leave room for the search and chips on top and the tab bar below.
  map.fitBounds([w, s, e, n], { padding: { top: 150, bottom: 140, left: 40, right: 40 }, maxZoom: 13, duration: 0 });
}
