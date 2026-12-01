import {
  Children,
  isValidElement,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface Option {
  value: string;
  label: string;
}
interface Props {
  id?: string;
  value: string | number;
  onValueChange: (value: string) => void;
  options: Option[];
  allowCustom?: boolean;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  title?: string;
}

export function Autocomplete({
  value,
  onValueChange,
  options,
  allowCustom = false,
  className,
  ...inputProps
}: Props) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const selected = options.find((o) => o.value === String(value));
  const displayed =
    query ?? (String(value) === "" ? "" : (selected?.label ?? String(value)));
  const filtered = options.filter((o) =>
    o.label.toLocaleLowerCase().includes((query ?? "").toLocaleLowerCase()),
  );
  const showOptions =
    open && !inputProps.disabled && (!allowCustom || filtered.length > 0);
  // Без своего className — базовый .input; topbar/особые оболочки передают свой класс.
  const inputClassName = className ?? "input";
  const choose = (option: Option) => {
    onValueChange(option.value);
    setQuery(null);
    setOpen(false);
    setActive(-1);
  };
  return (
    <div className="autocomplete searchable-select">
      <input
        {...inputProps}
        className={inputClassName}
        placeholder={
          inputProps.placeholder ?? options.find((o) => o.value === "")?.label
        }
        ref={input}
        type="text"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showOptions}
        aria-controls={listId}
        aria-activedescendant={
          open && active >= 0 ? `${listId}-${active}` : undefined
        }
        value={displayed}
        onFocus={() => {
          setOpen(true);
          setActive(-1);
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(-1);
          if (allowCustom) onValueChange(e.target.value);
        }}
        onBlur={() => {
          setOpen(false);
          setQuery(null);
          setActive(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            const next = filtered.length
              ? active < 0
                ? e.key === "ArrowDown"
                  ? 0
                  : filtered.length - 1
                : (active +
                    (e.key === "ArrowDown" ? 1 : -1) +
                    filtered.length) %
                  filtered.length
              : -1;
            setActive(next);
            document
              .getElementById(`${listId}-${next}`)
              ?.scrollIntoView?.({ block: "nearest" });
          } else if (e.key === "Enter" && (open || allowCustom)) {
            e.preventDefault();
            if (open && active >= 0 && filtered[active])
              choose(filtered[active]);
            else if (allowCustom) {
              setOpen(false);
              setQuery(null);
            }
          } else if (e.key === "Escape") {
            e.preventDefault();
            setOpen(false);
            setQuery(null);
            setActive(-1);
          }
        }}
      />
      {showOptions && (
        <ul
          id={listId}
          role="listbox"
          aria-label={inputProps["aria-label"] ?? "Варианты"}
          className="autocomplete-list"
        >
          {filtered.length === 0 && (
            <li className="autocomplete-empty">Ничего не найдено</li>
          )}
          {filtered.map((option, index) => (
            <li
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={String(value) === option.value}
              className={`autocomplete-option ${index === active ? "selected" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(option)}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function optionText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? optionText(child.props.children)
        : String(child),
    )
    .join("");
}

export function SearchableSelect({
  children,
  ...props
}: Omit<Props, "options"> & { children: ReactNode }) {
  const options: Option[] = [];
  Children.forEach(children, (child) => {
    if (
      isValidElement<{ value?: string | number; children?: ReactNode }>(
        child,
      ) &&
      child.type === "option"
    ) {
      options.push({
        value: String(child.props.value ?? ""),
        label: optionText(child.props.children),
      });
    }
  });
  return <Autocomplete {...props} options={options} />;
}
