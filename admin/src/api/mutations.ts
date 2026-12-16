import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createItem, deleteItem, updateItem } from "./client";
import { queryKeys } from "./queries";

export function useCreateItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createItem,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.allItems });
      queryClient.invalidateQueries({ queryKey: queryKeys.facets });
    },
  });
}

export function useUpdateItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateItem,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.allItems });
      queryClient.invalidateQueries({ queryKey: queryKeys.facets });
    },
  });
}

export function useDeleteItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteItem,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.allItems });
      queryClient.invalidateQueries({ queryKey: queryKeys.facets });
    },
  });
}
