/**
 * SDK HTTP session 路由。
 *
 * 关键点（中文）
 * - 这组路由面向 `RemoteAgent`，只暴露最小 Session actor 使用面。
 * - 当前公开输入收口到 `prompt()`，公开输出收口到 `events` 长连接。
 * - 不复用 control API 的控制台语义，避免 transport 面混入非 SDK 约束。
 */
import { has_session_answer_identity } from '@downcity/agent';
import { session_contract } from "../../SessionContract.js";
import { is_model_reference } from "@downcity/type";
import { SESSION_TYPE_WORK } from "@downcity/type";
import type { Hono } from "hono";
import type {
  AgentArchiveSessionInput,
  AgentArchiveSessionsInput,
} from "@downcity/agent";
import type { AgentSessionCollection } from "@downcity/agent";
import type { WorkspaceRuntime } from "@/workspace/index.js";
import type { RemotePromptInput } from "@/types/remote/PromptBlockTransport.js";
import { register_archived_session_routes } from "./ArchivedSessionRoutes.js";
import { register_prompt_block_routes } from "./PromptBlockRoutes.js";
import type { RespondSessionInteractionInput } from "@downcity/agent";

const NDJSON_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";
const SDK_EVENTS_READY_FRAME = {
  type: "sdk-events-ready",
} as const;

/**
 * 注册 SDK session 路由。
 */
