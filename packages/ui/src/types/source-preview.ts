/** Public contracts for shared preview/source presentation; data loading and preview behavior remain host-owned. */
import type { CSSProperties, ReactNode } from "react";

/** A runnable source dependency or one host-highlighted code document. */
export interface SourcePreviewFile {
  /** Stable filename shown in file tabs and used to select a file. */ filename: string;
  /** Unmodified source copied to the clipboard, independent of rendered highlighting. */ code: string;
  /** Language for lightweight fallback coloring. */ language?: string;
  /** Optional precompiled highlighted content; rendered without browser re-highlighting. */ content?: ReactNode;
  /** Unavailable files remain visible but cannot be selected. */ disabled?: boolean;
}

/** Shared external toolbar, persistent preview, source tabs and border-only frame. */
export interface SourcePreviewProps {
  /** Source files, including every local dependency required by a runnable example. */ files: readonly SourcePreviewFile[];
  /** Optional interactive preview; omit for a source-only display. */ preview?: ReactNode;
  /** Controlled preview/code view; source-only displays always show code. */ view?:
    "preview" | "code";
  /** Report view selection to the host when controlled. */ on_view_change?(
    view: "preview" | "code",
  ): void;
  /** Controlled current filename; defaults to the first enabled file. */ selected_file?: string;
  /** Report file changes for host-owned navigation or narrative synchronization. */ on_file_change?(
    filename: string,
  ): void;
  /** Extra toolbar actions, usually theme/viewport controls; copy is always SDK-owned. */ actions?: ReactNode;
  /** Height of the content panes excluding toolbar; omitted previews use natural height. */ height?: CSSProperties["height"];
  /** Minimum preview body height when content uses natural height. */ preview_min_height?: CSSProperties["minHeight"];
  /** Code viewport maximum height for natural-height examples. */ code_max_height?: CSSProperties["maxHeight"];
  /** Loading/error state of host-owned source fetching. */ source_status?:
    "ready" | "loading" | "error";
  /** Optional localized source error detail. */ source_error?: string;
  /** Display language of standard controls and feedback. */ locale?:
    "en" | "zh";
  /** Hide the toolbar and block preview interactions in gallery thumbnails. */ thumbnail?: boolean;
  /** Optional root styling; presentation styles remain SDK-owned. */ className?: string;
  /** Additional frame styling for host-owned geometry. */ frame_style?: CSSProperties;
}
