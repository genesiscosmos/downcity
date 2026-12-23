/**
 * Skill Block 资源浏览界面。
 */
import { useEffect, useState } from "react";
import type { BlockMainviewComponentProps, BlockViewComponentProps } from "@downcity/city/block/react";
import type { SkillPageSnapshot, SkillPageReadResult } from "@/skill/types/SkillPage.js";
import { collect_skills, find_skill_resource } from "./SkillResourceModel.js";
import { Skill_document } from "./SkillDocument.js";

/** 只浏览共享技能；正文由独立标签页读取。 */
export function skill_resource_mainview({ block, ui }: BlockMainviewComponentProps) {
  const { Page, List, ListSection, ListItem, EmptyState, Callout, LoadingState } = ui.components;
  const [snapshot, set_snapshot] = useState<SkillPageSnapshot>();
  const [skill_error, set_skill_error] = useState("");
  useEffect(() => {
    let disposed = false;
    void block.invoke<SkillPageSnapshot>("skills.snapshot").then((next) => {
      if (!disposed) { set_snapshot(next); set_skill_error(""); }
    }).catch((reason) => { if (!disposed) set_skill_error(error_message(reason)); });
    return () => { disposed = true; };
  }, [block, ui.revision]);
  const resources = collect_skills(snapshot);
  const select_resource = (resource_id: string, title: string) => ui.open_view({
    view_id: "skill_resource", resource_key: resource_id,
    title: title || resource_id, input: { resource_id },
  });
  return <Page><List>
    <ListSection spacing="comfortable">
        {!snapshot && !skill_error ? <LoadingState label="正在读取 Skills…" /> : null}
        {skill_error ? <Callout tone="danger">{skill_error}</Callout> : null}
        {resources.map((item) => <ListItem key={item.route_id} resource_kind="skill" label={item.name} description={item.description} on_select={() => select_resource(item.route_id, item.name)} />)}
        {snapshot && !resources.length ? <EmptyState size="compact" title="还没有 Skill" /> : null}
    </ListSection>
  </List></Page>;
}

/** 资源详情仅接受技能路由标识。 */
export function skill_resource_view(props: BlockViewComponentProps) {
  const resource_id = typeof props.input.resource_id === "string" ? props.input.resource_id : "";
  return <Skill_resource_detail key={resource_id} {...props} route_id={resource_id} />;
}

/** Individual Skill detail inputs. */
interface SkillResourceDetailProps extends Pick<BlockViewComponentProps, "block" | "ui"> {
  /** Source-owned Skill route selected in the resource list. */
  readonly route_id: string;
}

/** 展示技能正文和来源。 */
function Skill_resource_detail({ block, ui, route_id }: SkillResourceDetailProps) {
  const { Page, Toolbar, LoadingState, Callout, EmptyState } = ui.components;
  const [snapshot, set_snapshot] = useState<SkillPageSnapshot>();
  const [content, set_content] = useState("");
  const [error, set_error] = useState("");
  const [loading, set_loading] = useState(true);
  useEffect(() => {
    let disposed = false;
    set_loading(true);
    set_error("");
    set_content("");
    void (async () => {
      const next = await block.invoke<SkillPageSnapshot>("skills.snapshot");
      if (disposed) return;
      set_snapshot(next);
      const selected = find_skill_resource(next, route_id);
      if (!selected) return;
      const result = await block.invoke<SkillPageReadResult>("skills.read_shared", { skill_id: selected.skill_id });
      if (disposed) return;
      if (!result.success) throw new Error(result.error || "无法读取 Skill");
      set_content(result.content ?? "");
    })().catch((reason) => { if (!disposed) set_error(error_message(reason)); })
      .finally(() => { if (!disposed) set_loading(false); });
    return () => { disposed = true; };
  }, [block, route_id, ui.revision]);
  const item = find_skill_resource(snapshot, route_id);
  return <Page>
    {loading || !item || error ? <Toolbar title={item?.name ?? "Skill"} /> : null}
    {error ? <Callout tone="danger">{error}</Callout> : null}
    {loading ? <LoadingState label="正在读取 Skill…" /> : !item ? <EmptyState title="Skill 已不存在" /> : !error ? <Skill_document ui={ui} content={content} fallback_name={item.name} fallback_description={item.description}
      details={[
        { label: "来源", value: item.source_label },
        { label: "路径", value: item.source_path },
      ]} /> : null}
  </Page>;
}

/** 将网关异常转换为显示文案。 */
export function error_message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
