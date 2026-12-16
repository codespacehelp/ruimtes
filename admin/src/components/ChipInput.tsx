import { useId, useState } from "react";
import { X } from "lucide-react";
import { getColorSwatch } from "../lib/colors";

interface ChipInputProps {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  showColorSwatch?: boolean;
}

export function ChipInput({
  label,
  values,
  onChange,
  suggestions = [],
  placeholder = "Typ en druk Enter of komma…",
  showColorSwatch = false,
}: ChipInputProps) {
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const inputId = useId();

  const addValue = (raw: string) => {
    const parts = raw
      .split(/[,;]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;

    const next = [...values];
    for (const p of parts) {
      if (!next.includes(p)) next.push(p);
    }
    onChange(next);
    setDraft("");
  };

  const removeValue = (val: string) => {
    onChange(values.filter((v) => v !== val));
  };

  const filteredSuggestions = suggestions
    .filter((s) => !values.includes(s))
    .filter((s) => !draft.trim() || s.includes(draft.trim().toLowerCase()))
    .slice(0, 12);

  return (
    <div className="field">
      <label htmlFor={inputId} className="field-label">
        {label}
      </label>
      <div className="chip-input-box">
        {values.map((val) => (
          <span key={val} className="chip">
            {showColorSwatch && (
              <span
                className="color-dot"
                style={{ backgroundColor: getColorSwatch(val) }}
                aria-hidden="true"
              />
            )}
            <span>{val}</span>
            <button
              type="button"
              className="chip-remove"
              onClick={() => removeValue(val)}
              aria-label={`Verwijder ${val}`}
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={inputId}
          type="text"
          className="chip-text-input"
          value={draft}
          placeholder={values.length === 0 ? placeholder : "Voeg toe…"}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            if (draft.trim()) addValue(draft);
            setTimeout(() => setFocused(false), 120);
          }}
          onChange={(e) => {
            const val = e.target.value;
            if (val.includes(",") || val.includes(";")) {
              addValue(val);
            } else {
              setDraft(val);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (draft.trim()) addValue(draft);
            } else if (e.key === "Backspace" && !draft && values.length > 0) {
              removeValue(values[values.length - 1]);
            } else if (e.key === "Escape" && focused) {
              e.stopPropagation();
              setFocused(false);
            }
          }}
        />
      </div>
      {focused && filteredSuggestions.length > 0 && (
        <div
          className="chip-suggestions"
          role="listbox"
          aria-label={`Suggesties voor ${label}`}
        >
          {filteredSuggestions.map((sug) => (
            <button
              key={sug}
              type="button"
              className="chip-suggestion-btn"
              onMouseDown={(e) => {
                e.preventDefault();
                addValue(sug);
              }}
            >
              {showColorSwatch && (
                <span
                  className="color-dot"
                  style={{ backgroundColor: getColorSwatch(sug) }}
                  aria-hidden="true"
                />
              )}
              <span>{sug}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
