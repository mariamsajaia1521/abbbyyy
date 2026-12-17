import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from "firebase/auth";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Heart,
  ShieldCheck,
} from "./components/icons";
import { Brand, Button, ErrorNotice, Paw } from "./components/UI";
import { auth, errorMessage, isConfigured } from "./firebase";

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function AuthLayout({ children }: { children: ReactNode }) {
  const [photoFailed, setPhotoFailed] = useState(false);

  return (
    <main className="auth-layout">
      <aside className="auth-editorial">
        {!photoFailed && (
          <img
            className="editorial-photo"
            src={`${import.meta.env.BASE_URL}welcome-dog.jpg`}
            alt="ძაღლი მწვანე ბაღში"
            referrerPolicy="no-referrer"
            fetchPriority="high"
            onError={() => setPhotoFailed(true)}
          />
        )}
        <div className="editorial-shade" />
        <div className="editorial-top">
          <Brand light />
          <span className="editorial-label">
            პატარა მეგობარი · დიდი სიყვარული
          </span>
        </div>
        <div className="editorial-copy">
          <span className="editorial-kicker">სიყვარულით შექმნილი სივრცე</span>
          <h1>
            მეტი ბედნიერი
            <br />
            დღე, <span>ერთად.</span>
          </h1>
          <p>
            მათი მთელი სამყარო შენ ხარ.
            <br />
            მათზე ზრუნვაში კი ჩვენ დაგეხმარებით.
          </p>
          <div className="editorial-pillars">
            <span>
              <Heart size={15} /> ჯანმრთელობა
            </span>
            <span className="pillar-sep" aria-hidden="true">
              ·
            </span>
            <span>
              <Paw size={16} /> თავგადასავლები
            </span>
            <span className="pillar-sep" aria-hidden="true">
              ·
            </span>
            <span>
              <ShieldCheck size={16} /> სიმშვიდე
            </span>
          </div>
        </div>
        <span className="editorial-footnote">
          შენი მეგობრის კეთილდღეობა იწყება აქ.
        </span>
      </aside>
      <section className="auth-right">
        <div className="auth-mobile-brand">
          <Brand />
        </div>
        <div className="auth-content">{children}</div>
        <footer className="auth-footer">
          <span>© {new Date().getFullYear()} PetLog</span>
          <span>
            <ShieldCheck size={15} /> შენი პირადი სივრცე
          </span>
        </footer>
      </section>
    </main>
  );
}

export function Auth({ initialError = "" }: { initialError?: string }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [notice, setNotice] = useState("");
  const lock = useRef(false);

  async function signInWithGoogle() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await signInWithPopup(auth, provider);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !isConfigured) return;
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError("მიუთითე ელფოსტის მისამართი.");
      return;
    }
    if (password.length < 6) {
      setError("პაროლი უნდა შეიცავდეს მინიმუმ 6 სიმბოლოს.");
      return;
    }
    if (mode === "register") {
      if (!name.trim()) {
        setError("მიუთითე შენი სახელი და გვარი.");
        return;
      }
      if (password !== confirmPassword) {
        setError("შეყვანილი პაროლები არ ემთხვევა ერთმანეთს.");
        return;
      }
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "register") {
        const cred = await createUserWithEmailAndPassword(
          auth,
          cleanEmail,
          password,
        );
        await updateProfile(cred.user, {
          displayName: name.trim(),
        }).catch(() => undefined);
        await sendEmailVerification(cred.user).catch(() => undefined);
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleResetPassword() {
    if (lock.current || !isConfigured) return;
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError("პაროლის აღსადგენად ჯერ შეიყვანე ელფოსტა.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setNotice(`პაროლის აღდგენის ბმული გამოგზავნილია მისამართზე ${cleanEmail}.`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="auth-intro">
        <span className="eyebrow">ზრუნვა სიყვარულით</span>
        <h2>
          ყველაფერი იწყება
          <br /> ერთი მეგობრობით.
        </h2>
        <p>
          შედი ან დარეგისტრირდი ელფოსტით (ვერიფიკაციით) ან Google ანგარიშით.
        </p>
      </div>
      <div className="card auth-entry-card" aria-busy={busy}>
        <div className="auth-mode-tabs" role="tablist" aria-label="ავტორიზაცია">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={mode === "login" ? "active" : ""}
            disabled={busy}
            onClick={() => {
              setMode("login");
              setError("");
              setNotice("");
            }}
          >
            შესვლა
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={mode === "register" ? "active" : ""}
            disabled={busy}
            onClick={() => {
              setMode("register");
              setError("");
              setNotice("");
            }}
          >
            რეგისტრაცია
          </button>
        </div>

        <form
          className="form-stack"
          onSubmit={(event) => void handleEmailSubmit(event)}
        >
          <fieldset disabled={busy || !isConfigured}>
            {mode === "register" && (
              <label className="field">
                სახელი და გვარი
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  maxLength={100}
                  autoComplete="name"
                  placeholder="მაგ: მარიამ საჯაია"
                />
              </label>
            )}
            <label className="field">
              ელფოსტა
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="email"
                placeholder="name@example.com"
              />
            </label>
            <label className="field">
              <span className="field-top">
                <span>პაროლი</span>
                {mode === "login" && (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => void handleResetPassword()}
                  >
                    დაგავიწყდა პაროლი?
                  </button>
                )}
              </span>
              <div className="input-password">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  minLength={6}
                  autoComplete={
                    mode === "register" ? "new-password" : "current-password"
                  }
                  placeholder="მინიმუმ 6 სიმბოლო"
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={
                    showPassword ? "პაროლის დამალვა" : "პაროლის ჩვენება"
                  }
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>
            {mode === "register" && (
              <label className="field">
                გაიმეორე პაროლი
                <input
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="გაიმეორე პაროლი"
                />
              </label>
            )}
          </fieldset>

          {error && <ErrorNotice message={error} />}
          {notice && (
            <p className="success-notice" role="status">
              {notice}
            </p>
          )}

          <Button
            className="auth-submit"
            type="submit"
            busy={busy}
            disabled={!isConfigured}
          >
            <span>
              {mode === "register"
                ? "რეგისტრაცია და ელფოსტის დადასტურება"
                : "ანგარიშში შესვლა"}
            </span>
            <ArrowRight size={18} />
          </Button>
        </form>

        <div className="auth-divider">
          <span>ან</span>
        </div>

        <Button
          className="auth-submit btn-google"
          busy={busy}
          disabled={!isConfigured}
          type="button"
          onClick={() => void signInWithGoogle()}
        >
          <span className="google-btn-lead">
            <GoogleMark />
            <span>Google-ით შესვლა / რეგისტრაცია</span>
          </span>
          <ArrowRight size={18} />
        </Button>

        {!isConfigured && (
          <p className="connection-note" role="status">
            სერვისთან კავშირი მზადდება. შესვლა მალე იქნება ხელმისაწვდომი.
          </p>
        )}
        <div className="auth-reassurance">
          <span>
            <ShieldCheck size={18} />
          </span>
          <p>
            ელფოსტით რეგისტრაციისას გამოიგზავნება დადასტურების ბმული.
            <br />
            <small>
              მონაცემები დაცულია შენს პირად ანგარიშში და მხოლოდ შენთვისაა
              ხელმისაწვდომი.
            </small>
          </p>
        </div>
      </div>
    </AuthLayout>
  );
}
