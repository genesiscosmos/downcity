/**
 * Agents 首页的创建草稿。只有名称必填；用户明确选择创建才提交一次。
 * 编辑时不写入 Agent 存储，选择模型时才读取目录。
 */
import { t } from "@/shared/CliLocale.js";
import { ManagedTuiRuntime } from "@/shared/tui/ManagedTuiRuntime.js";
import { ResourceClient } from "../../resources/ResourceClient.js";
import type { AgentCreateData } from "../../resources/ResourceResults.js";
import { listPlatformModelChoices, type PlatformModelChoice } from "../../runtime/city-model/ExecutionModelBinding.js";

/** 取消、目录为空或读取失败均保留原草稿；同名模型使用完整来源引用。 */
async function select_model(runtime: ManagedTuiRuntime, current?: PlatformModelChoice): Promise<PlatformModelChoice | undefined> {
  const title = t({ zh: "默认模型", en: "Default model" });
  let choices: PlatformModelChoice[];
  try {
    choices = await runtime.with_loading(t({ zh: "读取模型目录", en: "Loading models" }), () => listPlatformModelChoices());
  } catch (error) {
    await runtime.show_message("error", error instanceof Error ? error.message : String(error));
    return current;
  }
  if (!choices.length && !current) {
    await runtime.show_text(title, t({
      zh: "暂无对话模型。先保存 Agent，再从首页选择它，即可添加模型服务。",
      en: "No chat models yet. Save the Agent, then select it on the home screen to connect a service.",
    }));
    return;
  }
  const selected = await runtime.select({
    title,
    footer: t({ zh: "Enter 选择 · Esc 返回", en: "Enter Select · Esc Back" }),
    options: [
      ...choices.map((choice, index) => ({ label: choice.title, value: String(index), hint: choice.value.id })),
      { label: t({ zh: "稍后设置", en: "Set later" }), value: "later", hint: "" },
    ],
  });
  if (selected === undefined) return current;
  return selected === "later" ? undefined : choices[Number(selected)];
}

/** 创建成功返回实际分配的稳定 ID，取消则不写入。 */
export async function create_agent_tui(first_agent: boolean) {
  const title = t({ zh: "创建 Agent", en: "Create Agent" });
  const runtime = new ManagedTuiRuntime({ title: `Downcity · ${title}` });
  try {
    const name_title = t({ zh: "Agent 名称", en: "Agent name" });
    let name = (await runtime.text({ title: name_title }))?.trim();
    while (name === "") {
      name = (await runtime.text({ title: t({ zh: "请输入 Agent 名称", en: "Enter an Agent name" }) }))?.trim();
    }
    if (!name) return;
    let roles = "";
    let description = "";
    let model: PlatformModelChoice | undefined;
    const role_title = t({ zh: "角色", en: "Roles" });
    const description_title = t({ zh: "能力与职责", en: "Capabilities and responsibilities" });
    const model_title = t({ zh: "默认模型", en: "Default model" });
    const optional = t({ zh: "选填", en: "Optional" });
    const later = t({ zh: "稍后设置", en: "Set later" });
    let selected_value = first_agent ? "start" : "create";
    while (true) {
      const options = [
        ...(first_agent ? [{
          label: t({ zh: "创建并开始聊天", en: "Create and start chatting" }), value: "start",
        }] : []),
        { label: first_agent ? t({ zh: "仅创建 Agent", en: "Create only" }) : t({ zh: `创建「${name}」`, en: `Create “${name}”` }), value: "create" },
        { label: `${model_title} · ${model?.title ?? later}`, value: "model" },
        { label: `${role_title} · ${roles || optional}`, value: "roles" },
        { label: `${description_title} · ${description || optional}`, value: "description" },
        { label: t({ zh: "修改名称", en: "Edit name" }), value: "name" },
      ];
      const action = await runtime.select({
        title: first_agent ? `${title} · ${name}` : title,
        subtitle: first_agent ? t({ zh: "聊天无需项目。发送消息可能产生费用。", en: "No project needed. Messages may incur charges." }) : undefined,
        footer: t({ zh: "↑↓ 选择 · Enter 确认 · Esc 取消", en: "↑↓ Move · Enter Select · Esc Cancel" }),
        show_detail: false,
        options,
        initial_index: options.findIndex((option) => option.value === selected_value),
      });
      if (!action) return;
      // 编辑回来仍停在该字段，避免连续按 Enter 意外提交。
      selected_value = action;
      if (action === "create" || action === "start") {
        return await runtime.with_loading(title, async () => {
          const result = await new ResourceClient().call("agent.create", {
            name,
            role: roles.split(/[,，]/u).map((role) => role.trim()).filter(Boolean),
            description,
            ...(model ? { model: model.value } : {}),
          });
          const { agent_id, name: agent_name } = (result.data as AgentCreateData).agent;
          return { agent_id, agent_name, start_chat: action === "start" };
        });
      }
      if (action === "model") model = await select_model(runtime, model);
      if (action === "name") name = (await runtime.text({ title: name_title, placeholder: name }))?.trim() || name;
      if (action === "roles") {
        roles = (await runtime.text({
          title: t({ zh: "角色（用逗号分隔）", en: "Roles (comma-separated)" }),
          placeholder: roles,
        }))?.trim() ?? roles;
      }
      if (action === "description") {
        description = (await runtime.text({ title: description_title, placeholder: description }))?.trim() ?? description;
      }
    }
  } finally {
    runtime.close();
  }
}
