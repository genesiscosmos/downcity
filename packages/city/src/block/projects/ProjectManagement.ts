/** 自建 City 与本机管理通道共享工程契约。Agent 经 ProjectActions 核对 Session 和审批。 */
import { z } from "zod";
import type { BlockProjects } from "./BlockProjects.js";
import { project_id, project_schema, project_version, version } from "./BlockProject.js";

import { fixtures } from "./ProjectResources.js";
const preview = z.strictObject({ fixtures, project: project_schema, inputs: z.record(z.string(), z.json()).default({}), samples: z.record(z.string(), z.json()).default({}) });
const inspect = z.strictObject({ id: project_id, version: version.optional(), offset: z.int().nonnegative().default(0) });
const install = z.strictObject({ project: project_schema, approved_version: version });
const change = z.strictObject({ id: project_id, expected_version: version, affected_rules: z.int().nonnegative() });
const update = install.extend(change.omit({ id: true }).shape);
const enable = z.strictObject({ id: project_id, approved_version: version });

/** 本机管理通道的能力白名单。 */
export const project_methods = ["preview", "inspect", "install", "update", "disable", "enable", "remove"] as const;
/** 可转发的管理操作。 */
type ProjectMethod = typeof project_methods[number];

/** 管理端显式批准版本和引用数量，不暴露其他主体的规则名称。 */
function project_management(projects: BlockProjects, check: () => void) {
  async function count(id: string, revision: string) {
    const impact = await projects.dependents(id, revision, "", "");
    return impact.hooks.length + impact.other_count;
  }
  async function confirm(id: string, revision: string, affected: number) {
    if (await count(id, revision) !== affected) throw new Error("project_impact_changed");
  }
  async function withdraw(input: z.input<typeof change>, remove: boolean) {
    const { id, expected_version, affected_rules } = change.parse(input);
    await confirm(id, expected_version, affected_rules);
    return projects.withdraw(id, expected_version, remove, check);
  }
  return {
    async preview(input: z.input<typeof preview>) {
      const args = preview.parse(input);
      return projects.preview(args.project, args.inputs, args.samples, "city-owner", AbortSignal.timeout(125000), check, args.fixtures);
    },
    async inspect(input: z.input<typeof inspect>) {
      const { id, version, offset } = inspect.parse(input);
      const history = await projects.list(id, version, offset, true);
      const revision = version ?? history.entries[0]?.active_version ?? history.entries[0]?.disabled_version;
      return { ...history, affected_rules: revision ? await count(id, revision) : 0 };
    },
    async install(input: z.input<typeof install>) {
      const { project, approved_version } = install.parse(input);
      if (project_version(project) !== approved_version) throw new Error("project_approval_mismatch");
      return projects.install(project, check);
    },
    async update(input: z.input<typeof update>) {
      const { project, approved_version, expected_version, affected_rules } = update.parse(input);
      if (project_version(project) !== approved_version) throw new Error("project_approval_mismatch");
      await confirm(project.name, expected_version, affected_rules);
      return projects.update(project, expected_version, check);
    },
    async enable(input: z.input<typeof enable>) {
      const { id, approved_version } = enable.parse(input);
      return projects.enable(id, approved_version, check);
    },
    disable: (input: z.input<typeof change>) => withdraw(input, false),
    remove: (input: z.input<typeof change>) => withdraw(input, true),
  };
}

/** 客户端只转发一次，不自动重试写入。 */
export type ProjectManagement = ReturnType<typeof project_management>;
export function project_client(call: (method: ProjectMethod, input: Record<string, unknown>) => Promise<unknown>): ProjectManagement {
  function invoke<M extends ProjectMethod>(method: M, input: Parameters<ProjectManagement[M]>[0]) {
    return call(method, input) as ReturnType<ProjectManagement[M]>;
  }
  return {
    preview: input => invoke("preview", input), inspect: input => invoke("inspect", input),
    install: input => invoke("install", input), update: input => invoke("update", input),
    disable: input => invoke("disable", input), enable: input => invoke("enable", input),
    remove: input => invoke("remove", input),
  };
}

/** 每个操作在产生效果前通过各自的严格 schema 校验。 */
export function dispatch_project(projects: BlockProjects, method: string, input: Record<string, unknown>, check: () => void) {
  const key = project_methods.find(item => item === method);
  if (!key) throw new Error("project_method_unknown");
  check();
  const execute = project_management(projects, check)[key] as (value: unknown) => Promise<unknown>;
  return execute(input);
}
