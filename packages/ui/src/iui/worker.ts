/** Each mounted IUI session owns one Worker. Only JSON leaves its isolated QuickJS realm. */
import variant from "@jitl/quickjs-wasmfile-release-sync";
import wasm from "@jitl/quickjs-wasmfile-release-sync/wasm";
import { newQuickJSWASMModuleFromVariant, newVariant } from "quickjs-emscripten-core";
import { create_stream_compiler } from "./compiler";
import bootstrap from "./runtime.guest";
import { validate_frame } from "./validate";
import type { Command } from "./types";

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
  let previous_program: string | undefined;
  let labels: string[] = [];
  let images: string[] = [];
  return (command: Command) => {
    const compiled = "source" in command ? compile(command.source, command.streaming) : null;
    // The trailing block may still be open. Acknowledge without re-evaluating or cloning the tree.
    // Always evaluate the final source so only a verified formal frame can enable submission.
    if (compiled && 'source' in command && command.streaming && !command.initial &&
        compiled.program === previous_program) return 'unchanged';
    if (compiled) {
      previous_program = compiled.program;
      labels = compiled.submissions;
      images = compiled.images;
    }
    deadline = performance.now() + 75;
    const factory = compiled ? vm.unwrapResult(vm.evalCode(compiled.program)) : null;
    const payload = vm.newString(JSON.stringify("source" in command ? { initial: command.initial } : command));
    try {
      const output = vm.unwrapResult(vm.callFunction(dispatch, vm.undefined, factory ?? vm.null, payload));
      try {
        if (vm.typeof(output) !== "string") throw Error("Expected JSON");
        const json = vm.getString(output);
        if (json.length > 256 * 1024) throw Error("IUI frame too large");
        return validate_frame(JSON.parse(json), labels, images);
      } finally { output.dispose(); }
    } finally {
      factory?.dispose();
      payload.dispose();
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