export function register_sdk_session_routes(
  app: Hono,
  sessions: AgentSessionCollection,
  workspace?: WorkspaceRuntime,
  allowed_projects?: (request: Request) => Promise<string[]>,
  owner?: import('../../types/CityHttpRuntime.js').HttpSessions,
  restore_scope?: import('./ArchivedSessionRoutes.js').RestoreScope,
): void {
  // Host-owned filter is applied before counting and paginating; never parse it from input.
  const scope = async (request: Request) => allowed_projects
    ? { allowed_workspace_ids: await allowed_projects(request) } : {};
  register_archived_session_routes(app, sessions, restore_scope);
  const get_type = (input: unknown): string => String(input || SESSION_TYPE_WORK).trim() || SESSION_TYPE_WORK;
  const get_session = async (session_id: string, type?: string) => await sessions.get(
    session_id,
    type,
    workspace ? { workspace } : undefined,
  );
  // 读取记录不触发恢复。远程查询和消息分页共享精确身份与工作区检查。
  async function read_session(id: string, type = 'work') {
    const view = await sessions.read(id, type);
    if (view.archived || view.session_id !== id || view.metadata.type !== type ||
        (workspace && view.metadata.workspace_id !== workspace.id)) throw Error('Session unavailable');
    return view;
  }
  /** 持久 City 在宿主队列上执行控制操作；独立 Agent 直接使用自己的执行器。 */
  async function control(session_id: string, type = 'work') {
    if (!owner) return get_session(session_id, type);
    const { metadata } = await read_session(session_id, type);
    if (!metadata.workspace_id) throw Error('Session unavailable');
    return owner.control({ agent: metadata.agent_id, session_id, type: metadata.type,
      expected_kind: metadata.kind, expected_workspace_id: metadata.workspace_id });
  }
  const prompt_with_blocks = register_prompt_block_routes(app, get_session);
  session_contract.list.bind(app, async (input, request) => {
    const page = await sessions.list({ ...input, ...await scope(request), ...(workspace ? { workspace_id: workspace.id } : {}) });
    return { page, sessions: page.items };
  });

  session_contract.create.bind(app, async input => {
    if (owner) {
      const session = await owner.create({ ...input, type: input.type ?? 'work', workspace: workspace?.id });
      return { session };
    }
    const session = await sessions.create({ ...input, ...(workspace ? { workspace } : {}) });
    return { session: await session.get_info() };
  });
  session_contract.get.bind(app, async ({ session_id, type }) => {
    const { metadata } = await read_session(session_id, type);
    // session_contract.get 的输出白名单在序列化之前剔除内部字段。
    return { session: { ...metadata, id: session_id, message_count: metadata.message_count ?? 0 } };
  });

  /** @rpc sessions.prompt */
  app.post("/api/sdk/sessions/:session_id/prompt", async (c) => {
    try {
      const session_id = String(c.req.param("session_id") || "").trim();
      if (!session_id) {
        return c.json({ success: false, error: "Missing session_id" }, 400);
      }
      const body = (await c.req.json()) as RemotePromptInput;
      const session = await get_session(session_id, c.req.query("type"));
      const turn = await prompt_with_blocks(c, body, (input) => session.prompt(input));
      return c.json({
        success: true,
        turn: {
          id: turn.id,
          result: turn.result,
        },
      });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "session_busy") {
        const busy = error as import("@downcity/agent").SessionBusyError;
        return c.json({ success: false, error: busy.message, code: busy.code, session_id: busy.session_id,
          turn_id: busy.turn_id, occupied_by: busy.occupied_by }, 409);
      }
      return c.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500,
      );
    }
  });

  /** @rpc sessions.stop */
  app.post("/api/sdk/sessions/:session_id/stop", async (c) => {
    try {
      const session_id = String(c.req.param("session_id") || "").trim();
      if (!session_id) {
        return c.json({ success: false, error: "Missing session_id" }, 400);
      }
      const session = await control(session_id, c.req.query("type"));
      const body = await c.req.json<{ expected_turn_id?: string; expected_message?: import("@downcity/type").SessionMessageCheckpoint }>().catch(() => ({} as { expected_turn_id?: string; expected_message?: import("@downcity/type").SessionMessageCheckpoint }));
      const result = await session.stop(body.expected_turn_id, body.expected_message);
      return c.json({
        success: true,
        result,
      });
    } catch (error) {
      return c.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500,
      );
    }
  });

  app.get(session_contract.events.path, async (c) => {
    const target = session_contract.events.address.safeParse({
      session_id: c.req.param("session_id"), type: c.req.query("type"),
    });
    if (!target.success) return c.json({ success: false, error: "Invalid Session address" }, 400);
    const { session_id, type } = target.data;
    try {
      const session = await get_session(session_id, type);
      const encoder = new TextEncoder();
      const requestSignal = c.req.raw.signal;

      let cleanupEventsConnection = (): void => {};
      const stream = new ReadableStream<Uint8Array>({
        cancel() {
          cleanupEventsConnection();
        },
        start(controller) {
          const writeLine = (value: unknown): void => {
            controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
          };

          // HTTP transport 既要转发持久化 mutation，也要转发 turn 生命周期，
          // 否则 RemoteSession 无法收到 turn-finish 并兑现 turn.finished。
          const unsubscribe = session.subscribe((event) => {
            writeLine(event);
          });

          const closeStream = (): void => {
            cleanupEventsConnection();
            try {
              controller.close();
            } catch {
              // ignore duplicate close attempts
            }
          };

          cleanupEventsConnection = (): void => {
            unsubscribe();
            requestSignal.removeEventListener("abort", closeStream);
          };

          if (requestSignal.aborted) {
            closeStream();
            return;
          }

          requestSignal.addEventListener("abort", closeStream, { once: true });
          writeLine(SDK_EVENTS_READY_FRAME);
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": NDJSON_CONTENT_TYPE,
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    } catch (error) {
      return c.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500,
      );
    }
  });

  session_contract.messages.bind(app, async ({ session_id, type, ...paging }) => {
    const view = await read_session(session_id, type);
    return { messages: await view.messages(paging) };
  });

  /** @rpc sessions.system */
  app.get("/api/sdk/sessions/:session_id/system", async (c) => {
    try {
      const session_id = String(c.req.param("session_id") || "").trim();
      if (!session_id) {
        return c.json({ success: false, error: "Missing session_id" }, 400);
      }
      const session = await get_session(session_id, c.req.query("type"));
      return c.json({
        success: true,
        system: await session.system(),
      });
    } catch (error) {
      return c.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500,
      );
    }
  });

  /** @rpc sessions.fork */
  app.post("/api/sdk/sessions/:session_id/fork", async (c) => {
    try {
      const session_id = String(c.req.param("session_id") || "").trim();
      if (!session_id) {
        return c.json({ success: false, error: "Missing session_id" }, 400);
      }
      const body = (await c.req.json().catch(() => ({}))) as {
        message_id?: unknown;
        include_message?: unknown;
        /** 是否原地替换源 Session 历史。 */
        replace?: unknown;
      };
      const type = get_type(c.req.query('type'));
      const options = {
        message_id: String(body.message_id || '').trim() || undefined,
        include_message: body.include_message !== false,
        replace: body.replace === true,
      };
      if (owner) {
        if (workspace) await read_session(session_id, type);
        return c.json({ success: true, session: await owner.fork(session_id, type, options) });
      }
      const source = await get_session(session_id, type);
      const branch = await source.fork(options);
      return c.json({ success: true, session: await branch.get_info() });
    } catch (error) {
      return c.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500,
      );
    }
  });

  /** @rpc sessions.archive */
  app.post("/api/sdk/sessions/:session_id/archive", async (c) => {
    try {
      const session_id = String(c.req.param("session_id") || "").trim();
      if (!session_id) {
        return c.json({ success: false, error: "Missing session_id" }, 400);
      }
      const body = await c.req.json().catch(() => ({})) as Partial<AgentArchiveSessionInput>;
      const input: AgentArchiveSessionInput = {
        id: session_id, type: get_type(c.req.query("type")),
        ...(c.req.query("kind") ? { kind: c.req.query("kind") } : {}),
        ...(body.operation_id ? { operation_id: body.operation_id } : {}),
        ...(body.root_session_id ? { root_session_id: body.root_session_id } : {}),
      };
      const allowed = allowed_projects && new Set(await allowed_projects(c.req.raw));
      const result = await (owner ?? sessions).archive(input, allowed ? id => {
        if (!allowed.has(id)) throw Error('Workspace unavailable');
      } : undefined);
      return c.json({
        success: true,
        ...result,
      });
    } catch (error) {
      const handle = error as { operation_id?: string; root_session_id?: string; plan_fingerprint?: string };
      return c.json({ success: false, error: error instanceof Error ? error.message : String(error),
        operation_id: handle.operation_id, root_session_id: handle.root_session_id, plan_fingerprint: handle.plan_fingerprint }, 500);
    }
  });

  /** @rpc sessions.interactions */
  app.get("/api/sdk/sessions/:session_id/interactions", async (c) => {
    try {
      const session = await control(
        String(c.req.param("session_id") || "").trim(),
        c.req.query("type"),
      );
      return c.json({ success: true, interactions: await session.interactions() });
    } catch (error) {
      return c.json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500);
    }
  });

  /** @rpc sessions.status */
  app.get("/api/sdk/sessions/:session_id/status", async (c) => {
    try {
      const session = await control(
        String(c.req.param("session_id") || "").trim(),
        c.req.query("type"),
      );
      return c.json({ success: true, status: await session.status() });
    } catch (error) {
      return c.json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500);
    }
  });

  /** @rpc sessions.retry_model_step */
  app.post("/api/sdk/sessions/:session_id/retry-model-step", async (c) => {
    try {
      const body: unknown = await c.req.json().catch(() => null);
      if (!body || typeof body !== "object" || !("message_id" in body) || !("error_part_id" in body)
        || typeof body.message_id !== "string" || !body.message_id.trim()
        || typeof body.error_part_id !== "string" || !body.error_part_id.trim()) {
        return c.json({ success: false, error: "Current message_id and error_part_id are required" }, 400);
      }
      const session = await control(String(c.req.param("session_id") || "").trim(), c.req.query("type"));
      const result = await session.retry_model_step({ message_id: body.message_id, error_part_id: body.error_part_id });
      return c.json({ success: true, result });
    } catch (error) {
      return c.json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500);
    }
  });

  /** @rpc sessions.respond */
  app.post("/api/sdk/sessions/:session_id/respond", async (c) => {
    try {
      const id = String(c.req.param('session_id') || '').trim();
      const type = c.req.query('type');
      const body = await c.req.json().catch(() => null) as Partial<RespondSessionInteractionInput> | null;
      const interaction_id = String(body?.interaction_id || "").trim();
      if (!interaction_id) {
        return c.json({ success: false, error: "interaction_id is required" }, 400);
      }
      if (!body?.response || typeof body.response !== "object") {
        return c.json({ success: false, error: "response is required" }, 400);
      }
      const { expected_turn_id, expected_request, response } = body;
      if (!owner) {
        const session = await get_session(id, type);
        const result = await session.respond({ interaction_id, response, expected_turn_id, expected_request });
        return c.json({ success: true, result });
      }
      const answer = { interaction_id, response, expected_turn_id, expected_request };
      if (!has_session_answer_identity(answer)) {
        return c.json({ success: false, error: 'Original Turn and request snapshot required' }, 400);
      }
      const session = await control(id, type);
      const result = await session.respond(answer);
      return c.json({ success: true, result });
    } catch (error) {
      return c.json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500);
    }
  });

  /** @rpc archives.list */
  app.get("/api/sdk/archived-sessions", async (c) => {
    try {
      const input: AgentArchiveSessionsInput = {
        type: get_type(c.req.query("type")),
        ...(c.req.query("kind") ? { kind: c.req.query("kind") } : {}),
        ...(c.req.query("limit") ? { limit: Number(c.req.query("limit")) } : {}),
        ...(c.req.query("cursor") ? { cursor: c.req.query("cursor") } : {}),
        ...(c.req.query("query") ? { query: c.req.query("query") } : {}),
      };
      const page = await sessions.archived({
        ...await scope(c.req.raw),
        ...input,
        ...(workspace ? { workspace_id: workspace.id } : {}),
      });
      return c.json({
        success: true,
        page,
        sessions: page.items,
      });
    } catch (error) {
      return c.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500,
      );
    }
  });

  /** @rpc archives.clear */
  app.delete("/api/sdk/archived-sessions", async (c) => {
    try {
      if (allowed_projects) return c.json({ success: false, error: 'Bulk archive removal unavailable' }, 403);
      const result = await sessions.clean_archive();
      return c.json({
        success: true,
        removed_session_ids: result.removed_session_ids,
      });
    } catch (error) {
      return c.json(
        {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        },
        500,
      );
    }
  });
}
