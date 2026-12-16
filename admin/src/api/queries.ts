import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ItemFilters } from "../types";
import { fetchFacets, fetchItems } from "./client";

export const queryKeys = {
  items: (filters: ItemFilters) => ["items", filters] as const,
  allItems: ["items"] as const,
  facets: ["facets"] as const,
};

export function useItems(filters: ItemFilters) {
  return useQuery({
    queryKey: queryKeys.items(filters),
    queryFn: () => fetchItems(filters),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export function useFacets() {
  return useQuery({
    queryKey: queryKeys.facets,
    queryFn: fetchFacets,
    staleTime: 30_000,
  });
}
