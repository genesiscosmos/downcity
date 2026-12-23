/** 技能按需搜索、读取。 */
import { type PowerDefinition, create_action } from "@downcity/city/power";
import type {
  PowerActions,
  PowerContext,
  PowerJsonObject,
  PowerLifecycleContext,
} from "@downcity/city/power";
import type { PowerActionResult } from "@downcity/city/power";
import { z } from "zod";
import type {
  SkillPowerListPayload,
  SkillPowerLookupPayload,
  SkillPowerOptions,
  ResolvedSkillPowerOptions,
  SkillPowerScope,
} from "@/skill/types/SkillPower.js";
import { SKILL_POWER_ACTIONS } from "@/skill/types/SkillPower.js";
import { resolveSkillPowerOptions } from "@/skill/Config.js";
import { listSkills, lookupSkill } from "@/skill/Action.js";
import { create_skill_root_context } from "@/skill/runtime/AgentRoot.js";
import { SKILL_POWER_PROMPT } from "@/skill/SkillPromptAssets.js";
import { register_skill_power_host_actions } from "@/skill/host/SkillPowerHostActions.js";

/** 读取一个可选的作用域参数。 */
function read_scope(value: unknown): SkillPowerScope {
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

/** 构造 Skill Power 的完整动作集合。 */
function create_skill_power_actions(input: {
  options: ResolvedSkillPowerOptions;
}): PowerActions {
  const options = input.options;

  return {
    [SKILL_POWER_ACTIONS.list]: create_action({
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
        map_input({ args }): SkillPowerListPayload {
          return { ...(args[0] ? { scope: read_scope(args[0]) } : {}), ...(args[1] ? { query: args.slice(1).join(" ") } : {}) };
        },
      },
      api: { method: "GET" },
      execute(params): PowerActionResult<PowerJsonObject> {
        const payload = params.input as SkillPowerListPayload;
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
          }) as unknown as PowerJsonObject,
        };
      },
    }),
    [SKILL_POWER_ACTIONS.lookup]: create_action({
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
        map_input({ args }): SkillPowerLookupPayload {
          const name = String(args[0] || "").trim();
          if (!name) throw new Error("Missing name");
          return { name, ...(args[1] ? { scope: read_scope(args[1]) } : {}) };
        },
      },
      api: {
        method: "POST",
        async map_input(context): Promise<SkillPowerLookupPayload> {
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
      async execute(params): Promise<PowerActionResult<PowerJsonObject>> {
        const payload = params.input as SkillPowerLookupPayload;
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
          } as unknown as PowerJsonObject,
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
 * SkillsPower：共享技能发现与读取。
 */
export class SkillsPower implements PowerDefinition {
  /** Power 稳定名称，即模型侧工具名。 */
  readonly name = "skills";

  /** Power 用户可见标题。 */
  readonly title = "Skills";
  /** 当前 Power 的中英文展示标题，宿主按界面语言选择。 */
  readonly title_locales = { zh: "技能", en: "Skills" };

  /** Power 用途说明。 */
  readonly description =
    "Searches and reads shared skills on demand.";

  /** 构造期解析后的选项。 */
  private readonly options: ResolvedSkillPowerOptions;
  /** 保留构造期过滤条件，重新初始化时不重复追加配置。 */
  private readonly defaults: ResolvedSkillPowerOptions;

  /** 当前 power 的完整动作集合。 */
  readonly actions: PowerActions;

  constructor(options: SkillPowerOptions = {}) {
    this.defaults = resolveSkillPowerOptions(options);
    this.options = resolveSkillPowerOptions(options);
    this.actions = create_skill_power_actions({
      options: this.options,
    });
  }

  /** 静态引导不得扫描磁盘或注入技能清单。 */
  async system(_context: PowerContext): Promise<string> {
    return SKILL_POWER_PROMPT;
  }

  /** 只注册技能目录与读取，不初始化其他能力。 */
  async initialize(context: PowerLifecycleContext): Promise<void> {
    context.abort_signal.throwIfAborted();
    const ignore = z.array(z.string()).default([]).parse(context.config.get().ignore);
    this.options.ignore = [...this.defaults.ignore, ...ignore];
    register_skill_power_host_actions(context, {
      data_root_path: context.data_root_path,
      options: this.options,
    });
  }
}
