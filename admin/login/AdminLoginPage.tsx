/* Staff login: email and password checked by Supabase Auth, then the staff list (see supabase/useAdminSession.ts).
   Staff accounts are made in Supabase, not here, so there is no sign-up. */
import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { BrandLogo } from "../layout/AdminSidebar";
import { adminSupabase, ADMIN_SUPABASE_NOT_SET_UP_MESSAGE } from "../supabase/adminSupabaseClient";
import styles from "./AdminLoginPage.module.css";

type AdminLoginPageProps = {
  onLogIn: (email: string, password: string) => Promise<string | null>; // the problem, or null when logged in
  onForgotPassword?: (email: string) => Promise<string | null>;         // emails a link to set a new password
  notice?: string; // why the last login was turned away, e.g. not on the staff list
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* Shown for a moment after a reload while a saved login is checked */
export function AdminLoginChecking() {
  return (
    <div className={styles["login-screen"]}>
      <p className={styles["login-checking-text"]} role="status">Checking your login…</p>
    </div>
  );
}

export function AdminLoginPage({ onLogIn, onForgotPassword, notice = "" }: AdminLoginPageProps) {
  const [sentTo, setSentTo] = useState("");
  const [isSending, setIsSending] = useState(false);

  async function sendPasswordEmail() {
    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) return showError("email", "Type your email above, then tap Forgot password again.");
    showError("", "");
    setIsSending(true);
    const problem = await onForgotPassword!(trimmedEmail);
    setIsSending(false);
    if (problem) showError("", problem);
    else setSentTo(trimmedEmail);
  }
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [fieldWithError, setFieldWithError] = useState<"email" | "password" | "">("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isLoggingIn) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return showError("email", "Enter your email.");
    if (!EMAIL_PATTERN.test(trimmedEmail)) return showError("email", "That email doesn't look right. Please check it.");
    if (!password) return showError("password", "Enter your password.");
    showError("", "");
    setIsLoggingIn(true);
    const problem = await onLogIn(trimmedEmail, password);
    setIsLoggingIn(false); // when the login works this page closes, so this only matters on a problem
    if (problem) showError("", problem);
  }

  function showError(field: "email" | "password" | "", message: string) {
    setFieldWithError(field);
    setErrorMessage(message);
    if (field) document.getElementById(`admin-login-${field}`)?.focus();
  }

  const inputClass = (field: "email" | "password") =>
    `${styles["login-input"]} ${fieldWithError === field ? styles["login-input-invalid"] : ""}`;

  return (
    <div className={styles["login-screen"]}>
      <main className={styles["login-card"]}>
        <section className={styles["login-form-side"]}>
          <div className={styles["login-brand"]}>
            <span className={styles["login-brand-badge"]}><BrandLogo /></span>
            <span className={styles["login-brand-text"]}>
              <b>Demo Cafe</b>
              <small>Admin</small>
            </span>
          </div>

          <div>
            <h1 className={styles["login-title"]}>Staff login</h1>
            <p className={styles["login-intro"]}>Log in to look after orders, tables and the menu.</p>
          </div>

          {!adminSupabase && <p className={styles["login-setup-note"]}>{ADMIN_SUPABASE_NOT_SET_UP_MESSAGE}</p>}

          <form className={styles["login-form"]} onSubmit={handleSubmit} noValidate>
            <label className={styles["login-field-label"]} htmlFor="admin-login-email">Email</label>
            <input
              id="admin-login-email"
              className={inputClass("email")}
              type="email"
              inputMode="email"
              autoComplete="username"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={fieldWithError === "email"}
              aria-describedby="admin-login-error"
            />

            <label className={styles["login-field-label"]} htmlFor="admin-login-password">Password</label>
            <div className={styles["login-password-wrap"]}>
              <input
                id="admin-login-password"
                className={inputClass("password")}
                type={isPasswordVisible ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={fieldWithError === "password"}
                aria-describedby="admin-login-error"
              />
              <button
                type="button"
                className={styles["login-password-toggle"]}
                onClick={() => setIsPasswordVisible((visible) => !visible)}
                aria-label={isPasswordVisible ? "Hide password" : "Show password"}
                aria-pressed={isPasswordVisible}
              >
                {isPasswordVisible ? <EyeOff aria-hidden="true" strokeWidth={1.8} /> : <Eye aria-hidden="true" strokeWidth={1.8} />}
              </button>
            </div>

            <p id="admin-login-error" className={styles["login-error"]} role="alert">{errorMessage || notice}</p>

            <button type="submit" className={styles["login-submit-button"]} disabled={isLoggingIn} aria-busy={isLoggingIn}>
              {isLoggingIn ? "Logging in…" : "Log in"}
            </button>
          </form>

          {sentTo ? (
            <p className={styles["login-help-text"]} role="status">If {sentTo} is a staff login, an email to set a new password is on its way. Open the link in it on this device.</p>
          ) : onForgotPassword ? (
            <p className={styles["login-help-text"]}>
              <button type="button" className={styles["login-link-button"]} onClick={() => void sendPasswordEmail()} disabled={isSending}>
                {isSending ? "Sending…" : "Forgot your password?"}
              </button>
            </p>
          ) : (
            <p className={styles["login-help-text"]}>Forgot your password? Ask the cafe owner to reset it.</p>
          )}
        </section>

        <div className={styles["login-photo-side"]} aria-hidden="true">
          <img src="images/h-pour.jpg" alt="" />
        </div>
      </main>
    </div>
  );
}
