import { useCallback, useState, type ReactNode } from "react";
import { ConfirmModal } from "../components/ConfirmModal";

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "primary" | "danger";
}

export interface PromptOptions {
  title: string;
  message: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

type PendingConfirm = ConfirmOptions & {
  kind: "confirm";
  resolve: (value: boolean) => void;
};

type PendingPrompt = PromptOptions & {
  kind: "prompt";
  resolve: (value: string | null) => void;
};

type Pending = PendingConfirm | PendingPrompt;

/** Promise-обёртка над ConfirmModal вместо window.confirm / window.prompt. */
export function useConfirmDialog(): {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setPending({ kind: "confirm", ...options, resolve });
    });
  }, []);

  const prompt = useCallback((options: PromptOptions) => {
    return new Promise<string | null>((resolve) => {
      setPending({ kind: "prompt", ...options, resolve });
    });
  }, []);

  const close = useCallback(() => setPending(null), []);

  const dialog =
    pending === null ? null : pending.kind === "confirm" ? (
      <ConfirmModal
        open
        title={pending.title}
        message={pending.message}
        confirmLabel={pending.confirmLabel}
        cancelLabel={pending.cancelLabel}
        variant={pending.variant}
        onConfirm={() => {
          pending.resolve(true);
          close();
        }}
        onCancel={() => {
          pending.resolve(false);
          close();
        }}
      />
    ) : (
      <ConfirmModal
        open
        title={pending.title}
        message={pending.message}
        confirmLabel={pending.confirmLabel ?? "Сохранить"}
        cancelLabel={pending.cancelLabel}
        promptDefault={pending.defaultValue ?? ""}
        onConfirm={(value) => {
          const trimmed = (value ?? "").trim();
          pending.resolve(trimmed ? trimmed : null);
          close();
        }}
        onCancel={() => {
          pending.resolve(null);
          close();
        }}
      />
    );

  return { confirm, prompt, dialog };
}
