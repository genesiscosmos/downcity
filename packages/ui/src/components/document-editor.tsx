/**
 * Native plain-text document editor. Hosts own typography, height and scrolling;
 * refs, selection, composition and form/change events reach the textarea unchanged.
 */
import { forwardRef } from "react";
import { cn } from "../lib/utils";
import type { DocumentEditorProps } from "../types/field";

const document_editor = forwardRef<HTMLTextAreaElement, DocumentEditorProps>(
  ({ className: class_name, ...props }, ref) => (
    <textarea ref={ref} data-slot="document-editor" {...props}
      className={cn("dc-document-editor min-w-0 w-full border-0 bg-transparent text-foreground outline-none shadow-none placeholder:text-[var(--text-placeholder)] placeholder:opacity-100 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:bg-[var(--control-invalid)]", class_name)} />
  ),
);
document_editor.displayName = "DocumentEditor";

export { document_editor as DocumentEditor };
