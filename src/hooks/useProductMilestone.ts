import { useEffect, useRef } from "react";
import { productAnalytics, type ProductAnalyticsEventMap, type ProductAnalyticsEventName } from "../services/productAnalytics";

// Once per mounted entity/milestone, including StrictMode effect replay and polling.
export function useProductMilestone<E extends ProductAnalyticsEventName>(event: E, identity: string | undefined, ready: boolean, properties: ProductAnalyticsEventMap[E]) {
  const sent = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!identity || !ready) return;
    const key = `${event}:${identity}`;
    if (sent.current === key) return;
    sent.current = key;
    productAnalytics.capture(event, properties);
  }, [event, identity, ready, properties]);
}
