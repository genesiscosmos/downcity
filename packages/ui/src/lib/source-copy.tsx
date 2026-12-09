/** Shared clipboard transaction for code displays; stale completions never update a different file. */
import { useEffect, useRef, useState } from "react";
import { Check, Copy, AlertCircle } from "lucide-react";
import { Button } from "../components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/tooltip";

export { source_copy as SourceCopy };

/** One original source string is the transaction identity and clipboard payload. */
function source_copy({
  source,
  locale = "en",
}: {
  /** Original source; unavailable or empty source disables copying. */ source: string;
  /** Language of visible feedback and accessible labels. */ locale?:
    "en" | "zh";
}) {
  const [status, set_status] = useState<
    "idle" | "pending" | "copied" | "error"
  >("idle");
  const revision = useRef(0);
  const pending = useRef(false);
  useEffect(() => {
    revision.current++;
    pending.current = false;
    set_status("idle");
    return () => {
      revision.current++;
    };
  }, [source]);
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => set_status("idle"), 1800);
    return () => clearTimeout(timer);
  }, [status]);
  const copy_source = async () => {
    if (!source || pending.current) return;
    const current_revision = revision.current;
    pending.current = true;
    set_status("pending");
    try {
      await navigator.clipboard.writeText(source);
      if (current_revision === revision.current) set_status("copied");
    } catch {
      if (current_revision === revision.current) set_status("error");
    } finally {
      if (current_revision === revision.current) pending.current = false;
    }
  };
  const label =
    status === "copied"
      ? locale === "zh"
        ? "已复制"
        : "Copied"
      : status === "error"
        ? locale === "zh"
          ? "复制失败，点击重试"
          : "Copy failed; retry"
        : locale === "zh"
          ? "复制代码"
          : "Copy code";
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon"
              aria-label={label}
              data-copy-state={status}
              disabled={!source || status === "pending"}
              onClick={() => void copy_source()}
            />
          }
        >
          {status === "copied" ? (
            <Check />
          ) : status === "error" ? (
            <AlertCircle />
          ) : (
            <Copy />
          )}
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <span className="sr-only" role="status">
        {status === "copied" || status === "error" ? label : ""}
      </span>
    </>
  );
}
