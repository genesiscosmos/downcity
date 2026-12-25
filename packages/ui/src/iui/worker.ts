/** Each mounted IUI session owns one Worker. Only JSON leaves its isolated QuickJS realm. */
import variant from "@jitl/quickjs-wasmfile-release-sync";
import wasm from "@jitl/quickjs-wasmfile-release-sync/wasm";
import { newQuickJSWASMModuleFromVariant, newVariant } from "quickjs-emscripten-core";
import { create_stream_compiler } from "./compiler";
import bootstrap from "./runtime.guest";
import { validate_frame } from "./validate";
import type { Command, WorkerReply } from "./types";

async function create_engine() {
  const memory = new WebAssembly.Memory({ initial: 256, maximum: 512 });
  const engine = await newQuickJSWASMModuleFromVariant(newVariant(variant, {
    wasmBinary: wasm.buffer, emscriptenModule: { wasmMemory: memory },
  }));
  if (engine.getWasmMemory().buffer !== memory.buffer) throw Error("IUI memory limit unavailable");
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(12 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  let deadline = Infinity;
  runtime.setInterruptHandler(() => performance.now() > deadline);
  const vm = runtime.newContext();
  const dispatch = vm.unwrapResult(vm.evalCode(bootstrap));
  const compile = create_stream_compiler();
  let active: ReturnType<typeof compile> | undefined;
  let initial: Record<string, unknown> | undefined;
  const render = (command: Command): WorkerReply => {
    if ('source' in command && command.initial) initial = command.initial;
    const compiled = 'source' in command ? compile(command.source, command.streaming) : null;
    const manifest = compiled ?? active;
    if (!manifest) return 'waiting';
    // 正式发布必须重新执行完整程序，不能将预览帧直接提升为可提交状态。
    if (compiled && 'source' in command && command.streaming &&
        compiled.program === active?.program) return 'unchanged';
    deadline = performance.now() + 75;
    const factory = compiled ? vm.unwrapResult(vm.evalCode(compiled.program)) : null;
    const payload = vm.newString(JSON.stringify("source" in command ? { initial } : command));
    try {
      const output = vm.unwrapResult(vm.callFunction(dispatch, vm.undefined, factory ?? vm.null, payload));
      try {
        if (vm.typeof(output) !== "string") throw Error("Expected JSON");
        const json = vm.getString(output);
        if (json.length > 256 * 1024) throw Error("IUI frame too large");
        if (json === 'duplicate_key') return 'duplicate_key';
        const frame = validate_frame(JSON.parse(json), manifest.submissions, manifest.images, manifest.actions);
        // Partial frames retain local events only. The session blocks all host submissions.
        if (!frame.tree.length || frame.tree.every(item => typeof item !== 'string' && item.tag === 'Invalid')) return 'invalid_frame';
        // 宿主校验通过后才切换事件表、声明清单和本地状态。
        vm.unwrapResult(vm.callFunction(dispatch, vm.undefined)).dispose();
        active = manifest;
        initial = undefined;
        return frame;
      } finally { output.dispose(); }
    } finally {
      factory?.dispose();
      payload.dispose();
    }
  };
  return (command: Command): WorkerReply => {
    deadline = Infinity;
    const preview = 'source' in command && command.streaming;
    try {
      const result = render(command);
      if (preview && (result === 'invalid_frame' || result === 'duplicate_key')) return 'waiting';
      return result;
    } catch (error) {
      // 保留上一个成功帧。执行中断或运行时资源耗尽仍需终止当前隔离环境。
      if (error instanceof WebAssembly.RuntimeError || performance.now() > deadline ||
          (error instanceof Error && error.name === 'InternalError')) throw error;
      return preview ? 'waiting' : 'invalid_frame';
    }
  };
}

const engine = create_engine();
self.onmessage = async ({ data }: MessageEvent<Command>) => {
  try {
    const run = await engine;
    self.postMessage(run(data));
  } catch {
    // Never forward a model-authored exception or a partial frame to the host.
    self.postMessage(null);
  }
};
