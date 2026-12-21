import { supabase } from "./supabase.ts";

/**
 * Retrieves the current session user ID.
 * 
 * @param expectedUserId - Optional account the caller expects to be active.
 * 
 * @returns The user ID string or null if no session exists.
 * @throws Error if the session retrieval fails.
 */
export async function getSessionUserId(expectedUserId?: string) {
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error) {
    console.error("Error retrieving session user ID:", error);
    throw error;
  }

  const userId = session?.user?.id ?? null;
  return expectedUserId === undefined || expectedUserId === userId ? userId : null;
}

export async function getRequiredSessionUserId(expectedUserId?: string) {
  const userId = await getSessionUserId(expectedUserId);
  if (!userId) throw new Error("Not authenticated");
  return userId;
}
