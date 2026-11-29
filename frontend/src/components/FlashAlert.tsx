import { useEffect, useRef, type CSSProperties } from "react";

export type FlashAlertVariant = "success" | "danger" | "warning";

interface FlashAlertProps {
  message: string;
  variant: FlashAlertVariant;
  onDismiss: () => void;
  /** Автоскрытие; `0` или `undefined` — только вручную. */
  autoHideMs?: number;
  style?: CSSProperties;
  role?: "alert" | "status";
}

const DEFAULT_AUTO_HIDE_MS: Record<FlashAlertVariant, number | undefined> = {
  success: 5000,
  warning: 8000,
  danger: undefined,
};

/** Временное уведомление с крестиком и опциональным автоскрытием. */
export function FlashAlert({
  message,
  variant,
  onDismiss,
  autoHideMs = DEFAULT_AUTO_HIDE_MS[variant],
  style,
  role = variant === "danger" ? "alert" : "status",
}: FlashAlertProps) {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!autoHideMs || autoHideMs <= 0) return;
    const timer = window.setTimeout(() => dismissRef.current(), autoHideMs);
    return () => window.clearTimeout(timer);
  }, [message, autoHideMs]);

  return (
    <div className={`alert alert-${variant}`} style={style} role={role}>
      <span className="alert-message">{message}</span>
      <button
        type="button"
        className="alert-dismiss"
        aria-label="Закрыть"
        onClick={() => dismissRef.current()}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M3.5 3.5l7 7M10.5 3.5l-7 7"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
