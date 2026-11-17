// React Query hooks for the synced WMS data (frontend only).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSyncStatus } from "../endpoints/sync-status_GET.schema";
import { postShippingOrders, type InputType as ShippingInput } from "../endpoints/shipping-orders_POST.schema";
import { getDashboard } from "../endpoints/dashboard_GET.schema";
import { getLiveSessions } from "../endpoints/live-sessions_GET.schema";
import { getArrivalOverview } from "../endpoints/arrival-overview_GET.schema";
import { postArrivalDetail, type InputType as ArrivalDetailInput } from "../endpoints/arrival-detail_POST.schema";
import { getAccessPasswords } from "../endpoints/access-passwords_GET.schema";
import { postAccessPasswords, type InputType as PasswordInput } from "../endpoints/access-passwords_POST.schema";
import { postInventoryList, type InputType as InventoryListInput } from "../endpoints/inventory-list_POST.schema";
import { postInventoryDetail } from "../endpoints/inventory-detail_POST.schema";
import { postInventoryRefresh } from "../endpoints/inventory-refresh_POST.schema";
import { getInventoryInsights } from "../endpoints/inventory-insights_GET.schema";
import { postCompanyArrivals, type InputType as CompanyArrivalInput } from "../endpoints/company-arrivals_POST.schema";
export namespace WmsQueries {
  export const keys = {
    syncStatus: ["wms", "sync-status"] as const,
    shipping: (input: ShippingInput) => ["wms", "shipping", input] as const,
    dashboard: ["wms", "dashboard"] as const,
    passwords: ["access", "passwords"] as const,
    inventory: (input: InventoryListInput) => ["wms", "inventory", input] as const,
  };
  export function useSyncStatus() {
    return useQuery({ queryKey: keys.syncStatus, queryFn: ({ signal }) => getSyncStatus({ signal }), retry: false });
  }
  export function useShippingOrders(input: ShippingInput) {
    return useQuery({ queryKey: keys.shipping(input), queryFn: ({ signal }) => postShippingOrders(input, { signal }), placeholderData: previous => previous, retry: (attempt, error) => attempt < 2 && !/登入|權限/.test(error instanceof Error ? error.message : ""), refetchOnWindowFocus: true });
  }
  export function useDashboard() {
    return useQuery({ queryKey: keys.dashboard, queryFn: ({ signal }) => getDashboard({ signal }), retry: false });
  }
  export function useCompanyArrivals(input: CompanyArrivalInput) {
    return useQuery({ queryKey: ["wms","company-arrivals",input] as const, queryFn: ({signal}) => postCompanyArrivals(input,{signal}), placeholderData: previous=>previous, retry:false });
  }
  export function usePasswordStatus() {
    return useQuery({ queryKey: keys.passwords, queryFn: ({ signal }) => getAccessPasswords({ signal }), retry: false });
  }
  export function useSetPassword() {
    const client = useQueryClient();
    return useMutation({ mutationFn: (input: PasswordInput) => postAccessPasswords(input), onSuccess: () => client.invalidateQueries({ queryKey: keys.passwords }) });
  }
  export function useLiveSessions(month: string) {
    return useQuery({ queryKey: ["live", "sessions", month] as const, queryFn: ({ signal }) => getLiveSessions(month, { signal }), placeholderData: previous => previous, retry: false });
  }
  export function useArrivalOverview(enabled = true) {
    return useQuery({ queryKey: ["wms", "arrival", "overview"] as const, queryFn: ({ signal }) => getArrivalOverview({ signal }), enabled, retry: false });
  }
  export function useArrivalDetail(input: ArrivalDetailInput | null) {
    return useQuery({ queryKey: ["wms", "arrival", "detail", input] as const, queryFn: ({ signal }) => postArrivalDetail(input!, { signal }), enabled: !!input, retry: false });
  }
  export function useInventoryList(input: InventoryListInput) {
    return useQuery({ queryKey: keys.inventory(input), queryFn: ({ signal }) => postInventoryList(input, { signal }), placeholderData: previous => previous, retry: false });
  }
  export function useInventoryDetail(sku: string | null) {
    return useQuery({ queryKey: ["wms", "inventory-detail", sku] as const, queryFn: ({ signal }) => postInventoryDetail({ sku: sku! }, { signal }), enabled: !!sku, retry: false });
  }
  export function useInventoryInsights() {
    return useQuery({ queryKey:["wms","inventory-insights"], queryFn:({signal})=>getInventoryInsights({signal}), retry:false });
  }
  export function useInventoryRefresh() {
    const client = useQueryClient();
    return useMutation({ mutationFn: () => postInventoryRefresh(), onSuccess: () => client.invalidateQueries({ queryKey: ["wms"] }) });
  }
  /** After a sync finishes, every report reads the new data. */
  export function useInvalidateWmsData() {
    const client = useQueryClient();
    return () => client.invalidateQueries({ queryKey: ["wms"] });
  }
}
