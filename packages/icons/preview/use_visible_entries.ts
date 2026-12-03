/**
 * @file Measure the icon preview's navigation row without depending on a product layout.
 * Reserves the overflow trigger only when all entries cannot fit, and remeasures after font loading.
 */
import { useLayoutEffect, useRef, useState } from "react";

/** Return local container refs and the largest prefix that fits beside the overflow trigger. */
export function use_visible_entries(entry_count: number) {
  const container_ref = useRef<HTMLDivElement>(null);
  const measure_ref = useRef<HTMLDivElement>(null);
  const [visible_count, set_visible_count] = useState(entry_count);

  useLayoutEffect(() => {
    const container = container_ref.current;
    const measure = measure_ref.current;
    if (!container || !measure) return;
    let disposed = false;
    const update = () => {
      if (disposed) return;
      const entries = Array.from(measure.querySelectorAll<HTMLElement>("[data-measure-entry]"));
      const gap = Number.parseFloat(getComputedStyle(measure).columnGap) || 0;
      const widths = entries.map((entry) => entry.getBoundingClientRect().width);
      const available = container.getBoundingClientRect().width;
      const total = widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * gap;
      if (total <= available) { set_visible_count(entry_count); return; }
      const more_width = measure.querySelector<HTMLElement>("[data-measure-more]")?.getBoundingClientRect().width ?? 0;
      let used = more_width;
      let count = 0;
      for (const width of widths) {
        if (used + gap + width > available) break;
        used += gap + width;
        count += 1;
      }
      set_visible_count(count);
    };
    const observer = new ResizeObserver(update);
    observer.observe(container);
    observer.observe(measure);
    update();
    void document.fonts.ready.then(update);
    return () => { disposed = true; observer.disconnect(); };
  }, [entry_count]);

  return { container_ref, measure_ref, visible_count };
}
