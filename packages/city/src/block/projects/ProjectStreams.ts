/** WebSocket 工程声明：宿主持有连接，Worker 只构造初始帧、解析单条 JSON。 */
import ts from "typescript";
import { z } from "zod";
import { listen_socket } from "./ProjectSocket.js";
import type { BlockJsonValue, BlockWatch, BlockWatchSource } from "../index.js";
import type { WorkerRuntime } from "./WorkerRuntime.js";
import { endpoint, type NetworkPort } from "./ProjectNetwork.js";
import { field_map, object_schema } from "./ProjectResources.js";
import { literal } from "./ProjectViews.js";

const json_schema = z.record(z.string(), z.json());
const stream = z.strictObject({
  description: z.string().trim().min(1).max(512), websocket: endpoint("wss:"),
  input: field_map.refine(value => !Object.hasOwn(value, "version")), output: field_map,
});
/** 由方法签名推断执行方式，工程不能通过静态字段指定。 */
export type Streams = Record<string, z.infer<typeof stream> & {
  /** 已批准的 start 快照继续按原协议执行。 */
  legacy: boolean;
}>;

/** 校验成对的 subscribe / receive 方法。其余字段必须是静态字面量，不调用任何工程代码。 */
export function parse_streams(node: ts.Expression) {
  if (!ts.isObjectLiteralExpression(node) || node.properties.length > 8) throw new Error("project_events_invalid");
  const records: Record<string, unknown> = Object.create(null);
  const streams: Streams = Object.create(null);
  for (const item of node.properties) {
    if (!ts.isPropertyAssignment(item) || !(ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) ||
        !ts.isObjectLiteralExpression(item.initializer)) throw new Error("project_event_invalid");
    const name = item.name.text;
    if (!/^(?!constructor$|prototype$|then$)[a-z][a-z0-9_]{0,47}$/u.test(name) || name in records || name in streams) {
      throw new Error("project_event_name_invalid");
    }
    const fields = item.initializer.properties;
    const methods = new Set<string>();
    const rest = fields.filter(field => {
      if (!ts.isMethodDeclaration(field)) return true;
      if (!ts.isIdentifier(field.name) || !field.body || field.asteriskToken || methods.has(field.name.text)) {
        throw new Error("project_stream_method_invalid");
      }
      methods.add(field.name.text);
      return false;
    });
    if (!methods.size) {
      records[name] = literal(item.initializer);
      continue;
    }
    const legacy = methods.size === 1 && methods.has("start");
    if (!legacy && !(methods.size === 2 && methods.has("subscribe") && methods.has("receive"))) {
      throw new Error("project_stream_methods_required: subscribe, receive");
    }
    streams[name] = { ...stream.parse(literal(ts.factory.createObjectLiteralExpression(rest))), legacy };
  }
  return { records, streams };
}

/** 每次调用使用独立 Worker；仅经过契约校验的返回值可替换当前连接的状态。 */
export async function run_stream(engine: WorkerRuntime, body: string, name: string, spec: Streams[string],
  input: BlockJsonValue, signal: AbortSignal, message?: BlockJsonValue, state: BlockJsonValue = null) {
  const code = spec.legacy ? `
    ${body}
    let handler: any, frame: any, output: any;
    const socket = {
      send(value: any) { if (frame !== undefined) throw Error('duplicate_frame'); frame = value; },
      on_message(fn: any) { if (handler) throw Error('duplicate_handler'); handler = fn; }
    };
    const args = { input: data.input, context: { websocket: { connect: () => socket } },
      emit(value: any) { if (output !== undefined) throw Error('duplicate_emit'); output = value; } };
    await (events as any)[${JSON.stringify(name)}].start(args);
    if (typeof handler !== 'function' || output !== undefined) throw Error('invalid_stream');
    if ('message' in data) await handler(data.message);
    return { kind: 'done', value: { frame: frame ?? null, event: output ?? null } };` : `
    ${body}
    const stream = (events as any)[${JSON.stringify(name)}];
    if (!('message' in data)) {
      const frame = await stream.subscribe({ input: data.input });
      return { kind: 'done', value: { frame: frame ?? null } };
    }
    const next = await stream.receive(data);
    return { kind: 'done', value: next === undefined ? {} : next };`;
  const data = { input: object_schema(spec.input).parse(input), ...(message === undefined ? {} : { message, state }) };
  const result = await engine.program({ code, reads: [] }, data, async () => { throw new Error("stream_read_denied"); }, signal);
  if (result.kind !== "done") throw new Error("project_stream_invalid");
  const event = z.strictObject({ id: z.string().min(1).max(128), fields: object_schema(spec.output) });
  const value = spec.legacy
    ? z.strictObject({ frame: z.json(), event: event.nullable() }).parse(result.value)
    : message === undefined
      ? z.strictObject({ frame: z.json() }).parse(result.value)
      : z.strictObject({ state: z.json().optional(), event: event.optional() }).parse(result.value);
  const frame = "frame" in value ? value.frame : null;
  const next = "state" in value && value.state !== undefined ? value.state : state;
  if (Buffer.byteLength(JSON.stringify(frame)) > 4096) throw new Error("project_frame_too_large");
  if (Buffer.byteLength(JSON.stringify(next)) > 8192) throw new Error("project_stream_state_too_large");
  return { frame, state: next, event: "event" in value ? value.event ?? null : null };
}

