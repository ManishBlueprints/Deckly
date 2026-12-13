import { handleCleanup } from "./cleanup.ts";

Deno.serve(handleCleanup);
