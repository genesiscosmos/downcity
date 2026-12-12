/** SidebarLayout 组合预览：业务页在同一列替换资源列表，返回时保留主页面。 */
import { BusinessSessionList } from "./business-session-list";
import { SidebarExampleActions } from "./sidebar-example-actions";
import { useCallback, useRef, useState } from "react";
import { ChevronLeft, BookOpen, ClipboardCheck, Cloud, Folder, Folders, LayoutGrid, MessageCircle, MoreHorizontal, Pin, PinOff, Plus } from "lucide-react";
import { Menu, Avatar, AvatarFallback, SidebarLayout, SidebarItem, Button, Switch } from "@downcity/ui";

/** 资源身份固定；只有模拟内容提交改变活动时间。Power 无统一内容摘要时为零。 */
const resource_samples = [
  { id: "ada", kind: "agent", name: "Ada Lovelace", icon: MessageCircle, activity: 300 },
  { id: "team", kind: "group", name: "Product team", icon: MessageCircle, activity: 250 },
  { id: "downcity", kind: "work", name: "downcity", icon: Folder, activity: 200 },
  { id: "notes", kind: "work", name: "notes", icon: Cloud, activity: 100 },
  { id: "memory", kind: "power", name: "Memory", icon: BookOpen, activity: 0 },
  { id: "task", kind: "power", name: "Task", icon: ClipboardCheck, activity: 0 },
];

