/** Notes Desktop 界面：只使用宿主 UI 组件和已绑定 Power 身份的业务网关。 */
import { useEffect, useState } from "react";
import type { PowerMainviewComponentProps } from "@downcity/city/power/react";
import type { NotesListResult } from "./notes_contract.js";

/** 读取操作持有本次页面的网关，卸载后丢弃迟到响应。 */
export function notes_mainview({ power, navigation, ui }: PowerMainviewComponentProps) {
  const [result, set_result] = useState<NotesListResult>();
  const [error, set_error] = useState("");
  useEffect(() => {
    let disposed = false;
    void power.invoke<NotesListResult>("notes.list").then((value) => {
      if (!disposed) set_result(value);
    }).catch((reason: unknown) => {
      if (!disposed) set_error(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { disposed = true; };
  }, [power]);
  const { Page, List, Toolbar, Button, ListItem, Callout, LoadingState, EmptyState } = ui.components;
  if (typeof navigation.route.title === "string") return <Page>
    <Toolbar title={navigation.route.title} leading={<Button on_click={() => navigation.navigate({})}>All notes</Button>} />
  </Page>;
  return <Page><List>{error ? <Callout tone="danger">{error}</Callout>
    : !result ? <LoadingState label="Loading notes…" />
      : !result.notes.length ? <EmptyState title="No notes" />
        : <>{result.notes.map((note) => <ListItem key={note.note_id} label={note.title} active={navigation.route.note_id === note.note_id} on_select={() => navigation.navigate({ note_id: note.note_id, title: note.title })} />)}</>}</List></Page>;
}
