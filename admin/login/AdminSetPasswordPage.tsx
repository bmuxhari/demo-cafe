/* Set your password: shown when someone opens the admin from the owner's invite email or a "set a new password"
   email. Supabase has already logged them in from the link; the new password is saved, then the admin opens. */
import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { BrandLogo } from "../layout/AdminSidebar";
import styles from "./AdminLoginPage.module.css";

export const MIN_PASSWORD_LENGTH = 8;

export function AdminSetPasswordPage({ email, onSetPassword, onCancel }: {
  email: string;
  onSetPassword: (password: string) => Promise<string | null>; // the problem, or null when saved
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [isVisible, setIsVisible] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) return;
    if (password.length < MIN_PASSWORD_LENGTH) return setErrorMessage(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return setErrorMessage("Use letters and numbers together.");
    if (password !== again) return setErrorMessage("The two passwords don't match.");
    setErrorMessage("");
    setIsSaving(true);
    const problem = await onSetPassword(password);
    setIsSaving(false);
    if (problem) setErrorMessage(problem);
  }

  return (
    <div className={styles["login-screen"]}>
      <main className={styles["login-card"]}>
        <section className={styles["login-form-side"]}>
          <div className={styles["login-brand"]}>
            <span className={styles["login-brand-badge"]}><BrandLogo /></span>
            <span className={styles["login-brand-text"]}><b>Demo Cafe</b><small>Admin</small></span>
          </div>

          <div>
            <h1 className={styles["login-title"]}>Set your password</h1>
            <p className={styles["login-intro"]}>{email ? <>For <b>{email}</b>. </> : null}You'll log in with this from now on.</p>
          </div>

          <form className={styles["login-form"]} onSubmit={handleSubmit} noValidate>
            <label className={styles["login-field-label"]} htmlFor="admin-new-password">New password</label>
            <div className={styles["login-password-wrap"]}>
              <input
                id="admin-new-password" className={styles["login-input"]} type={isVisible ? "text" : "password"}
                autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)}
                aria-describedby="admin-new-password-rules admin-set-password-error"
              />
              <button
                type="button" className={styles["login-password-toggle"]} onClick={() => setIsVisible((visible) => !visible)}
                aria-label={isVisible ? "Hide password" : "Show password"} aria-pressed={isVisible}
              >
                {isVisible ? <EyeOff aria-hidden="true" strokeWidth={1.8} /> : <Eye aria-hidden="true" strokeWidth={1.8} />}
              </button>
            </div>
            <p id="admin-new-password-rules" className={styles["login-password-rules"]}>At least {MIN_PASSWORD_LENGTH} characters, with letters and numbers.</p>

            <label className={styles["login-field-label"]} htmlFor="admin-new-password-again">Type it again</label>
            <input
              id="admin-new-password-again" className={styles["login-input"]} type={isVisible ? "text" : "password"}
              autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} aria-describedby="admin-set-password-error"
            />

            <p id="admin-set-password-error" className={styles["login-error"]} role="alert">{errorMessage}</p>

            <button type="submit" className={styles["login-submit-button"]} disabled={isSaving} aria-busy={isSaving}>
              {isSaving ? "Saving…" : "Save password and open the admin"}
            </button>
          </form>

          <p className={styles["login-help-text"]}>
            <button type="button" className={styles["login-link-button"]} onClick={onCancel}>Not you? Log out</button>
          </p>
        </section>

        <div className={styles["login-photo-side"]} aria-hidden="true">
          <img src="images/h-pour.jpg" alt="" />
        </div>
      </main>
    </div>
  );
}
