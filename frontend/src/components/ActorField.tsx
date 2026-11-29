import { useEffect, useMemo, useState } from "react";
import { api, setStoredActor } from "../api/client";

const NEW_VALUE = "__new__";

interface ActorFieldProps {
  value: string;
  onChange: (next: string) => void;
  /** Перезагрузка списка при смене профиля Keitaro. */
  profileKey?: string;
}

/**
 * Выбор оператора для аудита: список уже встречавшихся имён + «Новое имя…».
 * Показывается только на вкладках с записью в журнал (создание / редактор / операции).
 */
export function ActorField({
  value,
  onChange,
  profileKey = "",
}: ActorFieldProps) {
  const [known, setKnown] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    let cancelled = false;
    void api
      .listLogActors()
      .then((actors) => {
        if (!cancelled) setKnown(actors);
      })
      .catch(() => {
        if (!cancelled) setKnown([]);
      });
    return () => {
      cancelled = true;
    };
  }, [profileKey]);

  const options = useMemo(() => {
    const set = new Set(known);
    const trimmed = value.trim();
    if (trimmed && trimmed.toLowerCase() !== "anonymous") {
      set.add(trimmed);
    }
    return [...set];
  }, [known, value]);

  const commit = (next: string) => {
    const cleaned = next.trim();
    onChange(cleaned);
    setStoredActor(cleaned);
    if (cleaned) {
      setKnown((prev) =>
        prev.includes(cleaned) ? prev : [cleaned, ...prev],
      );
    }
  };

  if (adding) {
    return (
      <div
        className="topbar-field"
        title="Новое имя попадёт в журнал операций при следующих действиях"
      >
        <span className="topbar-field-label" id="topbar-actor-label">
          Оператор
        </span>
        <input
          type="text"
          className="topbar-field-input"
          aria-labelledby="topbar-actor-label"
          placeholder="новое имя"
          autoComplete="nickname"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(draft);
              setAdding(false);
              setDraft("");
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setAdding(false);
              setDraft("");
            }
          }}
          onBlur={() => {
            if (draft.trim()) {
              commit(draft);
            }
            setAdding(false);
            setDraft("");
          }}
        />
      </div>
    );
  }

  const selectValue = value.trim();

  return (
    <div
      className="topbar-field"
      title="Кто выполняет действия — имя попадёт в журнал операций"
    >
      <span className="topbar-field-label" id="topbar-actor-label">
        Оператор
      </span>
      <select
        className="topbar-field-select"
        aria-labelledby="topbar-actor-label"
        value={selectValue}
        onChange={(e) => {
          const next = e.target.value;
          if (next === NEW_VALUE) {
            setDraft("");
            setAdding(true);
            return;
          }
          commit(next);
        }}
      >
        <option value="">Не выбран</option>
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
        <option value={NEW_VALUE}>Новое имя…</option>
      </select>
    </div>
  );
}
