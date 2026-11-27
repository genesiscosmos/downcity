/** User Knowledge 使用真实标题和正文及统一版本。 */
import type { MemoryCollectionViewProps } from "../types/MemoryRenderer.js";
import { Memory_records_view } from "./MemoryRecordsView.js";
export function memory_user_knowledge(props: MemoryCollectionViewProps) {
  return <Memory_records_view power={props.power} ui={props.ui} searchable={props.searchable} scope="user" kind="knowledge" />;
}
