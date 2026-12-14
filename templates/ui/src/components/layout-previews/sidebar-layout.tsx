/** One resource index for projects, conversations and applications. */
import { useState } from "react";
import { Avatar, AvatarFallback, Badge, Button, color, Input, MainView, MainViewBody, MainViewHeader, Menu, SidebarItem, SidebarLayout } from "@downcity/ui";
import { BookOpen, Pin, PinOff, Plus, Filter, Folder, MessageCircle, Settings, Users } from "lucide-react";

export default function sidebar_layout_preview() {
  const zh = false;
  const [query, set_query] = useState("");
  const [filter, set_filter] = useState("");
  const [selected, set_selected] = useState("ada");
  const [section, set_section] = useState("");
  const [pins, set_pins] = useState(["review"]);
  const project_color = color("project");
  const [items, set_items] = useState([
    { id: "ada", kind: "Agent", name: "Ada Lovelace", icon: MessageCircle },
    { id: "review", kind: "Session", name: zh ? "设计评审" : "Design review", icon: MessageCircle },
    { id: "project", kind: "Workspace", name: "Downcity", icon: Folder },
    { id: "team", kind: "Group", name: zh ? "产品组" : "Product team", icon: Users },
    { id: "plan", kind: "Session", name: zh ? "发布计划" : "Release plan", icon: MessageCircle },
    { id: "memory", kind: "Power", name: "Memory", icon: BookOpen },
  ]);
  const sections = zh ? ["账户", "外观", "聊天"] : ["Account", "Appearance", "Chat"];
  const current = items.find(item => item.id === selected)!;
  const visible = items.filter(item => (!filter || item.kind === filter) && item.name.toLowerCase().includes(query.toLowerCase().trim()))
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)));
  const sidebar = <SidebarLayout mode="hidden" body_scroll={false} header_inset={"0px"}
    header={!section && <div className="flex items-center gap-1 px-2 pb-2">
      <Input type="search" className="min-w-0 flex-1" placeholder={zh ? "搜索" : "Search"} value={query} onChange={event => set_query(event.target.value)} />
      <Menu><Menu.Trigger asChild><Button size="icon" aria-label={zh ? "筛选" : "Filter"}><Filter /></Button></Menu.Trigger>
        <Menu.Content align="end">
          <Menu.RadioGroup aria-label={zh ? "资源类型" : "Resource type"} value={filter} onValueChange={set_filter}>
            {["", "Agent", "Group", "Workspace", "Session", "Power"].map(kind =>
              <Menu.RadioItem key={kind} value={kind} closeOnClick={false}>{kind || (zh ? "全部类型" : "All types")}</Menu.RadioItem>)}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu>
      <Menu><Menu.Trigger asChild><Button size="icon" aria-label={zh ? "创建" : "Create"}><Plus /></Button></Menu.Trigger>
        <Menu.Content align="end">{["Agent", "Group", "Workspace", "Power"].map(kind => <Menu.Item key={kind} onClick={() => {
          const example = items.find(item => item.kind === kind)!;
          const id = `example-${items.length}`;
          set_items([{ ...example, id, name: `${kind} ${items.length + 1}` }, ...items]);
          set_selected(id);
          set_query("");
          set_filter("");
        }}>{zh ? "新增" : "New"} {kind}</Menu.Item>)}</Menu.Content>
      </Menu>
    </div>}
    header_actions={<Button size="icon" aria-pressed={Boolean(section)} aria-label={zh ? "设置" : "Settings"} title={zh ? "设置" : "Settings"}
      onClick={() => set_section(section ? "" : sections[0]!)}><Settings /></Button>}>
    {section ? <div className="min-h-0 overflow-y-auto ps-2 pe-[calc(0.5rem-var(--ui-scrollbar-size))] [scrollbar-gutter:stable]">
      {sections.map(name => <SidebarItem key={name} variant="default" active={section === name} title={name} on_select={() => set_section(name)} />)}
    </div> : <div className="min-h-0 space-y-0.5 overflow-x-hidden overflow-y-auto ps-2 pe-[calc(0.5rem-var(--ui-scrollbar-size))] [scrollbar-gutter:stable]">
      {visible.map(item => {
        const pinned = pins.includes(item.id);
        return <SidebarItem key={item.id} variant="agent" title={item.name} pinned={pinned}
          leading_shape={item.kind === "Session" ? "circle" : "avatar"}
          leading={item.kind === "Workspace" ? <Avatar className="rounded-[0.625rem]">
            <AvatarFallback style={color(item.id).tile}><Folder fill="currentColor" className="size-4" /></AvatarFallback>
          </Avatar> : <item.icon className={item.kind === "Session" ? "size-4" : undefined} />}
          description={item.kind === "Session" ? <Badge size="sm" style={project_color.tag}>Downcity</Badge> : item.kind}
          active={item.id === selected} on_select={() => set_selected(item.id)}
          menu={<Button size="icon" aria-label={pinned ? (zh ? "取消置顶" : "Unpin") : (zh ? "置顶" : "Pin")}
            onClick={() => set_pins(pinned ? pins.filter(id => id !== item.id) : [...pins, item.id])}>{pinned ? <PinOff /> : <Pin />}</Button>} />;
      })}
    </div>}
  </SidebarLayout>;
  const page = <MainView><MainViewHeader title={section || current.name} /><MainViewBody>
    <div className="p-4 text-xs">{section || (selected === "project" ? items.filter(item => item.kind === "Session").map(item =>
      <SidebarItem key={item.id} variant="default" title={item.name} on_select={() => set_selected(item.id)} />) : current.kind)}</div>
  </MainViewBody></MainView>;
  return <div className="grid h-96 w-full grid-cols-[minmax(0,15rem)_minmax(0,1fr)] overflow-hidden rounded-lg border border-line">{sidebar}{page}</div>;
}
