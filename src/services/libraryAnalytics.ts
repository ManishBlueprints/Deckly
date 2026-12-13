import { analyticsId } from "../utils/analyticsId";
import { productAnalytics, type FeatureContext } from "./productAnalytics";

export async function trackLibraryOperation<T>(
  operation: "library_save" | "note_save",
  context: FeatureContext & { item_type: "deck" | "room" },
  action: () => Promise<T>,
): Promise<T> {
  const properties = { ...context, operation_id: analyticsId() };
  productAnalytics.capture(`${operation}_started`, properties);
  try {
    const result = await action();
    productAnalytics.capture(`${operation}_completed`, properties);
    return result;
  } catch (error) {
    productAnalytics.capture(`${operation}_failed`, { ...properties, failure_code: `${operation}_failed` });
    throw error;
  }
}
