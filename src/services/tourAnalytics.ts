import { productAnalytics } from "./productAnalytics";

export function createTourAnalytics(tourId: string) {
  let active = false;
  let terminal = false;
  const steps = new Set<number>();
  return (data: { type: string; status: string; index: number; action: string }) => {
    const context = { source_surface: "onboarding" as const, tour_id: tourId };
    if (data.type === "tour:start" && !active) {
      active = true;
      terminal = false;
      steps.clear();
      productAnalytics.capture("tour_started", context);
    }
    if (data.type === "step:after" && data.action === "next" && !steps.has(data.index)) {
      steps.add(data.index);
      productAnalytics.capture("tour_step_completed", { ...context, step_index: data.index });
    }
    if (!terminal && (data.status === "finished" || data.status === "skipped")) {
      terminal = true;
      active = false;
      productAnalytics.capture(data.status === "finished" ? "tour_completed" : "tour_skipped", context);
    }
  };
}
