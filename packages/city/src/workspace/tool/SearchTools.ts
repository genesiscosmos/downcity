/**
 * Workspace 项目搜索工具。
 *
 * 关键点（中文）
 * - 模型通过独立的 `grep` / `find` 工具搜索内容和发现文件。
 * - 工具只负责 schema、abort signal 与 action 转发，搜索语义由运行时实现。
 */

import { workspace_tool_summary } from "./ToolSummary.js";
import {
  define_agent_tool,
  type ToolCallContext,
} from "@downcity/type";
import type { WorkspaceToolActionResult } from "@downcity/type/workspace";
import type {
  FindToolInput,
  FindToolResult,
  GrepToolInput,
  GrepToolResult,
  SearchToolRunner,
  SearchToolSet,
} from "@downcity/type/workspace";
import {
  find_tool_input_schema,
  grep_tool_input_schema,
} from "@/workspace/tool/SearchToolSchemas.js";

/** 创建 Workspace 持有的结构化搜索工具。 */
export function create_search_tools(runner: SearchToolRunner): SearchToolSet {
  const grep = define_agent_tool<GrepToolInput, WorkspaceToolActionResult<GrepToolResult>>({
    summarize: workspace_tool_summary,
    description:
      "Search project file contents with ripgrep instead of running rg through the shell. Returns structured file, line, column, and matched text data; respects ignore files by default.",
    input_schema: grep_tool_input_schema,
    execute: async (
      input: GrepToolInput,
      options: ToolCallContext,
    ): Promise<WorkspaceToolActionResult<GrepToolResult>> => {
      const output = await runner.run_search_action({
        action: "grep",
        input,
        abort_signal: options.abort_signal,
      }) as GrepToolResult;
      return { output, messages: [] };
    },
  });

  const find = define_agent_tool<FindToolInput, WorkspaceToolActionResult<FindToolResult>>({
    summarize: workspace_tool_summary,
    description:
      "Find project files with a POSIX glob pattern instead of running shell find. Respects .gitignore, includes dotfiles, and does not follow symbolic links.",
    input_schema: find_tool_input_schema,
    execute: async (
      input: FindToolInput,
      options: ToolCallContext,
    ): Promise<WorkspaceToolActionResult<FindToolResult>> => {
      const output = await runner.run_search_action({
        action: "find",
        input,
        abort_signal: options.abort_signal,
      }) as FindToolResult;
      return { output, messages: [] };
    },
  });

  return { grep, find };
}
