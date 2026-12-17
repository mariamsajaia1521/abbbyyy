import { useCallback, useEffect, useRef, useState } from "react";
import { verifyBiometric, verifyUserPin, type AppLockConfig } from "./appLock";
import { FaceId, Lock, LogOut } from "./components/icons";
import { Brand, Button, ErrorNotice, Photo } from "./components/UI";
import type { Pet } from "./types";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function LockScreen({
  uid,
  config,
  pet,
  onUnlock,
  onLogout,
}: {
  uid: string;
  config: AppLockConfig;
  pet?: Pet;
  onUnlock: () => void;
  onLogout: () => Promise<void>;
}) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);
  const biometricAttemptedRef = useRef(false);

  const attemptBiometric = useCallback(async () => {
    if (!config.biometricEnabled || busy) return;
    setBusy(true);
    setError("");
    try {
      const ok = await verifyBiometric(uid);
      if (ok) {
        onUnlock();
        return;
      }
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : "";
      setError(raw.replace(/^USER:/, "") || "Face ID ვერ დადასტურდა. შეიყვანე კოდი.");
    } finally {
      setBusy(false);
    }
  }, [config.biometricEnabled, busy, uid, onUnlock]);

  useEffect(() => {
    if (config.biometricEnabled && !biometricAttemptedRef.current) {
      biometricAttemptedRef.current = true;
      void attemptBiometric();
    }
  }, [config.biometricEnabled, attemptBiometric]);

  const checkPin = useCallback(
    async (candidate: string) => {
      if (busy) return;
      setBusy(true);
      setError("");
      try {
        const ok = await verifyUserPin(uid, candidate);
        if (ok) {
          setPin("");
          onUnlock();
          return;
        }
        setPin("");
        setError("კოდი არასწორია. სცადე თავიდან.");
        setShake(true);
        setTimeout(() => setShake(false), 450);
      } catch (cause) {
        setPin("");
        const raw = cause instanceof Error ? cause.message : "";
        setError(raw.replace(/^USER:/, "") || "კოდის შემოწმება ვერ მოხერხდა.");
      } finally {
        setBusy(false);
      }
    },
    [busy, uid, onUnlock],
  );

  const pushDigit = useCallback(
    (digit: string) => {
      if (busy) return;
      setError("");
      setPin((prev) => {
        if (prev.length >= config.pinLength) return prev;
        const next = prev + digit;
        if (next.length === config.pinLength) {
          void checkPin(next);
        }
        return next;
      });
    },
    [busy, config.pinLength, checkPin],
  );

  const popDigit = useCallback(() => {
    if (busy) return;
    setError("");
    setPin((prev) => prev.slice(0, -1));
  }, [busy]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (/^\d$/.test(event.key)) {
        event.preventDefault();
        pushDigit(event.key);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        popDigit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pushDigit, popDigit]);

  return (
    <div
      className="lock-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="აპლიკაციის განბლოკვა"
    >
      <div className="lock-card">
        <div className="lock-brand">
          <Brand light />
        </div>
        <div className="lock-avatar-wrap">
          {pet ? (
            <Photo path={pet.photo_path} alt={pet.name} className="lock-pet-photo" />
          ) : (
            <span className="lock-badge-icon">
              <Lock size={26} />
            </span>
          )}
          <span className="lock-mini-badge" aria-hidden="true">
            <Lock size={14} />
          </span>
        </div>
        <h1>აპლიკაცია დაცულია</h1>
        <p className="lock-subtitle">
          შეიყვანე შენი {config.pinLength}-ნიშნა კოდი
          {config.biometricEnabled ? " ან განბლოკე Face ID-ით" : ""}
        </p>

        <div
          className={`pin-dots ${shake ? "pin-shake" : ""}`}
          aria-label={`შეყვანილია ${pin.length} ციფრი ${config.pinLength}-დან`}
        >
          {Array.from({ length: config.pinLength }).map((_, idx) => (
            <span key={idx} className={idx < pin.length ? "filled" : ""} />
          ))}
        </div>

        {error && <ErrorNotice message={error} />}

        <div className="keypad-grid" role="group" aria-label="ციფრული კლავიატურა">
          {DIGITS.map((digit) => (
            <button
              key={digit}
              type="button"
              className="keypad-btn"
              disabled={busy}
              onClick={() => pushDigit(digit)}
            >
              {digit}
            </button>
          ))}
          {config.biometricEnabled ? (
            <button
              type="button"
              className="keypad-btn keypad-action"
              disabled={busy}
              onClick={() => void attemptBiometric()}
              aria-label="Face ID-ით განბლოკვა"
              title="Face ID-ით განბლოკვა"
            >
              <FaceId size={22} />
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
          <button
            type="button"
            className="keypad-btn"
            disabled={busy}
            onClick={() => pushDigit("0")}
          >
            0
          </button>
          <button
            type="button"
            className="keypad-btn keypad-action"
            disabled={busy || !pin.length}
            onClick={popDigit}
            aria-label="ბოლო ციფრის წაშლა"
          >
            ⌫
          </button>
        </div>

        {config.biometricEnabled && (
          <Button
            type="button"
            variant="secondary"
            busy={busy}
            className="full-width"
            onClick={() => void attemptBiometric()}
          >
            <FaceId size={18} />
            Face ID-ით განბლოკვა
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={() => void onLogout()}
        >
          <LogOut size={15} />
          ანგარიშიდან გასვლა
        </Button>
      </div>
    </div>
  );
}
