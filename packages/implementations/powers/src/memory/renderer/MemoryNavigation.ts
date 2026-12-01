/** Memory 主页面的分类与集合路由；稳定资源身份和集合位置分别保存，返回不重置筛选。 */
import type { PowerJsonObject } from "@downcity/city/power";

/** 侧栏只展示业务分类，不枚举记忆记录。 */
export const memory_categories = [
  { value: "agreement", label: "用户约定" },
  { value: "knowledge", label: "用户知识" },
  { value: "workspace", label: "项目知识" },
  { value: "jobs", label: "处理记录" },
  { value: "config", label: "设置" },
] as const;

/** 主页面有限分类。 */
export type MemoryCategory = typeof memory_categories[number]["value"];

/** 从宿主路由中读取有限分类，首次进入用户约定。 */
export function memory_category(route: PowerJsonObject): MemoryCategory {
  return memory_categories.find((item) => item.value === route.view)?.value ?? "agreement";
}

/** 任意 JSON 值仅在确为对象时作为阅读路由消费。 */
export function memory_route_object(value: unknown): PowerJsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as PowerJsonObject : {};
}

/** 读取一个分类的浏览位置，不将记录或草稿写进集合参数。 */
export function memory_collection_route(route: PowerJsonObject): PowerJsonObject {
  return memory_route_object(memory_route_object(route.collections)[memory_category(route)]);
}

/** 更新当前分类的分页、排序或项目，其他分类的位置保持不变。 */
export function update_memory_collection(route: PowerJsonObject, patch: PowerJsonObject): PowerJsonObject {
  return { ...route, collections: { ...memory_route_object(route.collections), [memory_category(route)]: { ...memory_collection_route(route), ...patch } } };
}

/** 切换分类及返回列表只清除当前阅读目标，保留所有集合位置。 */
export function memory_list_route(route: PowerJsonObject, view = memory_category(route)): PowerJsonObject {
  return { view, ...(route.collections ? { collections: route.collections } : {}) };
}
