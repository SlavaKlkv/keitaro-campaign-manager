import { useEffect, useRef, useState } from "react";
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
  const requestId = useRef(0);
  const loadActors = () => {
    const request = ++requestId.current;
    void api
      .listLogActors()
      .then((actors) => {
        if (request === requestId.current) setKnown(actors);
      })
      .catch(() => {});
  };
  useEffect(() => {
    setKnown([]);
    loadActors();
    return () => {
      requestId.current += 1;
    };
  }, [profileKey]);

  return (
    <div
      className="topbar-field topbar-actor"
      title="Кто выполняет действия — имя попадёт в журнал операций"
      onFocusCapture={loadActors}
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
