/* A short message at the bottom of the screen after an action, e.g. "Spanish Latte saved". It hides itself after 3 seconds.
   showToast(text, "error") shows a problem instead (red icon), and stays 6 seconds so there is time to read it. */
import { useCallback, useEffect, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import styles from "./AdminToast.module.css";

type ToastTone = "done" | "error";

export function useAdminToast() {
  const [message, setMessage] = useState<{ text: string; tone: ToastTone; id: number } | null>(null);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), message.tone === "error" ? 6000 : 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const showToast = useCallback((text: string, tone: ToastTone = "done") => setMessage({ text, tone, id: Date.now() }), []);

  const toast = (
    <div className={styles["toast-area"]} role="status" aria-live="polite">
      {message && (
        <p key={message.id} className={`${styles["toast-message"]} ${message.tone === "error" ? styles["toast-message-error"] : ""}`}>
          {message.tone === "error" ? <CircleAlert aria-hidden="true" strokeWidth={1.8} /> : <CircleCheck aria-hidden="true" strokeWidth={1.8} />}
          {message.text}
        </p>
      )}
    </div>
  );
  return { toast, showToast };
}
