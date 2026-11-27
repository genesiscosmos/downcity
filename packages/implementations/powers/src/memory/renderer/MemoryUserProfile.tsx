/** User 持续约定按条管理，正文投影来自统一 records。 */
import type { MemoryCollectionViewProps } from "../types/MemoryRenderer.js";
import { Memory_records_view } from "./MemoryRecordsView.js";
export function memory_user_profile(props: MemoryCollectionViewProps) {
  return <Memory_records_view power={props.power} ui={props.ui} searchable={props.searchable} scope="user" kind="agreement" />;
}
