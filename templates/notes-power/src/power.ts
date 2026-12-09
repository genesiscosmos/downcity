/** Notes 后端：一个 City 内的唯一实例，与各宿主 Renderer 共享业务契约。 */
import { Power, type PowerLifecycleContext } from "@downcity/city/power";
import type { NotesListResult } from "./notes_contract.js";

/** 只读演示数据；真实应用应在所属 Power 的存储中管理用户数据。 */
export class NotesPower extends Power {
  /** 目录、工具名与实例共用的稳定 Power ID。 */
  readonly name = "notes_power";
  /** 用户看到的标题。 */
  readonly title = "Notes";
  /** 本演示的业务用途。 */
  readonly description = "Browse a small set of notes.";
  /** 为宿主界面登记业务动作；多入口不会重复调用 initialize。 */
  initialize({ power }: PowerLifecycleContext): void {
    power.action({ id: "notes.list", run: () => {
      const result: NotesListResult = { notes: [{ note_id: "welcome", title: "Welcome" }] };
      return { notes: result.notes.map((note) => ({ ...note })) };
    } });
  }
}

/** The directory owns this one backend instance. */
export default new NotesPower();
