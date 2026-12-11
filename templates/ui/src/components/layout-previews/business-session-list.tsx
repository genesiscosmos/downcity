/** 业务 Session 列表演示：局部 pin、内容时间与名称标记；示例状态不写入主资源偏好。 */
import { useState } from "react";
import { SidebarExampleActions } from "./sidebar-example-actions";
import { Menu, Button, SidebarItem } from "@downcity/ui";
import { MessageCircle, MoreHorizontal, Pin, PinOff } from "lucide-react";

/** 一条演示业务 Session 的稳定内容。 */
export interface BusinessSessionSample {
  /** 当前业务列表内的永久身份，避免不同目录互相置顶。 */ id: string;
  /** 当前 Session 的可读名称。 */ title: string;
  /** 已提交内容活动时间；点击和 pin 操作不更新它。 */ activity: number;
  /** 主行已经加载的后代数量，只作非交互展示。 */ child_count?: number;
}

/** 直接消费 SDK 名称标记和补充槽，局部数组只记录 pin 集合。 */
export function BusinessSessionList({ entries, selected, on_select, locale = "en" }: {
  /** 当前目录可展示的 Session；不包含外部 Power 业务条目。 */ entries: readonly BusinessSessionSample[];
  /** 当前主视图已经选择的 Session。 */ selected: string;
  /** 宿主提交页面选择并负责 Work 历史。 */ on_select(entry: BusinessSessionSample): void;
  /** 菜单与置顶语义的界面语言。 */ locale?: "en" | "zh";
}) {
  const [pins, set_pins] = useState<string[]>([]);
  const is_zh = locale === "zh";
  const rows = [...entries].sort((left, right) => Number(pins.includes(right.id)) - Number(pins.includes(left.id))
    || right.activity - left.activity || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return <>{rows.map(entry => {
    const pinned = pins.includes(entry.id);
    return <SidebarExampleActions key={entry.id} trigger={<Button size="icon" aria-label={is_zh ? `${entry.title} 操作` : `${entry.title} actions`}><MoreHorizontal /></Button>}
      render_target={menu => <SidebarItem variant="default" title={entry.title} pinned={pinned} pinned_label={is_zh ? "已置顶" : "Pinned"}
        leading={<MessageCircle />} menu={menu} active={selected === entry.id} on_select={() => on_select(entry)}
        title_suffix={entry.child_count ? <span className="dc-count rounded-chip px-1.5 py-0.5 text-2xs tabular-nums" aria-label={is_zh ? `${entry.child_count} 个后代会话` : `${entry.child_count} descendant Sessions`}>{entry.child_count}</span> : undefined} />}>
      <Menu.Item onClick={() => set_pins(current => current.includes(entry.id) ? current.filter(id => id !== entry.id) : [...current, entry.id])}>
        {pinned ? <PinOff /> : <Pin />}{is_zh ? pinned ? "取消置顶" : "置顶" : pinned ? "Unpin" : "Pin to top"}
      </Menu.Item>
    </SidebarExampleActions>;
  })}</>;
}
