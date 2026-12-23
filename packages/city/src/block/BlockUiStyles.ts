/** Stylesheet ownership for every Block surface, including chat and independent tabs. */

/** Minimal browser port keeps Node and DOM stream declarations separate. */
interface StyleDocument {
  /** Allocate a stylesheet link in the current browser realm. */
  createElement(name: "link"): {
    /** Standard stylesheet relation. */
    rel: string;
    /** Controlled immutable asset URL. */
    href: string;
    /** Remove only this surface's stylesheet attachment. */
    remove(): void;
  };
  /** Active document's stylesheet owner. */
  head: {
    /** Mount this surface's independently owned stylesheet link. */
    appendChild(link: unknown): void;
  };
}

/** Mount only the supplied generation's assets; returned disposal is idempotent. */
export function mount_block_ui_styles(styles: readonly string[]): () => void {
  const document = (globalThis as unknown as { /** Present only in a browser realm. */ document?: StyleDocument }).document;
  if (!document) return () => {};
  const links = styles.map((href) => {
    const link = document.createElement("link");
    link.rel = "stylesheet"; link.href = href;
    document.head.appendChild(link);
    return link;
  });
  return () => { for (const link of links) link.remove(); };
}
