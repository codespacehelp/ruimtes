import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import type { FacetsResponse } from "../types";
import { useUiStore } from "../store/uiStore";
import { getColorSwatch } from "../lib/colors";

interface FilterBarProps {
  facets: FacetsResponse | undefined;
}

export function FilterBar({ facets }: FilterBarProps) {
  const {
    filters,
    tagsExpanded,
    toggleTag,
    toggleColor,
    setWidth,
    setHeight,
    setSize,
    clearFilters,
    toggleTagsExpanded,
  } = useUiStore();

  const hasActiveFilters =
    filters.q.trim() !== "" ||
    filters.tags.length > 0 ||
    filters.colors.length > 0 ||
    filters.width.trim() !== "" ||
    filters.height.trim() !== "";

  const visibleTags = facets
    ? tagsExpanded
      ? facets.tags
      : facets.tags.slice(0, 18)
    : [];

  return (
    <section className="filter-panel" aria-label="Filters">
      {/* Row 1: Grootte (units) & Kleuren */}
      <div className="filter-row">
        <div className="filter-group">
          <span className="filter-label">Grootte (units)</span>
          <div className="size-controls">
            <label className="size-input-wrap">
              <span className="size-prefix">B</span>
              <input
                type="number"
                min="0.1"
                step="any"
                inputMode="decimal"
                placeholder="alle"
                value={filters.width}
                onChange={(e) => setWidth(e.target.value)}
                aria-label="Breedte in units"
              />
            </label>
            <span className="size-x" aria-hidden="true">
              ×
            </span>
            <label className="size-input-wrap">
              <span className="size-prefix">H</span>
              <input
                type="number"
                min="0.1"
                step="any"
                inputMode="decimal"
                placeholder="alle"
                value={filters.height}
                onChange={(e) => setHeight(e.target.value)}
                aria-label="Hoogte in units"
              />
            </label>

            {facets && facets.sizes.length > 0 && (
              <div className="pill-list">
                {facets.sizes.map((s) => {
                  const active =
                    filters.width === String(s.width) &&
                    filters.height === String(s.height);
                  return (
                    <button
                      key={`${s.width}x${s.height}`}
                      type="button"
                      className={`filter-pill tabular ${active ? "is-active" : ""}`}
                      onClick={() => setSize(s.width, s.height)}
                      aria-pressed={active}
                    >
                      {s.width}×{s.height} u{" "}
                      <span className="pill-count">{s.count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            className="btn-ghost btn-clear"
            onClick={clearFilters}
          >
            <RotateCcw size={14} />
            <span>Wis filters</span>
          </button>
        )}
      </div>

      {/* Row 2: Kleuren */}
      {facets && facets.colors.length > 0 && (
        <div className="filter-row">
          <div className="filter-group">
            <span className="filter-label">Kleur</span>
            <div className="pill-list">
              {facets.colors.map((c) => {
                const active = filters.colors.includes(c.value);
                return (
                  <button
                    key={c.value}
                    type="button"
                    className={`filter-pill ${active ? "is-active" : ""}`}
                    onClick={() => toggleColor(c.value)}
                    aria-pressed={active}
                  >
                    <span
                      className="color-dot"
                      style={{ backgroundColor: getColorSwatch(c.value) }}
                      aria-hidden="true"
                    />
                    <span>{c.value}</span>
                    <span className="pill-count tabular">{c.count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Row 3: Tags */}
      {facets && facets.tags.length > 0 && (
        <div className="filter-row">
          <div className="filter-group">
            <span className="filter-label">Tags</span>
            <div className="pill-list">
              {visibleTags.map((t) => {
                const active = filters.tags.includes(t.value);
                return (
                  <button
                    key={t.value}
                    type="button"
                    className={`filter-pill ${active ? "is-active" : ""}`}
                    onClick={() => toggleTag(t.value)}
                    aria-pressed={active}
                  >
                    <span>{t.value}</span>
                    <span className="pill-count tabular">{t.count}</span>
                  </button>
                );
              })}
              {facets.tags.length > 18 && (
                <button
                  type="button"
                  className="filter-pill filter-pill-more"
                  onClick={toggleTagsExpanded}
                >
                  {tagsExpanded ? (
                    <>
                      <span>Minder</span>
                      <ChevronUp size={13} />
                    </>
                  ) : (
                    <>
                      <span>+{facets.tags.length - 18} tags</span>
                      <ChevronDown size={13} />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
