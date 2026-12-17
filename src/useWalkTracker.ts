import { useCallback, useEffect, useRef, useState } from "react";
import { startWalk, updateWalk } from "./api";
import { distanceMeters, routeDistance } from "./domain";
import { errorMessage } from "./firebase";
import type { Pet, RoutePoint, WalkSession } from "./types";

export type LivePosition = {
  lat: number;
  lng: number;
  accuracy: number;
  heading: number | null;
  speedMps: number | null;
  timestamp: number;
};

export type GpsState = "idle" | "locating" | "ready" | "weak" | "blocked" | "error";

export const isEmbeddedFrame =
  typeof window !== "undefined" && window.self !== window.top;

function gpsError(cause: GeolocationPositionError): Error {
  return new Error(
    cause.code === 1
      ? isEmbeddedFrame
        ? "USER:ბრაუზერის პრევიუ ფანჯარაში მდებარეობა დაბლოკილია. ლაივ GPS-ისთვის გახსენი აპლიკაცია ცალკე ბრაუზერში."
        : "USER:მდებარეობაზე წვდომა დაბლოკილია. ჩართე მდებარეობის ნებართვა ბრაუზერის ან ტელეფონის პარამეტრებში."
      : cause.code === 3
        ? "USER:GPS სიგნალის მიღებას დრო დასჭირდა. გადი ღია სივრცეში ან სცადე თავიდან."
        : "USER:GPS მდებარეობა მიუწვდომელია. გადაამოწმე მოწყობილობის პარამეტრები.",
  );
}

function getPositionOnce(
  options: PositionOptions,
): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, options),
  );
}

async function currentPosition(): Promise<GeolocationPosition> {
  if (!window.isSecureContext || !navigator.geolocation) {
    throw new Error("USER:GPS-ს სჭირდება HTTPS კავშირი და მდებარეობის მხარდაჭერა.");
  }
  try {
    return await getPositionOnce({
      enableHighAccuracy: true,
      timeout: 10_000,
      maximumAge: 0,
    });
  } catch (firstError) {
    const geoErr = firstError as GeolocationPositionError;
    if (geoErr && geoErr.code === 1) throw gpsError(geoErr);
    try {
      return await getPositionOnce({
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: 15_000,
      });
    } catch (fallbackError) {
      throw gpsError(fallbackError as GeolocationPositionError);
    }
  }
}

function toLivePosition(position: GeolocationPosition): LivePosition {
  const { latitude, longitude, accuracy, heading, speed } = position.coords;
  return {
    lat: latitude,
    lng: longitude,
    accuracy: Math.max(0, Math.round(accuracy)),
    heading: heading !== null && Number.isFinite(heading) ? heading : null,
    speedMps:
      speed !== null && Number.isFinite(speed) && speed >= 0 ? speed : null,
    timestamp: Math.round(position.timestamp || Date.now()),
  };
}

function toRoutePoint(position: LivePosition): RoutePoint {
  return {
    lat: position.lat,
    lng: position.lng,
    accuracy: position.accuracy,
    timestamp: position.timestamp,
  };
}

function isValidLivePosition(point: LivePosition): boolean {
  return (
    [point.lat, point.lng, point.timestamp, point.accuracy].every(
      Number.isFinite,
    ) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180 &&
    point.accuracy >= 0 &&
    point.accuracy <= 2500
  );
}

function acceptRecordedPoint(
  last: RoutePoint | undefined,
  point: RoutePoint,
  maxAccuracy: number,
): boolean {
  if (
    ![point.lat, point.lng, point.timestamp, point.accuracy].every(
      Number.isFinite,
    ) ||
    Math.abs(point.lat) > 90 ||
    Math.abs(point.lng) > 180 ||
    point.accuracy < 0 ||
    point.accuracy > maxAccuracy
  ) {
    return false;
  }
  if (!last) return true;
  const seconds = (point.timestamp - last.timestamp) / 1000;
  if (seconds < 1) return false;
  const meters = distanceMeters(last, point);
  const noiseFloor = Math.max(3, Math.min(point.accuracy * 0.4, 10));
  return meters >= noiseFloor && meters / seconds <= 8.5;
}

function formatGpsLabel(accuracy: number): { state: GpsState; label: string } {
  if (accuracy <= 35) {
    return {
      state: "ready",
      label: `ლაივ GPS · ±${Math.round(accuracy)} მ`,
    };
  }
  return {
    state: "weak",
    label: `ლაივ GPS · ±${Math.round(accuracy)} მ (სუსტი სიგნალი)`,
  };
}