export default function sidebar_layout_preview() {
  const [directory_id, set_directory_id] = useState<string | null>(null);
  const root_scroll = useRef(0);
  const restore_root_scroll = useCallback((element: HTMLDivElement | null) => { if (element) element.scrollTop = root_scroll.current; }, []);
  const [selected_resource_id, set_selected_resource_id] = useState("ada");
  const [collect_works, set_collect_works] = useState(false);
  const [collect_powers, set_collect_powers] = useState(false);
  const [mainview, set_mainview] = useState("Ada Lovelace · Chat");
  const [document_count, set_document_count] = useState(4);
  const [work_history, set_work_history] = useState<Record<string, string>>({});
  const [guard_allowed, set_guard_allowed] = useState(true);
  const [agent_section, set_agent_section] = useState("Identity");
  const [work_activity, set_work_activity] = useState(200);
  const [resource_pins, set_resource_pins] = useState<string[]>([]);
  const resource_key = (item: typeof resource_samples[number]) => `${item.kind}:${item.id}`;
  const toggle_pin = (key: string) => set_resource_pins(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key]);
  const resources = resource_samples.map((item) => item.kind === "work" ? { ...item, activity: work_activity } : item)
    .sort((left, right) => Number(resource_pins.includes(resource_key(right))) - Number(resource_pins.includes(resource_key(left)))
      || right.activity - left.activity || Number(left.kind === "power") - Number(right.kind === "power") || resource_key(left).localeCompare(resource_key(right)));
  const works_collected = collect_works;
  const powers_collected = collect_powers;
  const directory = resources.find((item) => item.id === directory_id) ?? null;
  const business_entries = directory && directory.kind !== "power" ? Array.from({ length: directory.kind === "group" ? 1 : document_count }, (_, index) => ({
    id: `${directory.id}:session:${index}`, title: `${directory.name} · ${directory.kind === "group" ? "Chat" : "Session"} ${index + 1}`,
    activity: 100 - index, child_count: directory.kind === "work" && index === 0 ? 3 : undefined,
  })) : [];
  const collection = directory_id === "collection:works" ? "works" : directory_id === "collection:powers" ? "powers" : null;
  const has_directory = Boolean(directory || collection);
  const directory_title = collection === "works" ? "Works" : collection === "powers" ? "Powers" : directory?.name;
  const collection_members = resources.filter(item => item.kind === (collection === "works" ? "work" : "power"));
  const change_collection = (kind: "works" | "powers", enabled: boolean) => {
    if (!guard_allowed) return;
    if (kind === "works") set_collect_works(enabled); else set_collect_powers(enabled);
    const resource_kind = kind === "works" ? "work" : "power";
    if (enabled && directory?.kind === resource_kind) set_directory_id(`collection:${kind}`);
    if (!enabled && collection === kind) {
      const selected = resources.find(item => item.id === selected_resource_id && item.kind === resource_kind);
      set_directory_id(selected?.id ?? null);
    }
  };
  const is_chat = (item: typeof resources[number]) => item.kind === "agent" || item.kind === "group";
  const close_directory = () => { if (guard_allowed) set_directory_id(null); };
  const open_panel = (item: typeof resources[number]) => {
    if (!guard_allowed) return;
    set_directory_id(item.id);
  };
  const open_resource = (item: typeof resources[number]) => {
    if (!guard_allowed) return;
    set_selected_resource_id(item.id);
    if (is_chat(item)) { set_mainview(`${item.name} · Chat`); return; }
    set_directory_id(item.kind === "work" && works_collected ? "collection:works" : item.kind === "power" && powers_collected ? "collection:powers" : item.id);
    if (item.kind === "power") set_mainview(item.name);
    else {
      const target = work_history[item.id] ?? (item.id === "notes" ? `${item.name} · Workspace` : `${item.name} · Session 1`);
      set_mainview(target);
      if (item.id !== "notes") set_work_history(current => ({ ...current, [item.id]: target }));
    }
  };
  const resource_row = (item: typeof resources[number]) => <SidebarExampleActions key={resource_key(item)}
    trigger={<Button size="icon" aria-label={`${item.name} actions`}><MoreHorizontal /></Button>}
    render_target={menu => <SidebarItem variant="agent" menu={menu}
    pinned={resource_pins.includes(resource_key(item))} pinned_label="Pinned" title={item.name} description={is_chat(item) ? "Chat" : item.kind === "work" ? "Work" : "Power"}
    leading_shape={is_chat(item) ? "avatar" : "circle"}
    leading={is_chat(item) ? <Avatar className="size-8"><AvatarFallback>{item.kind === "agent" ? "A" : "P"}</AvatarFallback></Avatar> : <item.icon />}
    leading_action={is_chat(item) ? { label: `Open ${item.name} panel`, on_select: () => { open_resource(item); open_panel(item); } } : undefined}
    active={is_chat(item) && mainview === `${item.name} · Chat` || Boolean(collection && selected_resource_id === item.id)} on_select={() => open_resource(item)} />}>
    <Menu.Item onClick={() => toggle_pin(resource_key(item))}>{resource_pins.includes(resource_key(item)) ? <PinOff /> : <Pin />}{resource_pins.includes(resource_key(item)) ? "Unpin" : "Pin to top"}</Menu.Item>
  </SidebarExampleActions>;
  return (
    <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-xs"><Switch checked={collect_works} onCheckedChange={enabled => change_collection("works", enabled)} />Collect Works</label>
      <label className="flex items-center gap-2 text-xs"><Switch checked={collect_powers} onCheckedChange={enabled => change_collection("powers", enabled)} />Collect Powers</label>
    </div>
    <div className="flex h-64 w-72 overflow-hidden rounded-lg border border-line">
      <SidebarLayout mode="hidden"
        header_start={has_directory ? <div className="flex min-w-0 items-center gap-1"><Button size="icon" aria-label="Back" onClick={close_directory}><ChevronLeft /></Button><span className="truncate text-xs">{directory_title}</span></div> : undefined}
        header_actions={has_directory ? <Button size="icon" aria-label="Add directory item" onClick={() => { set_document_count(value => value + 1); set_mainview(`${directory_title} · New item`); }}><Plus /></Button> : !has_directory ? <Menu>
          <Menu.Trigger render={<Button size="icon" aria-label="Add resource"><Plus /></Button>} />
          <Menu.Content align="end" sideOffset={5}>
            <Menu.Item onClick={() => set_mainview("Create Agent")}><MessageCircle />New Agent</Menu.Item>
            <Menu.Item onClick={() => set_mainview("Create Work")}><Folder />New Work</Menu.Item>
            <Menu.Item onClick={() => set_mainview("Create Power")}><BookOpen />New Power</Menu.Item>
          </Menu.Content>
        </Menu> : undefined}
        header_inset="4.75rem" body_scroll={false}
      >
        {!has_directory ? <div key="resources" className="flex min-h-0 flex-1 flex-col">
          <div ref={restore_root_scroll} onScroll={(event) => { root_scroll.current = event.currentTarget.scrollTop; }}
            data-sidebar-scrollable="true" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1 pb-2">
          {resources.filter((item, index, items) => {
            const collected = item.kind === "work" && works_collected || item.kind === "power" && powers_collected;
            return !collected || items.findIndex(other => other.kind === item.kind) === index;
          }).map(item => {
            const collected = item.kind === "work" && works_collected ? "works" : item.kind === "power" && powers_collected ? "powers" : null;
            return collected ? <SidebarItem key={`collection:${collected}`} variant="agent"
              title={collected === "works" ? "Works" : "Powers"} leading_shape="circle" leading={collected === "works" ? <Folders /> : <LayoutGrid />}
              on_select={() => { if (guard_allowed) set_directory_id(`collection:${collected}`); }} />
              : resource_row(item);
          })}
          </div>

        </div> :
          <div key={directory_id} data-sidebar-scrollable="true" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1 pb-2">
          {collection ? collection_members.map(item => <div key={item.id}>
            {resource_row(item)}
            {collection === "works" && item.id !== "notes" ? [1, 2].map(index => {
              const name = `${item.name} · Session ${index}`;
              return <div key={name} className="pl-4"><SidebarItem variant="default" title={`Session ${index}`} active={mainview === name} on_select={() => {
                if (!guard_allowed) return;
                set_selected_resource_id(item.id); set_mainview(name);
                set_work_history(current => ({ ...current, [item.id]: name }));
              }} /></div>;
            }) : null}
          </div>) : !directory ? null
            : directory.kind === "agent" ? <div className="space-y-2 p-2">{["Identity", "Model", "Approval", "SOUL.md", "Powers"].map(label => <Button key={label} size="compact" aria-pressed={agent_section === label} onClick={() => set_agent_section(label)}>{label}</Button>)}<p className="text-xs text-muted-foreground">{agent_section}</p></div>
            : <>
              {directory.kind === "group" ? <div className="space-y-2 p-2"><p className="text-xs text-muted-foreground">Decision model</p><p className="text-xs">Chat Sessions</p></div> : null}
              {directory.id === "notes" ? <p className="p-2 text-xs text-muted-foreground">No Work Sessions</p> : directory.kind === "power" ? Array.from({ length: document_count }, (_, index) => {
                const name = `${directory.name} · Collection ${index + 1}`;
                return <SidebarItem key={name} variant="default" title={name} active={mainview === name} on_select={() => { if (guard_allowed) set_mainview(name); }} />;
              }) : <BusinessSessionList key={directory.id} entries={business_entries} selected={business_entries.find(entry => entry.title === mainview)?.id ?? ""} on_select={entry => {
                if (!guard_allowed) return;
                set_mainview(entry.title);
                if (directory.kind === "work") set_work_history(current => ({ ...current, [directory.id]: entry.title }));
              }} />}

            </>}
          </div>}
      </SidebarLayout>
    </div>
    <p className="text-xs text-muted-foreground">Mainview: {mainview}</p>
    <div className="flex flex-wrap gap-2"><Button size="compact" onClick={() => set_work_activity(value => Math.max(value, 300) + 1)}>Simulate Work content activity</Button>
    <Button size="compact" onClick={() => set_guard_allowed(value => !value)}>Navigation: {guard_allowed ? "allowed" : "blocked"}</Button></div>
    </div>
  );
}
