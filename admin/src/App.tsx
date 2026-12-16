import { useEffect } from "react";
import { Moon, Plus, Search, Sun, X } from "lucide-react";
import { useFacets, useItems } from "./api/queries";
import { useUiStore } from "./store/uiStore";
import { getPreviewBgValue, PREVIEW_BG_OPTIONS } from "./lib/colors";
import { FilterBar } from "./components/FilterBar";
import { ItemCard } from "./components/ItemCard";
import { ItemModal } from "./components/ItemModal";

export function App() {
  const {
    darkMode,
    previewBg,
    filters,
    editingItem,
    createModalOpen,
    toggleDarkMode,
    setPreviewBg,
    setQuery,
    toggleTag,
    clearFilters,
    openEditModal,
    closeEditModal,
    openCreateModal,
    closeCreateModal,
  } = useUiStore();

  useEffect(() => {
    document.documentElement.setAttribute(
      "data-theme",
      darkMode ? "dark" : "light",
    );
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--canvas-bg",
      getPreviewBgValue(previewBg),
    );
  }, [previewBg]);

  const itemsQuery = useItems(filters);
  const facetsQuery = useFacets();

  const items = itemsQuery.data?.items ?? [];
  const totalShown = itemsQuery.data?.total ?? 0;
  const totalAll = facetsQuery.data?.total ?? totalShown;

  const editingIndex = editingItem
    ? items.findIndex((i) => i.id === editingItem.id)
    : -1;
  const hasPrevItem = editingIndex > 0;
  const hasNextItem = editingIndex >= 0 && editingIndex < items.length - 1;
  const editingPositionLabel =
    editingIndex >= 0 ? `${editingIndex + 1} / ${items.length}` : undefined;

  const handleNavigateItem = (direction: "prev" | "next") => {
    if (editingIndex < 0) return;
    const target =
      direction === "prev" ? items[editingIndex - 1] : items[editingIndex + 1];
    if (target) openEditModal(target);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <h1 className="brand-title">Ruimtes</h1>
          <span className="count-badge tabular" aria-live="polite">
            {totalShown === totalAll
              ? `${totalAll} beelden`
              : `${totalShown} / ${totalAll}`}
          </span>
        </div>

        <div className="search-wrap">
          <Search size={16} className="search-icon" aria-hidden="true" />
          <input
            type="search"
            className="search-input"
            placeholder="Zoek op naam, bestandsnaam, tag of kleur…"
            value={filters.q}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Zoek beelden"
          />
          {filters.q && (
            <button
              type="button"
              className="search-clear"
              onClick={() => setQuery("")}
              aria-label="Zoekopdracht wissen"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="topbar-actions">
          <div
            className="bg-picker"
            role="radiogroup"
            aria-label="Achtergrondkleur voorbeelden"
            title="Achtergrondkleur voorbeelden"
          >
            {PREVIEW_BG_OPTIONS.map((opt) => {
              const active = previewBg === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`Achtergrond: ${opt.label}`}
                  title={`Achtergrond: ${opt.label}`}
                  className={`bg-swatch-btn ${active ? "is-active" : ""}`}
                  onClick={() => setPreviewBg(opt.id)}
                >
                  <span
                    className="bg-swatch-fill"
                    style={{ backgroundColor: opt.value }}
                  />
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="btn-primary"
            onClick={openCreateModal}
          >
            <Plus size={16} />
            <span>Nieuw beeld</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={toggleDarkMode}
            aria-label={
              darkMode
                ? "Schakel naar lichte modus"
                : "Schakel naar donkere modus"
            }
            title={darkMode ? "Lichte modus" : "Donkere modus"}
          >
            {darkMode ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </header>

      <FilterBar facets={facetsQuery.data} />

      <main className="main-content">
        {itemsQuery.isError ? (
          <div className="empty-state">
            <p>Kon de beelden niet laden: {itemsQuery.error.message}</p>
          </div>
        ) : itemsQuery.isLoading ? (
          <div className="grid-gallery" aria-busy="true">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="item-card skeleton-card" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <p>Geen beelden gevonden voor deze filters.</p>
            <button
              type="button"
              className="btn-secondary"
              onClick={clearFilters}
            >
              Wis alle filters
            </button>
          </div>
        ) : (
          <div className="grid-gallery">
            {items.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                onEdit={openEditModal}
                onTagClick={toggleTag}
              />
            ))}
          </div>
        )}
      </main>

      <ItemModal
        open={createModalOpen}
        mode="create"
        item={null}
        facets={facetsQuery.data}
        onClose={closeCreateModal}
      />

      <ItemModal
        open={editingItem !== null}
        mode="edit"
        item={editingItem}
        facets={facetsQuery.data}
        onClose={closeEditModal}
        onNavigate={handleNavigateItem}
        hasPrev={hasPrevItem}
        hasNext={hasNextItem}
        positionLabel={editingPositionLabel}
      />
    </div>
  );
}