export function useWalkTracker(
  pet: Pet,
  walks: WalkSession[],
  onChanged: () => Promise<void>,
  liveEnabled = false,
) {
  const [session, setSession] = useState<WalkSession | null>(null);
  const [route, setRoute] = useState<RoutePoint[]>([]);
  const [livePosition, setLivePosition] = useState<LivePosition | null>(null);
  const [gpsState, setGpsState] = useState<GpsState>("idle");
  const [gpsStatus, setGpsStatus] = useState("GPS სიგნალის ძიება…");
  const [speedKmh, setSpeedKmh] = useState(0);
  const [tracking, setTracking] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [lastSaved, setLastSaved] = useState<number | null>(null);
  const [watchNonce, setWatchNonce] = useState(0);

  const sessionRef = useRef<WalkSession | null>(null);
  const routeRef = useRef<RoutePoint[]>([]);
  const livePositionRef = useRef<LivePosition | null>(null);
  const trackingRef = useRef(false);
  const manualModeRef = useRef(false);
  const resumeBreakPendingRef = useRef(false);
  const watch = useRef<number | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const dirty = useRef(false);
  const lock = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    trackingRef.current = tracking;
  }, [tracking]);

  useEffect(() => {
    manualModeRef.current = manualMode;
  }, [manualMode]);

  useEffect(() => {
    if (sessionRef.current?.pet_id === pet.id) return;
    const active = walks.find((walk) => !walk.ended_at) || null;
    sessionRef.current = active;
    routeRef.current = active?.route || [];
    resumeBreakPendingRef.current = Boolean(active?.route.length);
    setSession(active);
    setRoute(active?.route || []);
    setLastSaved(active ? Date.now() : null);
    setManualMode(false);
    manualModeRef.current = false;
  }, [pet.id, walks]);

  const pause = useCallback(() => {
    trackingRef.current = false;
    manualModeRef.current = false;
    if (routeRef.current.length) resumeBreakPendingRef.current = true;
    setTracking(false);
    setManualMode(false);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (watch.current !== null) {
        navigator.geolocation.clearWatch(watch.current);
        watch.current = null;
      }
    };
  }, []);

  const persist = useCallback(() => {
    if (!sessionRef.current || !dirty.current) return queue.current;
    const id = sessionRef.current.id;
    const snapshot = [...routeRef.current];
    dirty.current = false;
    queue.current = queue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await updateWalk(id, snapshot);
          if (mounted.current) {
            setLastSaved(Date.now());
            setError("");
          }
        } catch (cause) {
          dirty.current = true;
          if (mounted.current) setError(errorMessage(cause));
          throw cause;
        }
      });
    return queue.current;
  }, []);

  const handleIncomingGps = useCallback((raw: GeolocationPosition) => {
    if (!mounted.current) return;
    const next = toLivePosition(raw);
    if (!isValidLivePosition(next)) return;

    const prevLive = livePositionRef.current;
    let resolvedSpeed = 0;
    if (next.speedMps !== null) {
      resolvedSpeed = next.speedMps < 0.35 ? 0 : next.speedMps * 3.6;
    } else if (prevLive) {
      const dt = (next.timestamp - prevLive.timestamp) / 1000;
      const dist = distanceMeters(prevLive, next);
      if (dt >= 0.8 && dt <= 10) {
        const mps = dist / dt;
        const minMotion = Math.max(2, Math.min(next.accuracy * 0.4, 8));
        resolvedSpeed = dist >= minMotion && mps <= 12 ? mps * 3.6 : 0;
      }
    }

    livePositionRef.current = next;
    setLivePosition(next);
    setSpeedKmh(Number(resolvedSpeed.toFixed(1)));
    setNow(Date.now());
    setError("");

    const status = formatGpsLabel(next.accuracy);
    setGpsState(status.state);
    setGpsStatus(status.label);

    if (
      trackingRef.current &&
      !manualModeRef.current &&
      sessionRef.current
    ) {
      const candidate = toRoutePoint(next);
      const last = routeRef.current.at(-1);
      if (resumeBreakPendingRef.current && last) {
        if (
          next.accuracy <= 80 &&
          candidate.timestamp - last.timestamp >= 1000
        ) {
          resumeBreakPendingRef.current = false;
          routeRef.current = [
            ...routeRef.current,
            { ...candidate, segment_start: true },
          ];
          setRoute(routeRef.current);
          dirty.current = true;
        }
        return;
      }

      if (!acceptRecordedPoint(last, candidate, 65)) return;
      routeRef.current = [...routeRef.current, candidate];
      setRoute(routeRef.current);
      dirty.current = true;

      if (routeRef.current.length >= 10_000) {
        trackingRef.current = false;
        setTracking(false);
        setError(
          "სეირნობამ ჩანაწერების ზღვარს მიაღწია. შეინახე მიმდინარე მარშრუტი.",
        );
      }
    }
  }, []);

  const shouldWatch = (liveEnabled || tracking) && !manualMode;

  useEffect(() => {
    if (!shouldWatch) {
      if (watch.current !== null) {
        navigator.geolocation.clearWatch(watch.current);
        watch.current = null;
      }
      return;
    }

    if (!window.isSecureContext || !navigator.geolocation) {
      setGpsState("error");
      setGpsStatus(
        "GPS-ს სჭირდება HTTPS კავშირი და მდებარეობის მხარდაჭერა",
      );
      return;
    }

    setGpsState((prev) => (livePositionRef.current ? prev : "locating"));
    setGpsStatus((prev) =>
      livePositionRef.current ? prev : "ლაივ GPS სიგნალის ძიება…",
    );

    const watchId = navigator.geolocation.watchPosition(
      handleIncomingGps,
      (cause) => {
        if (!mounted.current) return;
        const msg = gpsError(cause).message.replace("USER:", "");
        if (cause.code === 1) {
          setGpsState("blocked");
          setGpsStatus(
            isEmbeddedFrame
              ? "პრევიუ ფანჯარაში მდებარეობა დაბლოკილია"
              : "მდებარეობაზე წვდომა დაბლოკილია ბრაუზერში",
          );
          setError(msg);
          if (trackingRef.current) {
            pause();
            void persist().catch(() => undefined);
          }
        } else if (!livePositionRef.current) {
          setGpsState("weak");
          setGpsStatus(msg);
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
    );
    watch.current = watchId;

    // Warm up immediately with a one-shot request if no live fix yet
    if (!livePositionRef.current) {
      void currentPosition()
        .then((pos) => handleIncomingGps(pos))
        .catch(() => undefined);
    }

    return () => {
      navigator.geolocation.clearWatch(watchId);
      if (watch.current === watchId) watch.current = null;
    };
  }, [shouldWatch, watchNonce, handleIncomingGps, pause, persist]);

  useEffect(() => {
    if (!tracking && !session && !liveEnabled) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (
        livePositionRef.current &&
        current - livePositionRef.current.timestamp > 8_000
      ) {
        setSpeedKmh(0);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [tracking, session, liveEnabled]);

  useEffect(() => {
    if (!tracking) return;
    const sync = setInterval(() => {
      void persist().catch(() => undefined);
    }, 10_000);
    return () => clearInterval(sync);
  }, [tracking, persist]);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (trackingRef.current || dirty.current) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);

  function appendInitialOrResumePoint(point: RoutePoint) {
    if (!routeRef.current.length) {
      routeRef.current = [point];
      setRoute([point]);
      dirty.current = true;
      resumeBreakPendingRef.current = false;
    } else if (
      point.timestamp - routeRef.current.at(-1)!.timestamp >= 1000
    ) {
      routeRef.current = [
        ...routeRef.current,
        { ...point, segment_start: true },
      ];
      setRoute(routeRef.current);
      dirty.current = true;
      resumeBreakPendingRef.current = false;
    }
  }

  const refreshGps = useCallback(() => {
    setError("");
    setGpsState("locating");
    setGpsStatus("ლაივ GPS სიგნალის განახლება…");
    if (window.isSecureContext && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => handleIncomingGps(pos),
        (cause) => {
          if (!mounted.current) return;
          if (cause.code === 1) {
            setGpsState("blocked");
            setGpsStatus(
              isEmbeddedFrame
                ? "პრევიუ ფანჯარაში მდებარეობა დაბლოკილია"
                : "მდებარეობაზე წვდომა დაბლოკილია ბრაუზერში",
            );
            setError(gpsError(cause).message.replace("USER:", ""));
          } else {
            setGpsState("weak");
            setGpsStatus(gpsError(cause).message.replace("USER:", ""));
          }
        },
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
      );
    }
    setWatchNonce((value) => value + 1);
  }, [handleIncomingGps]);

  async function begin() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setManualMode(false);
    manualModeRef.current = false;
    try {
      const existingLive = livePositionRef.current;
      const freshLive =
        existingLive &&
        Date.now() - existingLive.timestamp <= 15_000 &&
        existingLive.accuracy <= 100
          ? existingLive
          : toLivePosition(await currentPosition());

      if (!isValidLivePosition(freshLive) || freshLive.accuracy > 5000) {
        throw new Error(
          "USER:GPS სიზუსტე არასაკმარისია. გადი ღია სივრცეში ან მონიშნე წერტილი რუკაზე.",
        );
      }

      livePositionRef.current = freshLive;
      setLivePosition(freshLive);
      const status = formatGpsLabel(freshLive.accuracy);
      setGpsState(status.state);
      setGpsStatus(status.label);

      const current = sessionRef.current || (await startWalk(pet.id));
      if (!mounted.current) return;
      sessionRef.current = current;
      setSession(current);
      appendInitialOrResumePoint(toRoutePoint(freshLive));
      trackingRef.current = true;
      setTracking(true);
      setNow(Date.now());
      await persist().catch(() => undefined);
    } catch (cause) {
      if (mounted.current) {
        const message = errorMessage(cause);
        const geoCode =
          cause && typeof cause === "object" && "code" in cause
            ? Number((cause as { code?: number }).code)
            : 0;
        const blocked =
          geoCode === 1 || /დაბლოკილია|უარყოფილია/i.test(message);
        setError(message);
        setGpsState(blocked ? "blocked" : "error");
        setGpsStatus(
          blocked
            ? isEmbeddedFrame
              ? "პრევიუ ფანჯარაში მდებარეობა დაბლოკილია"
              : "მდებარეობაზე წვდომა დაბლოკილია ბრაუზერში"
            : "GPS მიუწვდომელია — სცადე განახლება ან მონიშნე რუკაზე",
        );
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function beginManual() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const current = sessionRef.current || (await startWalk(pet.id));
      if (!mounted.current) return;
      sessionRef.current = current;
      setSession(current);
      manualModeRef.current = true;
      trackingRef.current = true;
      setManualMode(true);
      setTracking(true);
      setNow(Date.now());
      setGpsStatus(
        "რუკაზე მონიშვნის რეჟიმი — დააჭირე რუკას წერტილების დასამატებლად",
      );
    } catch (cause) {
      if (mounted.current) setError(errorMessage(cause));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function addManualPoint(lat: number, lng: number) {
    if (!sessionRef.current || !manualModeRef.current) return;
    const last = routeRef.current.at(-1);
    const point: RoutePoint = {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      accuracy: 5,
      timestamp: last ? Math.max(Date.now(), last.timestamp + 3000) : Date.now(),
    };
    if (!last) {
      routeRef.current = [point];
    } else {
      const meters = distanceMeters(last, point);
      if (meters < 3) return;
      routeRef.current = [...routeRef.current, point];
    }
    setRoute(routeRef.current);
    dirty.current = true;
    setGpsStatus(`რუკაზე მონიშნულია ${routeRef.current.length} წერტილი`);
  }

  async function finish() {
    if (lock.current || !sessionRef.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    pause();
    try {
      await queue.current.catch(() => undefined);
      await updateWalk(sessionRef.current.id, [...routeRef.current], true);
      dirty.current = false;
      await onChanged();
      sessionRef.current = null;
      routeRef.current = [];
      resumeBreakPendingRef.current = false;
      setSession(null);
      setRoute([]);
      setLastSaved(Date.now());
      if (livePositionRef.current) {
        const status = formatGpsLabel(livePositionRef.current.accuracy);
        setGpsState(status.state);
        setGpsStatus(status.label);
      } else {
        setGpsStatus("სეირნობა შენახულია");
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function pauseAndSave() {
    pause();
    await persist().catch(() => undefined);
  }

  const elapsed = session
    ? Math.max(0, Math.floor((now - Date.parse(session.started_at)) / 1000))
    : 0;

  return {
    session,
    route,
    livePosition,
    gpsState,
    gpsStatus,
    speedKmh,
    now,
    tracking,
    manualMode,
    busy,
    error,
    lastSaved,
    elapsed,
    distance: routeDistance(route),
    begin,
    beginManual,
    addManualPoint,
    finish,
    pauseAndSave,
    refreshGps,
    isEmbeddedFrame,
    active: !!session,
  };
}
export type WalkTracker = ReturnType<typeof useWalkTracker>;
