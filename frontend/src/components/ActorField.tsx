import { useEffect, useState } from "react";
import { api, setStoredActor } from "../api/client";
import { Autocomplete } from "./Autocomplete";

interface ActorFieldProps {
  value: string;
  onChange: (next: string) => void;
  profileKey?: string;
}

export function ActorField({
  value,
  onChange,
  profileKey = "",
}: ActorFieldProps) {
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    setKnown([]);
    void api
      .listLogActors()
      .then((actors) => {
        if (!cancelled) setKnown(actors);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [profileKey]);
  return (
    <div
      className="topbar-field topbar-actor"
      title="Кто выполняет действия — имя попадёт в журнал операций"
    >
      <span className="topbar-field-label" id="topbar-actor-label">
        Оператор
      </span>
      <Autocomplete
        value={value}
        options={known.map((name) => ({ value: name, label: name }))}
        allowCustom
        className="topbar-field-input"
        aria-labelledby="topbar-actor-label"
        placeholder="Имя оператора"
        onValueChange={(next) => {
          onChange(next);
          setStoredActor(next);
        }}
      />
    </div>
  );
}
