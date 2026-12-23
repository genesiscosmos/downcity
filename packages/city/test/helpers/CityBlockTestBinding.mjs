/**
 * Agent 集成测试使用的 City Block 注册辅助函数。
 *
 * 测试通过真实 City 注册协议装配 Block，避免重新引入已删除的 raw Block 兼容入口。
 */


/** 把一个测试 Block 实例包装成 City 可解释的统一注册。 */
export function create_block_registration(block) {
  return {
    readme: import.meta.filename,
    has_config: false,
    has_mainview: false,
    block,
  };
}

/** 合并测试输入中的生命周期方法，使用真实的模块声明。 */
export function create_test_block(definition) {
  const { lifecycle, ...fields } = definition;
  return { ...fields, ...lifecycle };
}

/**
 * 向 City 登记测试 Block，并等待初始化完成。
 *
 * 关键点（中文）：City 不再提供全局就绪屏障，注册是异步的；调用方必须 await
 * 本函数，否则后续调用会看到未注册的 Block。
 */
export async function add_test_block(city, block) {
  await city.blocks.add(create_block_registration(block));
  return block;
}


/** 创建内部 Registry 单元测试使用的完整 BlockContext。 */
export function create_test_block_context(options = {}) {
  const workspace_path = options.workspace_path || process.cwd();
  const data_path = options.data_path || workspace_path;
  const session_runtime = (session_id, origin_type = "work") => ({
    id: session_id,
    origin: { type: origin_type },
    prompt: async () => ({
      id: "test_turn",
      result: null,
      finished: Promise.resolve({ turn_id: "test_turn", text: "", success: true }),
    }),
    stop: async () => ({}),
    subscribe: () => () => {},
    context: async () => ({ messages: [] }),
    append_agent_message: async () => {},
  });
  const blocks = {
    get: () => null,
    snapshots: () => [],
    run_action: async () => ({ success: false, error: "not available" }),
    pipeline: async (_point_name, value) => value,
    effect: async () => {},
  };
  return {
    city: {
      ...(options.downtown ? { downtown: options.downtown } : {}),
      blocks,
    },
    agent: {
      id: options.agent_id || "test_agent",
      name: options.agent_id || "test_agent",
      description: "",
      instructions: [],
      sessions: {
        create: async () => session_runtime("created_session"),
        get: async (session_id, origin_type) => session_runtime(session_id, origin_type),
        runtime: session_runtime,
        remove: async () => false,
      },
    },
    workspace: {
      id: options.workspace_id || "test_workspace",
      path: workspace_path,
      files: options.files || {},
      env: {},
    },
    config: {},
    storage: { path: data_path, files: options.data_files || {} },
    logger: {
      log: async () => {},
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    abort_signal: new AbortController().signal,
  };
}
