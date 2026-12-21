/** Controlled paging for IUI slides and galleries. The guest owns the page, including across mounts. */
import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@downcity/ui';
import { IUIImage } from './content';
import type { Tree, ViewNode } from './types';
import type { InteractionalUIProps } from './view';

type PagerProps = Pick<InteractionalUIProps, 'resolve_image' | 'on_image_error'> & {
  /** A validated gallery of images or carousel of slides with a current index. */
  node: ViewNode;
  /** Lock navigation while a submission is in flight. */
  disabled: boolean;
  /** Render the active slide or full image with the same host permissions as the document. */
  render: (children: Tree) => ReactNode;
  /** Report only a zero-based index, never an event, URL or element reference. */
  change: (index: number) => void;
};

export function IUIPager({ node, disabled, render, change, resolve_image, on_image_error }: PagerProps) {
  const items = node.children as ViewNode[];
  const index = Number(node.props.index);
  const current = items[index];
  const count = items.length;
  const gallery = node.tag === 'ImageGallery';
  const zh = typeof navigator !== 'undefined' && navigator.language.startsWith('zh');
  const title = String(gallery ? node.props.label : current.props.label);
  // Keep keyboard focus on the navigation controls; the slide may contain its own arrow-key handlers.
  return <section aria-label={String(node.props.label)} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <span aria-live="polite" aria-atomic="true" style={{ flex: 1, minWidth: 0, fontWeight: 500 }}>
        {title}{count > 1 && <span style={{ marginInlineStart: 8, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>{index + 1} / {count}</span>}
      </span>
      {count > 1 && <>
        <Button type="button" size="icon" aria-label={zh ? '上一页' : 'Previous slide'} disabled={disabled}
          onClick={() => change((index + count - 1) % count)}><ChevronLeft aria-hidden="true" /></Button>
        <Button type="button" size="icon" aria-label={zh ? '下一页' : 'Next slide'} disabled={disabled}
          onClick={() => change((index + 1) % count)}><ChevronRight aria-hidden="true" /></Button>
      </>}
    </div>
    <div key={current.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
      {render(gallery ? [current] : current.children)}
    </div>
    {gallery && count > 1 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {items.map(({ props, id }, position) => <Button key={id} type="button" size="icon-lg" aria-pressed={position === index}
        aria-label={String(props.alt)} disabled={disabled} onClick={() => change(position)}
        variant={position === index ? 'primary' : 'ghost'} style={{ padding: 2 }}>
        <IUIImage source={String(props.src)} alt={String(props.alt)} thumbnail={position + 1}
          resolve_image={resolve_image} on_image_error={on_image_error} />
      </Button>)}
    </div>}
  </section>;
}
