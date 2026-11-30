import { useEffect, useState } from "react";
import { api, getStoredActor, setStoredActor } from "../api/client";
import { readActorHistory, rememberActor } from "../utils/actorHistory";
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
  const [saved, setSaved] = useState(() => readActorHistory());
  const commit = (next: string) => {
    const cleaned = next.trim();
    onChange(cleaned);
    setStoredActor(cleaned);
    setSaved(rememberActor(cleaned));
  };
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    setKnown([]);
    const previous = rememberActor(getStoredActor());
    setSaved(previous);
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
        options={[...new Set([...saved, ...known])].map((name) => ({
          value: name,
          label: name,
        }))}
        allowCustom
        className="topbar-field-input"
        aria-labelledby="topbar-actor-label"
        placeholder="Имя оператора"
        onCommit={commit}
        onValueChange={(next) => {
          onChange(next);
          setStoredActor(next);
        }}
      />
    </div>
  );
}
