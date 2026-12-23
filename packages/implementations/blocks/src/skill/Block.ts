/** 技能按需搜索、读取。 */
import { type BlockDefinition, create_action } from "@downcity/city/block";
import type {
  BlockActions,
  BlockContext,
  BlockJsonObject,
  BlockLifecycleContext,
} from "@downcity/city/block";
import type { BlockActionResult } from "@downcity/city/block";
import { z } from "zod";
import type {
  SkillBlockListPayload,
  SkillBlockLookupPayload,
  SkillBlockOptions,
  ResolvedSkillBlockOptions,
  SkillBlockScope,
} from "@/skill/types/SkillBlock.js";
import { SKILL_BLOCK_ACTIONS } from "@/skill/types/SkillBlock.js";
import { resolveSkillBlockOptions } from "@/skill/Config.js";
import { listSkills, lookupSkill } from "@/skill/Action.js";
import { create_skill_root_context } from "@/skill/runtime/AgentRoot.js";
import { SKILL_BLOCK_PROMPT } from "@/skill/SkillPromptAssets.js";
import { register_skill_block_host_actions } from "@/skill/host/SkillBlockHostActions.js";

/** 读取一个可选的作用域参数。 */
function read_scope(value: unknown): SkillBlockScope {
  if (value === undefined) return "all";
  if (value === "project" || value === "home" || value === "all" || value === "city") return value;
  throw new Error("Invalid skill scope");
}

/** 作用域参数的 JSON Schema。 */
const scope_json_schema = {
  type: "string",
  enum: ["city", "project", "home", "all"],
  description:
    "Default all: City skills, current project, then home. First matching id wins.",
};

/** 构造 Skill Block 的完整动作集合。 */
function create_skill_block_actions(input: {
  options: ResolvedSkillBlockOptions;
}): BlockActions {
  const options = input.options;

  return {
    [SKILL_BLOCK_ACTIONS.list]: create_action({
      description: "Search shared skill metadata by optional query.",
      returns: "skills(id, name, description, source, is_link, link_target, allowed_tools)",
      access: "read",
      input_schema: {
        zod: z.object({ scope: z.string().optional(), query: z.string().trim().max(256).optional() }).strict(),
        json_schema: {
          type: "object",
          properties: { scope: scope_json_schema, query: { type: "string", maxLength: 256 } },
        },
      },
      examples: [
        { title: "List shared skills", payload: {} },
        { title: "List project skills", payload: { scope: "project" } },
      ],
      command: {
        description: "Search shared skill metadata by optional query.",
        map_input({ args }): SkillBlockListPayload {
          return { ...(args[0] ? { scope: read_scope(args[0]) } : {}), ...(args[1] ? { query: args.slice(1).join(" ") } : {}) };
        },
      },
      api: { method: "GET" },
      execute(params): BlockActionResult<BlockJsonObject> {
        const payload = params.input as SkillBlockListPayload;
        return {
          success: true,
          data: listSkills({
            query: payload.query,
            scope: read_scope(payload.scope),
            context: create_skill_root_context({
              data_root_path: params.context.data_root_path,
              workspace_path: params.context.workspace?.path,
            }),
            options,
          }) as unknown as BlockJsonObject,
        };
      },
    }),
    [SKILL_BLOCK_ACTIONS.lookup]: create_action({
      description: "Read skill content (SKILL.md).",
      returns: "skill(name, description, path) plus the SKILL.md body injected as a context message.",
      access: "read",
      input_schema: {
        zod: z.object({ name: z.string().trim().min(1), scope: z.string().optional() }),
        json_schema: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string", description: "Skill name or directory id." },
            scope: scope_json_schema,
          },
        },
      },
      examples: [
        { title: "Read a skill", payload: { name: "web-access" } },
      ],
      command: {
        description: "Read skill content (SKILL.md).",
        configure(command) {
          command.argument("<name>");
          command.argument("[scope]");
        },
        map_input({ args }): SkillBlockLookupPayload {
          const name = String(args[0] || "").trim();
          if (!name) throw new Error("Missing name");
          return { name, ...(args[1] ? { scope: read_scope(args[1]) } : {}) };
        },
      },
      api: {
        method: "POST",
        async map_input(context): Promise<SkillBlockLookupPayload> {
          const body = await context.req.json();
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new Error("Invalid JSON body");
          }
          const record = body as Record<string, unknown>;
          const name = String(record.name || "").trim();
          if (!name) throw new Error("Missing name");
          return { name, ...(record.scope ? { scope: read_scope(record.scope) } : {}) };
        },
      },
      async execute(params): Promise<BlockActionResult<BlockJsonObject>> {
        const payload = params.input as SkillBlockLookupPayload;
        const result = await lookupSkill({
          scope: read_scope(payload.scope),
          context: create_skill_root_context({
            data_root_path: params.context.data_root_path,
            workspace_path: params.context.workspace?.path,
          }),
          options,
          request: { name: payload.name },
        });
        if (!result.success || !result.skill || !result.content) {
          return {
            success: false,
            error: result.error || "skill lookup failed",
          };
        }

        const skill = result.skill;
        return {
          success: true,
          message: `Loaded skill "${skill.name}". Its content is injected as a context message for this turn.`,
          data: {
            success: true,
            skill,
          } as unknown as BlockJsonObject,
          messages: [
            {
              role: "user",
              parts: [
                {
                  type: "context",
                  tag: "skill",
                  context: [
                    `name: ${skill.name}`,
                    `id: ${skill.id}`,
                    `path: ${skill.skill_md_path}`,
                    "",
                    result.content,
                  ].join("\n"),
                },
              ],
            },
          ],
        };
      },
    }),
  };
}

/**
 * SkillsBlock：共享技能发现与读取。
 */
export class SkillsBlock implements BlockDefinition {
  /** Block 稳定名称，即模型侧工具名。 */
  readonly name = "skills";

  /** Block 用户可见标题。 */
  readonly title = "Skills";
  /** 当前 Block 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "技能", en: "Skills" };

  /** Block 用途说明。 */
  readonly description =
    "Searches and reads shared skills on demand.";

  /** 构造期解析后的选项。 */
  private readonly options: ResolvedSkillBlockOptions;
  /** 保留构造期过滤条件，重新初始化时不重复追加配置。 */
  private readonly defaults: ResolvedSkillBlockOptions;

  /** 当前 block 的完整动作集合。 */
  readonly actions: BlockActions;

  constructor(options: SkillBlockOptions = {}) {
    this.defaults = resolveSkillBlockOptions(options);
    this.options = resolveSkillBlockOptions(options);
    this.actions = create_skill_block_actions({
      options: this.options,
    });
  }

  /** 静态引导不得扫描磁盘或注入技能清单。 */
  async system(_context: BlockContext): Promise<string> {
    return SKILL_BLOCK_PROMPT;
  }

  /** 只注册技能目录与读取，不初始化其他能力。 */
  async initialize(context: BlockLifecycleContext): Promise<void> {
    context.abort_signal.throwIfAborted();
    const ignore = z.array(z.string()).default([]).parse(context.config.get().ignore);
    this.options.ignore = [...this.defaults.ignore, ...ignore];
    register_skill_block_host_actions(context, {
      data_root_path: context.data_root_path,
      options: this.options,
    });
  }
}
