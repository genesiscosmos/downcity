/** Frozen v16 protocol for explicit offline maintenance. */
import { load_runtime as load_protocol } from "./session-runtime.mjs";
export async function load_runtime() { return load_protocol(true, "historical-v16"); }
