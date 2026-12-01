/** User、Agent、Workspace 共用的记录入口；集合与单条记录保持独立读取和编辑生命周期。 */
import { useState } from "react";
import type { MemoryRecordsViewProps } from "../types/MemoryRenderer.js";
import { MemoryCollection } from "./MemoryCollection.js";
import { MemoryRecordDetail } from "./MemoryRecordDetail.js";

/** 内嵌 Agent 入口默认独立视图打开，主页面通过宿主路由提供导航与浏览位置。 */
export function Memory_records_view(props: MemoryRecordsViewProps) {
  const [collection, set_collection] = useState({});
  return props.initial_memory_id || props.initial_create ? <MemoryRecordDetail {...props} />
    : <MemoryCollection {...props} collection={props.collection ?? collection} on_collection_change={props.on_collection_change ?? ((patch) => set_collection((current) => ({ ...current, ...patch })))} />;
}
