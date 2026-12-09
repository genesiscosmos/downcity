/** Shared preview/source composition: persistent examples, file navigation and one clipboard transaction. */
import { useState } from "react";
import type { SourcePreviewProps } from "../types/source-preview";
import { cn } from "../lib/utils";
import { SourceCopy } from "../lib/source-copy";
import { PillSwitcher } from "./pill-switcher";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./tabs";
import { TooltipProvider } from "./tooltip";
import { WindowFrame } from "./window-frame";
import { CodeBlock } from "./code-block";
import {
  ScrollArea,
  ScrollAreaViewport,
  ScrollAreaContent,
  ScrollAreaScrollbar,
} from "./scroll-area";
export { source_preview as SourcePreview };

/** Hosts own loading, geometry and preview business; this component owns presentation and copy feedback. */
function source_preview({
  files,
  preview,
  view: controlled_view,
  on_view_change,
  selected_file,
  on_file_change,
  actions,
  height,
  preview_min_height = 220,
  code_max_height = 560,
  source_status = "ready",
  source_error,
  locale = "en",
  thumbnail = false,
  className: class_name,
  frame_style,
}: SourcePreviewProps) {
  const [local_view, set_local_view] = useState<"preview" | "code">(
    preview ? "preview" : "code",
  );
  const [local_file, set_local_file] = useState(files[0]?.filename);
  const view = preview ? (controlled_view ?? local_view) : "code";
  const current =
    files.find(
      (file) =>
        !file.disabled && file.filename === (selected_file ?? local_file),
    ) ?? files.find((file) => !file.disabled);
  const is_zh = locale === "zh";
  const switch_view = (next: "preview" | "code") => {
    set_local_view(next);
    on_view_change?.(next);
  };
  const switch_file = (next: string) => {
    set_local_file(next);
    on_file_change?.(next);
  };
  return (
    <TooltipProvider>
      <div
        data-slot="source-preview"
        className={cn("dc-source-preview", class_name)}
      >
        {!thumbnail ? (
          <div className="dc-source-toolbar">
            {preview ? (
              <PillSwitcher<"preview" | "code">
                value={view}
                on_value_change={switch_view}
                aria_label={is_zh ? "预览视图" : "Preview view"}
                options={[
                  { value: "preview", label: is_zh ? "预览" : "Preview" },
                  { value: "code", label: is_zh ? "代码" : "Code" },
                ]}
              />
            ) : (
              <span className="dc-source-label">
                {files.length === 1
                  ? current?.filename
                  : is_zh
                    ? "源码"
                    : "Source"}
              </span>
            )}
            <div className="dc-source-actions">
              {actions}
              {view === "code" ? (
                <SourceCopy
                  key={current?.filename}
                  source={
                    source_status === "ready" ? (current?.code ?? "") : ""
                  }
                  locale={locale}
                />
              ) : null}
            </div>
          </div>
        ) : null}
        <div
          className="dc-source-stage"
          data-preview={!!preview || undefined}
          data-view={view}
        >
          <WindowFrame style={view === "preview" ? frame_style : undefined}>
            <div
              className="dc-source-panes"
              data-fixed={height !== undefined || undefined}
              style={{ height }}
            >
              {preview ? (
                <div
                  className="dc-source-preview-pane"
                  hidden={view !== "preview"}
                  inert={thumbnail || view !== "preview"}
                  aria-hidden={thumbnail || view !== "preview" || undefined}
                  style={{
                    minHeight:
                      height === undefined ? preview_min_height : undefined,
                  }}
                >
                  {preview}
                </div>
              ) : null}
              <div className="dc-source-code-pane" hidden={view !== "code"}>
                {source_status !== "ready" ? (
                  <p
                    className="dc-source-message"
                    role={source_status === "error" ? "alert" : "status"}
                  >
                    {source_status === "error"
                      ? (source_error ??
                        (is_zh ? "源码加载失败。" : "Source failed to load."))
                      : is_zh
                        ? "加载源码…"
                        : "Loading source…"}
                  </p>
                ) : current ? (
                  <Tabs
                    value={current.filename}
                    onValueChange={(value) => switch_file(String(value))}
                    className="dc-source-tabs"
                  >
                    {files.length > 1 ? (
                      <div className="dc-source-file-strip">
                        <TabsList
                          aria-label={is_zh ? "源码文件" : "Source files"}
                        >
                          {files.map((file) => (
                            <TabsTrigger
                              key={file.filename}
                              value={file.filename}
                              disabled={file.disabled}
                            >
                              {file.filename}
                            </TabsTrigger>
                          ))}
                        </TabsList>
                      </div>
                    ) : null}
                    <TabsContent
                      key={current.filename}
                      value={current.filename}
                      className="dc-source-panel"
                    >
                      <ScrollArea
                        className="dc-source-scroll"
                        style={{
                          maxHeight:
                            height === undefined ? code_max_height : undefined,
                        }}
                      >
                        <ScrollAreaViewport>
                          <ScrollAreaContent>
                            <CodeBlock
                              code={current.code}
                              language={current.language}
                              show_header={false}
                            >
                              {current.content}
                            </CodeBlock>
                          </ScrollAreaContent>
                        </ScrollAreaViewport>
                        <ScrollAreaScrollbar />
                        <ScrollAreaScrollbar orientation="horizontal" />
                      </ScrollArea>
                    </TabsContent>
                  </Tabs>
                ) : null}
              </div>
            </div>
          </WindowFrame>
        </div>
      </div>
    </TooltipProvider>
  );
}