/** 同版本、同参数的事件共用一条连接。每个工程同时最多打开八条。 */
export function stream_events(streams: Streams, block: string, version: string, body: string,
  engine: WorkerRuntime, network: NetworkPort, lifetime: () => AbortSignal, check: () => void): Record<string, BlockWatch> {
  const feeds = new Map<string, {
    /** 共享同一事件和参数的活动订阅者。 */
    listeners: Set<BlockWatchSource>;
    /** 最后一个订阅者退出时终止排队和连接。 */
    controller: AbortController;
  }>();
  const result: Record<string, BlockWatch> = Object.create(null);
  for (const [name, spec] of Object.entries(streams)) {
    const input = object_schema(spec.input).extend({ version: z.literal(version) });
    result[name] = {
      description: spec.description,
      input: json_schema.parse(z.toJSONSchema(input)),
      output: json_schema.parse(z.toJSONSchema(object_schema(spec.output))),
      start(source) {
        const { version: _version, ...params } = input.parse(source.input);
        const key = JSON.stringify([name, params]);
        source.abort_signal.throwIfAborted();
        let feed = feeds.get(key);
        if (!feed) {
          if (feeds.size >= 8) throw new Error("project_stream_limit");
          const controller = new AbortController();
          const listeners = new Set<BlockWatchSource>();
          feed = { controller, listeners };
          feeds.set(key, feed);
          const signal = AbortSignal.any([controller.signal, lifetime()]);
          const run = (message?: BlockJsonValue, state?: BlockJsonValue) => run_stream(engine, body, name, spec, params, signal, message, state);
          const open = () => {
            check();
            return network.connect(spec.websocket, block, version, signal);
          };
          void listen(signal, listeners, run, open).finally(() => {
            if (feeds.get(key) === feed) feeds.delete(key);
          });
        }
        const stop = () => {
          source.abort_signal.removeEventListener("abort", stop);
          if (!feed.listeners.delete(source) || feed.listeners.size) return;
          if (feeds.get(key) === feed) feeds.delete(key);
          feed.controller.abort();
        };
        feed.listeners.add(source);
        source.abort_signal.addEventListener("abort", stop, { once: true });
        return stop;
      },
    };
  }
  return result;
}

/** 串行解析，断线或超出积压上限后退避重连。即时流不承诺补发。 */
async function listen(signal: AbortSignal, listeners: Set<BlockWatchSource>,
  run: (message?: BlockJsonValue, state?: BlockJsonValue) => ReturnType<typeof run_stream>, open: () => ReturnType<NetworkPort["connect"]>) {
  return listen_socket(signal, open, async () => {
    const { frame } = await run();
    let state: BlockJsonValue = null;
    return { frame, capture: () => {
      const recipients = [...listeners];
      return async (message, connection) => {
        const { event, state: next } = await run(message, state);
        if (connection.aborted) return;
        state = next;
        if (!event) return;
        await Promise.allSettled(recipients.map(async listener => {
          if (listeners.has(listener)) await listener.emit(structuredClone(event));
        }));
      };
    } };
  });
}
