/** Notes 后端：一个 City 内的唯一实例，与各宿主 Renderer 共享业务契约。 */
import type { PowerLifecycleContext } from "@downcity/city/power";
import type { NotesListResult } from "./notes_contract.js";

export const title = "Notes";
export const description = "Browse a small set of notes.";

/** 目录提供 Power 身份；所有 Renderer 共享同一份宿主管理动作。 */
export function initialize({ power }: PowerLifecycleContext): void {
  power.action({ id: "notes.list", run: () => {
    const result: NotesListResult = { notes: [{ note_id: "welcome", title: "Welcome" }] };
    return { notes: result.notes.map(note => ({ ...note })) };
  } });
}
