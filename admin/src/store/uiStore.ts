import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Item, ItemFilters } from "../types";
import { DEFAULT_PREVIEW_BG } from "../lib/colors";

export type AppTab = "library" | "mapping";

interface UiState {
  activeTab: AppTab;
  darkMode: boolean;
  previewBg: string;
  filters: ItemFilters;
  editingItem: Item | null;
  createModalOpen: boolean;
  tagsExpanded: boolean;

  setActiveTab: (tab: AppTab) => void;
  toggleDarkMode: () => void;
  setPreviewBg: (previewBg: string) => void;
  setQuery: (q: string) => void;
  toggleTag: (tag: string) => void;
  toggleColor: (color: string) => void;
  setWidth: (width: string) => void;
  setHeight: (height: string) => void;
  setSize: (width: number, height: number) => void;
  clearFilters: () => void;
  openEditModal: (item: Item) => void;
  closeEditModal: () => void;
  openCreateModal: () => void;
  closeCreateModal: () => void;
  toggleTagsExpanded: () => void;
}

const emptyFilters: ItemFilters = {
  q: "",
  tags: [],
  colors: [],
  width: "",
  height: "",
};

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      activeTab: "library",
      darkMode: false,
      previewBg: DEFAULT_PREVIEW_BG,
      filters: emptyFilters,
      editingItem: null,
      createModalOpen: false,
      tagsExpanded: false,

      setActiveTab: (activeTab) => set({ activeTab }),
      toggleDarkMode: () => set((s) => ({ darkMode: !s.darkMode })),
      setPreviewBg: (previewBg) => set({ previewBg }),
      setQuery: (q) => set((s) => ({ filters: { ...s.filters, q } })),
      toggleTag: (tag) =>
        set((s) => {
          const exists = s.filters.tags.includes(tag);
          return {
            filters: {
              ...s.filters,
              tags: exists
                ? s.filters.tags.filter((t) => t !== tag)
                : [...s.filters.tags, tag],
            },
          };
        }),
      toggleColor: (color) =>
        set((s) => {
          const exists = s.filters.colors.includes(color);
          return {
            filters: {
              ...s.filters,
              colors: exists
                ? s.filters.colors.filter((c) => c !== color)
                : [...s.filters.colors, color],
            },
          };
        }),
      setWidth: (width) => set((s) => ({ filters: { ...s.filters, width } })),
      setHeight: (height) =>
        set((s) => ({ filters: { ...s.filters, height } })),
      setSize: (width, height) =>
        set((s) => {
          const wStr = String(width);
          const hStr = String(height);
          const isSame = s.filters.width === wStr && s.filters.height === hStr;
          return {
            filters: {
              ...s.filters,
              width: isSame ? "" : wStr,
              height: isSame ? "" : hStr,
            },
          };
        }),
      clearFilters: () => set({ filters: emptyFilters }),
      openEditModal: (item) => set({ editingItem: item }),
      closeEditModal: () => set({ editingItem: null }),
      openCreateModal: () => set({ createModalOpen: true }),
      closeCreateModal: () => set({ createModalOpen: false }),
      toggleTagsExpanded: () => set((s) => ({ tagsExpanded: !s.tagsExpanded })),
    }),
    {
      name: "ruimtes-ui",
      partialize: (state) => ({
        activeTab: state.activeTab,
        darkMode: state.darkMode,
        previewBg: state.previewBg,
      }),
    },
  ),
);
