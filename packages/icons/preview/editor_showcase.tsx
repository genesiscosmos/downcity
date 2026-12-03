/** 单文件编辑器体验入口。主题只由预览宿主设置，不由编辑器修改全局状态。 */
import {useEffect as use_effect, useState as use_state} from "react";
import {Button} from "../../ui/src/components/button";
import {Editor} from "@downcity/icons/react/editor";
import {NavbarShowcase} from "./navbar_showcase";
export function EditorShowcase() {
  const [view, set_view] = use_state("editor");
  const [dark, set_dark] = use_state(false);
  use_effect(() => {
    if (view !== "editor") return;
    document.documentElement.dataset.theme = "downcity";
    document.documentElement.classList.toggle("dark", dark);
  }, [dark, view]);
  return <div className="min-h-screen bg-background text-foreground">
    <nav aria-label="预览内容" className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 pt-6">
      <div className="flex gap-2"><Button aria-pressed={view === "editor"} variant={view === "editor" ? "default" : "ghost"} onClick={() => set_view("editor")}>图形编辑器</Button><Button aria-pressed={view === "icons"} variant={view === "icons" ? "default" : "ghost"} onClick={() => set_view("icons")}>功能图标</Button></div>
      {view === "editor" && <Button variant="ghost" aria-pressed={dark} onClick={() => set_dark(!dark)}>{dark ? "浅色" : "深色"}</Button>}
    </nav>
    <div hidden={view !== "editor"} className="mx-auto max-w-6xl py-6"><Editor initial_seed="Downcity"/></div>
    {view === "icons" && <NavbarShowcase/>}
  </div>;
}
