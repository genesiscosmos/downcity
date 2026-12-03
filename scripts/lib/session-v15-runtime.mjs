/** 冻结 v15 协议，仅供显式离线维护，不加载当前执行器。 */
import { load_runtime as load_protocol } from "./session-runtime.mjs";
export async function load_runtime() { return load_protocol(true, "historical-v15"); }
