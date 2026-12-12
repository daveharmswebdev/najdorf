// Entry point. Render sets PORT and RENDER_GIT_COMMIT; locally it serves on 3000 as "dev".
// MAX_ENGINES and ENGINE_IDLE_MS tune the engine pool (see runtime.ts).
import { createEngine } from "@najdorf/engine";
import { start } from "./runtime.ts";

await start(process.env, { createEngine: () => createEngine(), proc: process, log: console.log });
