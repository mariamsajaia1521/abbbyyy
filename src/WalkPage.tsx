import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { deleteWalk, getWalk } from "./api";
import { formatDate } from "./dates";
import { errorMessage } from "./firebase";
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  LocateFixed,
  MapPin,
  Pause,
  PawPrint,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "./components/icons";
import {
  Button,
  Dialog,
  EmptyState,
  ErrorNotice,
  SectionHead,
} from "./components/UI";
import type { LivePosition, WalkTracker } from "./useWalkTracker";
import type { Pet, RoutePoint, WalkSession } from "./types";

const DEFAULT_CENTER: [number, number] = [41.7151, 44.8271];

function LiveMap({
  route,
  livePosition = null,
  tracking,
  manualMode = false,
  interactiveLive = true,
  onMapClick,
  onLocate,
}: {
  route: RoutePoint[];
  livePosition?: LivePosition | null;
  tracking: boolean;
  manualMode?: boolean;
  interactiveLive?: boolean;
  onMapClick?: (lat: number, lng: number) => void;
  onLocate?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const lineRef = useRef<L.Polyline | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const liveMarkerRef = useRef<L.Marker | null>(null);
  const startMarkerRef = useRef<L.CircleMarker | null>(null);
  const onClickRef = useRef(onMapClick);
  onClickRef.current = onMapClick;

  const [tileError, setTileError] = useState(false);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const hasCenteredLiveRef = useRef(false);

  const routeLast = route.at(-1);
  const activePoint = livePosition || routeLast;

  useEffect(() => {
    followingRef.current = following;
  }, [following]);

  useEffect(() => {
    if (!container.current || mapRef.current) return;
    const initialLatLng: [number, number] = activePoint
      ? [activePoint.lat, activePoint.lng]
      : DEFAULT_CENTER;

    const map = L.map(container.current, {
      zoomControl: true,
      scrollWheelZoom: false,
    }).setView(initialLatLng, activePoint ? 17 : 13);
    mapRef.current = map;

    const tiles = L.tileLayer(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      },
    );
    tiles.on("tileerror", () => setTileError(true));
    tiles.on("load", () => setTileError(false));
    tiles.addTo(map);

    accuracyCircleRef.current = L.circle(initialLatLng, {
      radius: livePosition?.accuracy || 0,
      color: "#FD6F00",
      weight: 1,
      opacity: livePosition ? 0.42 : 0,
      fillColor: "#FD6F00",
      fillOpacity: livePosition ? 0.12 : 0,
      interactive: false,
    }).addTo(map);

    lineRef.current = L.polyline([], {
      color: "#FD6F00",
      weight: 5,
      opacity: 0.94,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(map);

    startMarkerRef.current = L.circleMarker(initialLatLng, {
      radius: 6,
      color: "#ffffff",
      fillColor: "#10b981",
      fillOpacity: 0,
      opacity: 0,
      weight: 2.5,
      interactive: false,
    }).addTo(map);

    const liveIcon = L.divIcon({
      className: "live-beacon-icon",
      iconSize: [34, 34],
      iconAnchor: [17, 17],
      html: '<span class="live-beacon-ring"></span><span class="live-beacon-core"></span>',
    });

    liveMarkerRef.current = L.marker(initialLatLng, {
      icon: liveIcon,
      opacity: activePoint ? 1 : 0,
      interactive: false,
      zIndexOffset: 500,
    }).addTo(map);

    map.on("dragstart", () => {
      if (interactiveLive) {
        followingRef.current = false;
        setFollowing(false);
      }
    });

    map.on("click", (event: L.LeafletMouseEvent) => {
      onClickRef.current?.(event.latlng.lat, event.latlng.lng);
    });

    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      lineRef.current = null;
      accuracyCircleRef.current = null;
      liveMarkerRef.current = null;
      startMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const segments: L.LatLngExpression[][] = [];
    for (const point of route) {
      if (!segments.length || point.segment_start) segments.push([]);
      segments.at(-1)!.push([point.lat, point.lng]);
    }
    lineRef.current?.setLatLngs(segments);

    if (route.length > 0 && startMarkerRef.current) {
      startMarkerRef.current.setLatLng([route[0].lat, route[0].lng]);
      startMarkerRef.current.setStyle({ opacity: 1, fillOpacity: 1 });
    } else if (startMarkerRef.current) {
      startMarkerRef.current.setStyle({ opacity: 0, fillOpacity: 0 });
    }

    const focusPoint = manualMode ? routeLast || livePosition : livePosition || routeLast;

    if (livePosition && accuracyCircleRef.current) {
      accuracyCircleRef.current.setLatLng([livePosition.lat, livePosition.lng]);
      accuracyCircleRef.current.setRadius(Math.max(livePosition.accuracy, 4));
      accuracyCircleRef.current.setStyle({
        opacity: 0.42,
        fillOpacity: 0.12,
      });
    } else if (accuracyCircleRef.current) {
      accuracyCircleRef.current.setStyle({ opacity: 0, fillOpacity: 0 });
    }

    if (!focusPoint) {
      liveMarkerRef.current?.setOpacity(0);
      return;
    }

    liveMarkerRef.current?.setLatLng([focusPoint.lat, focusPoint.lng]);
    liveMarkerRef.current?.setOpacity(1);

    if (interactiveLive) {
      if (!hasCenteredLiveRef.current) {
        hasCenteredLiveRef.current = true;
        map.setView([focusPoint.lat, focusPoint.lng], 17, { animate: false });
      } else if (followingRef.current) {
        map.panTo([focusPoint.lat, focusPoint.lng], {
          animate: true,
          duration: 0.45,
        });
      }
    } else if (route.length > 1) {
      map.fitBounds(
        L.latLngBounds(route.map((point) => [point.lat, point.lng])),
        { padding: [30, 30], maxZoom: 17 },
      );
    } else {
      map.setView([focusPoint.lat, focusPoint.lng], 16);
    }
  }, [route, livePosition, tracking, manualMode, interactiveLive, routeLast]);

  function centerOnLive() {
    setFollowing(true);
    followingRef.current = true;
    const target = manualMode ? routeLast || livePosition : livePosition || routeLast;
    if (target && mapRef.current) {
      mapRef.current.setView(
        [target.lat, target.lng],
        Math.max(mapRef.current.getZoom(), 17),
        { animate: true },
      );
    }
    if (!livePosition) onLocate?.();
  }

  return (
    <div className="map-wrap">
      <div
        ref={container}
        className="leaflet-map"
        style={manualMode ? { cursor: "crosshair" } : undefined}
        role="region"
        aria-label="სეირნობის მარშრუტის ლაივ რუკა"
      />
      {interactiveLive && (
        <button
          type="button"
          className={`map-locate-btn ${following && livePosition ? "active" : ""}`}
          onClick={centerOnLive}
          aria-label="მიმდინარე მდებარეობაზე დაბრუნება"
          title="მიმდინარე მდებარეობაზე დაბრუნება"
        >
          <LocateFixed size={18} />
        </button>
      )}
      {!activePoint && !tileError && (
        <span className="map-status-banner" role="status">
          {manualMode
            ? "დააჭირე რუკაზე სეირნობის საწყისი წერტილის მოსანიშნად."
            : "მდებარეობის განსაზღვრა მიმდინარეობს — რუკაზე მალე გამოჩნდება ზუსტი წერტილი."}
        </span>
      )}
      {tileError && (
        <span className="map-tile-error" role="status">
          რუკის ფონი ვერ ჩაიტვირთა. GPS კოორდინატების ჩაწერა გრძელდება.
        </span>
      )}
    </div>
  );
}

export function WalkPage({
  pet,
  walks,
  tracker,
  onChanged,
}: {
  pet: Pet;
  walks: WalkSession[];
  tracker: WalkTracker;
  onChanged: () => Promise<void>;
}) {
  const [deleting, setDeleting] = useState<WalkSession | null>(null);
  const [view, setView] = useState<WalkSession | null>(null);
  const [viewLoading, setViewLoading] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const completed = walks.filter((walk) => walk.ended_at);
  const coins = completed.reduce((sum, walk) => sum + walk.paw_coins, 0);
  const minutes = Math.floor(tracker.elapsed / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (tracker.elapsed % 60).toString().padStart(2, "0");

  const fixAgeSeconds = tracker.livePosition
    ? Math.max(0, Math.floor((tracker.now - tracker.livePosition.timestamp) / 1000))
    : null;
  const fixAgeLabel =
    fixAgeSeconds === null
      ? "—"
      : fixAgeSeconds <= 2
        ? "ახლახანს"
        : `${fixAgeSeconds} წმ წინ`;

  async function openWalk(walk: WalkSession) {
    if (viewLoading) return;
    setViewLoading(walk.id);
    setError("");
    try {
      setView(await getWalk(walk.id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setViewLoading("");
    }
  }

  async function remove() {
    if (!deleting || busy) return;
    setBusy(true);
    setError("");
    try {
      await deleteWalk(deleting.id);
      await onChanged();
      setDeleting(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function copyCurrentUrl() {
    try {
      await navigator.clipboard?.writeText(window.location.href);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 3000);
    } catch {
      setCopiedUrl(false);
    }
  }

  const headerIndicator = tracker.tracking
    ? tracker.manualMode
      ? "რუკაზე მონიშვნა აქტიურია"
      : `ლაივში იწერება${tracker.livePosition ? ` · ±${tracker.livePosition.accuracy} მ` : ""}`
    : tracker.livePosition
      ? `ლაივ GPS · ±${tracker.livePosition.accuracy} მ`
      : tracker.gpsState === "blocked"
        ? "GPS წვდომა დაბლოკილია"
        : tracker.gpsState === "locating"
          ? "GPS სიგნალის ძიება…"
          : tracker.session
            ? "სეირნობა შეჩერებულია"
            : "GPS მზადდება";

  return (
    <>
      <SectionHead
        eyebrow="პირდაპირი GPS რადარი"
        title="სეირნობის რადარი"
        description="იხილე ზუსტი მდებარეობა რეალურ დროში, ჩაწერე მარშრუტი და დააგროვე PawCoins."
      >
        <span className="coin-balance">
          <PawPrint size={19} aria-hidden="true" />
          {coins}
          <small>PawCoins</small>
        </span>
      </SectionHead>
      <div className="walk-layout">
        <section className="card walk-map-card">
          <div className="card-heading">
            <span
              className={`gps-indicator ${
                tracker.tracking || tracker.gpsState === "ready" ? "live" : ""
              }`}
            >
              <span />
              {headerIndicator}
            </span>
            <span className="map-private">
              <ShieldCheck size={15} />
              პირადი მარშრუტი
            </span>
          </div>
          <LiveMap
            route={tracker.route}
            livePosition={tracker.livePosition}
            tracking={tracker.tracking}
            manualMode={tracker.manualMode}
            interactiveLive
            onMapClick={(lat, lng) => tracker.addManualPoint(lat, lng)}
            onLocate={() => tracker.refreshGps()}
          />
          <div className="gps-status-row">
            <p className="gps-status">{tracker.gpsStatus}</p>
            {!tracker.manualMode && (
              <button
                type="button"
                className="text-link gps-refresh-link"
                onClick={() => tracker.refreshGps()}
              >
                <RefreshCw size={13} />
                განახლება
              </button>
            )}
          </div>
          {tracker.gpsState === "blocked" && !tracker.manualMode && (
            <div className="gps-blocked-card" role="region" aria-label="GPS წვდომის აღდგენა">
              <div className="gps-blocked-copy">
                <strong>
                  {tracker.isEmbeddedFrame
                    ? "პრევიუ ფანჯარა (iframe) ბლოკავს მდებარეობას"
                    : "მდებარეობაზე წვდომა დაბლოკილია"}
                </strong>
                <p>
                  {tracker.isEmbeddedFrame
                    ? "iPhone / Safari და ჩაშენებული პრევიუ უსაფრთხოების გამო ბლოკავს GPS-ს ფანჯრის შიგნით. გახსენი აპლიკაცია პირდაპირ Safari-ში ან Chrome-ში სრული ლაივ ტრეკინგისთვის."
                    : "ჩართე მდებარეობის ნებართვა ბრაუზერის მისამართის ველიდან ან ტელეფონის პარამეტრებში (Settings → Safari / Privacy → Location Services) და დააჭირე „ხელახლა ცდა“."}
                </p>
              </div>
              <div className="gps-blocked-actions">
                {tracker.isEmbeddedFrame && typeof window !== "undefined" && (
                  <a
                    className="btn btn-primary"
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink size={16} />
                    ბრაუზერში გახსნა (GPS)
                  </a>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void copyCurrentUrl()}
                >
                  <Copy size={15} />
                  {copiedUrl ? "ბმული კოპირებულია" : "ბმულის კოპირება"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => tracker.refreshGps()}
                >
                  <RefreshCw size={15} />
                  ხელახლა ცდა
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void tracker.beginManual()}
                >
                  <MapPin size={15} />
                  რუკაზე მონიშვნით გაგრძელება
                </Button>
              </div>
            </div>
          )}
        </section>
        <aside className="card walk-controls">
          <span className="eyebrow">{pet.name} — ლაივ ტრეკერი</span>
          <h2>მიმდინარე პოზიცია</h2>
          <div className="live-telemetry">
            <div>
              <span>სიზუსტე</span>
              <strong
                className={
                  tracker.gpsState === "ready"
                    ? "signal-good"
                    : tracker.gpsState === "weak"
                      ? "signal-warn"
                      : ""
                }
              >
                {tracker.livePosition
                  ? `±${tracker.livePosition.accuracy} მ`
                  : "ძიება…"}
              </strong>
            </div>
            <div>
              <span>სიჩქარე</span>
              <strong>{tracker.speedKmh.toFixed(1)} კმ/სთ</strong>
            </div>
            <div>
              <span>სიგნალი</span>
              <strong>{fixAgeLabel}</strong>
            </div>
          </div>
          <div className="tracker-stats">
            <div>
              <span>გავლილი მანძილი</span>
              <strong>
                {(tracker.distance / 1000).toFixed(2)}
                <small>კმ</small>
              </strong>
            </div>
            <div>
              <span>დრო დაწყებიდან</span>
              <strong className="timer">
                {minutes}:{seconds}
              </strong>
            </div>
            <div>
              <span>მოსალოდნელი PawCoins</span>
              <strong>
                {Math.floor(tracker.distance / 10)}
                <small>ქულა</small>
              </strong>
            </div>
          </div>
          {tracker.error && <ErrorNotice message={tracker.error} />}
          {tracker.tracking ? (
            <Button
              variant="secondary"
              busy={tracker.busy}
              onClick={() => void tracker.pauseAndSave()}
            >
              <Pause size={17} />
              შეჩერება
            </Button>
          ) : (
            <>
              <Button
                variant="terracotta"
                busy={tracker.busy}
                onClick={() => void tracker.begin()}
              >
                <Play size={17} />
                {tracker.session ? "GPS-ით გაგრძელება" : "სეირნობის დაწყება"}
              </Button>
              <Button
                variant="ghost"
                busy={tracker.busy}
                onClick={() => void tracker.beginManual()}
              >
                <MapPin size={16} />
                რუკაზე ხელით მონიშვნა
              </Button>
            </>
          )}
          {tracker.session && (
            <Button
              variant="primary"
              busy={tracker.busy}
              onClick={() => void tracker.finish()}
            >
              დასრულება და შენახვა
              <Check size={17} />
            </Button>
          )}
          <p className="field-hint">
            1 კმ = 100 PawCoins. ჩაწერისას GPS წერტილები ფილტრავს ცდომილებას,
            ხოლო შენი მდებარეობა მხოლოდ შენთვის ჩანს.
          </p>
          {tracker.lastSaved && (
            <p className="sync-status">
              <ShieldCheck size={13} />
              ბოლო შენახვა:{" "}
              {new Date(tracker.lastSaved).toLocaleTimeString("ka-GE", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          )}
        </aside>
      </div>
      <section className="walk-history">
        {error && !deleting && <ErrorNotice message={error} />}
        <div className="card-heading">
          <h2>გავლილი თავგადასავლები</h2>
          <span className="section-count">{completed.length} სეირნობა</span>
        </div>
        {completed.length ? (
          <div className="walk-history-grid">
            {completed.map((walk) => (
              <article key={walk.id} className="card walk-history-card">
                <span className="card-icon sage-icon">
                  <MapPin size={21} />
                </span>
                <div>
                  <h3>{formatDate(walk.started_at, true)}</h3>
                  <p>
                    {(walk.distance_m / 1000).toFixed(2)} კმ ·{" "}
                    {Math.max(
                      0,
                      Math.round(
                        (Date.parse(walk.ended_at!) -
                          Date.parse(walk.started_at)) /
                          60_000,
                      ),
                    )}{" "}
                    წთ
                  </p>
                </div>
                <span className="walk-earned">+{walk.paw_coins} ქულა</span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="შენახული მარშრუტის ნახვა"
                  disabled={!!viewLoading}
                  aria-busy={viewLoading === walk.id}
                  onClick={() => void openWalk(walk)}
                >
                  <ArrowRight size={18} />
                </button>
                <button
                  type="button"
                  className="icon-button danger-text"
                  aria-label="სეირნობის წაშლა"
                  onClick={() => setDeleting(walk)}
                >
                  <Trash2 size={17} />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <section className="card">
            <EmptyState
              kind="walk"
              title="პირველი თავგადასავალი გელოდებათ"
              description="შენი რეალური მარშრუტები და გამომუშავებული PawCoins აქ შეინახება."
            />
          </section>
        )}
      </section>
      {deleting && (
        <Dialog
          title="სეირნობის წაშლა"
          onClose={() => setDeleting(null)}
          busy={busy}
        >
          <p className="modal-description">
            მარშრუტი და ამ სეირნობის {deleting.paw_coins} PawCoins წაიშლება.
            მოქმედების დაბრუნება შეუძლებელია.
          </p>
          {error && <ErrorNotice message={error} />}
          <div className="modal-actions">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => setDeleting(null)}
            >
              გაუქმება
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void remove()}>
              წაშლა
            </Button>
          </div>
        </Dialog>
      )}
      {view && (
        <Dialog
          title={`${formatDate(view.started_at, true)} — მარშრუტი`}
          wide
          onClose={() => setView(null)}
        >
          <LiveMap route={view.route} tracking={false} interactiveLive={false} />
          <p className="modal-description">
            {(view.distance_m / 1000).toFixed(2)} კმ · {view.paw_coins} PawCoins
          </p>
        </Dialog>
      )}
    </>
  );
}
