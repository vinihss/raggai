import * as path from "path";
import { resolveUiDist, startWebServer } from "./src/adapters/inbound/http/api-server.ts";

// Thin entry point kept for compatibility (`bun ./web-server.ts`).
// Prefer `raggai ui`, which also serves the built UI and can spawn the Vite dev server.
const port = Number(process.env.PORT || process.env.RAGGAI_API_PORT || 3000);
const uiDir = resolveUiDist(path.join(import.meta.dir, "src/web/dist"));

const handle = startWebServer({ port, uiDir });
console.log(`API running at ${handle.url}`);
if (uiDir) console.log(`UI available at ${handle.url} (serving ${uiDir})`);
