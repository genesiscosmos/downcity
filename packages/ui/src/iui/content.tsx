/** SDK adapters for labelled panels and host-resolved images. Panel state lives in the shared guest. */
import { useState, type ReactNode } from 'react';
import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
  Tabs, TabsContent, TabsList, TabsTrigger,
} from '@downcity/ui';
import type { Tree, ViewNode } from './types';
import type { InteractionalUIProps } from './view';

type PanelProps = {
  /** A validated Tabs or Accordion whose direct children have distinct values. */
  node: ViewNode;
  /** Prevent selection changes while the user request is being submitted. */
  disabled: boolean;
  /** Recursively render registered controls in an individual panel. */
  render: (children: Tree) => ReactNode;
  /** Selected value, or an empty string when the accordion is closed. */
  change: (value: string) => void;
};

export function IUIPanels({ node, disabled, render, change }: PanelProps) {
  const selected = String(node.props.value);
  const name = String(node.props.label);
  const items = (node.children as ViewNode[]).map(item => ({
    label: String(item.props.label), value: String(item.props.value), children: item.children,
  }));
  const body = (children: Tree) => <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
    {render(children)}
  </div>;
  if (node.tag === 'Tabs') {
    return <Tabs value={selected} onValueChange={value => { if (typeof value === 'string') change(value); }}>
      <TabsList aria-label={name}>
        {items.map(({ label, value }) => <TabsTrigger key={value} value={value} disabled={disabled}>{label}</TabsTrigger>)}
      </TabsList>
      {items.map(({ value, children }) => <TabsContent key={value} value={value}>{body(children)}</TabsContent>)}
    </Tabs>;
  }
  return <Accordion aria-label={name} disabled={disabled} value={selected ? [selected] : []}
    onValueChange={values => change(String(values[0] ?? ''))}>
    {items.map(({ label, value, children }) => <AccordionItem key={value} value={value}>
      <AccordionTrigger>{label}</AccordionTrigger>
      <AccordionContent>{body(children)}</AccordionContent>
    </AccordionItem>)}
  </Accordion>;
}

type ImageProps = Pick<InteractionalUIProps, 'resolve_image' | 'on_image_error'> & {
  /** Verified static source, never used directly as the browser URL. */
  source: string;
  /** Description used for accessibility and when the resource cannot be displayed. */
  alt: string;
  /** Gallery buttons already have a label; use the ordinal instead of a broken thumbnail. */
  thumbnail?: number;
};

/** Only a trusted host can convert an authorized source to an address the browser may load. */
function image_address(source: string, resolve_image: ImageProps['resolve_image']) {
  try { return resolve_image?.(source) ?? null; }
  catch { return null; }
}

export function IUIImage({ source, alt, resolve_image, on_image_error, thumbnail }: ImageProps) {
  const [failed, set_failed] = useState<string>();
  const url = image_address(source, resolve_image);
  if (!url || url === failed) return <span>{thumbnail ?? alt}</span>;
  return <img key={url} src={url} alt={thumbnail ? '' : alt} referrerPolicy="no-referrer" loading="lazy" decoding="async"
    style={thumbnail ? { width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }
      : { display: 'block', maxWidth: '100%', height: 'auto' }}
    onError={() => { set_failed(url); on_image_error?.(source); }} />;
}
