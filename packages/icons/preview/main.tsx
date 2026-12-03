/** 独立单文件预览入口，StrictMode同时检查样例的资源生命周期。 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EditorShowcase } from "./editor_showcase";
createRoot(document.getElementById("root")!).render(<StrictMode><EditorShowcase /></StrictMode>);

