/** Browser adapter. Only the normalized SDK controls below can emit events or submit data. */
import { PureComponent, useMemo, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { IUIDrawing } from './drawing';
import { IUIImage, IUIPanels } from './content';
import { IUIEditableTable } from './editable_table';
import { IUIRich } from './rich';
import { IUIPager } from './pager';
import { IUIChart } from './chart';
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Checkbox, CheckboxGroup, DataTable,
  Input, MarkdownView, RadioGroup, Select, Selector, SelectorItem, Separator, Slider, Switch, Textarea,
  type SelectOption,
} from '@downcity/ui';
import { acquire_session, type IUISession } from './session';
import type { IUIAction, IUIButtonAction, RenderFailure, Tree, ViewNode } from './types';

export type InteractionalUIProps = {
  /** Cumulative IUI source for one document. */
  source: string;
  /** Accept incomplete trailing blocks and lock submission until publication. */
  streaming?: boolean;
  /** Stable host identity shared only between surfaces displaying the same document. */
  session_key?: string;
  /** JSON values restored once when a fresh document instance mounts. */
  initial_state?: Record<string, unknown>;
  /** Receives local snapshots after a complete, validated frame; never submits them. */
  on_state_change?: (values: Record<string, unknown>) => void;
  /** 宿主在发布时拒绝的静态操作标签，重名时全部禁用。 */
  disabled_action_labels?: readonly string[];
  /** Execute a published static declaration after a trusted click. */
  on_button_action?: (action: IUIButtonAction) => unknown;
  /** Called from a user-activated submit button, never from sandbox code. */
  on_action?: (action: IUIAction) => unknown;
  /** Map a declared image to an approved address after publication. Omission or null shows alt text. */
  resolve_image?: (source: string) => string | null;
  /** Receive the original source on browser failure, never guest state or a resolved path. */
  on_image_error?: (source: string) => void;
  /** Only a rejected final frame reports a fixed diagnostic; previews never send guest errors. */
  on_render_error?: (reason: RenderFailure) => void;
  /** Human-readable alternative when the document cannot be rendered. */
  fallback?: ReactNode;
};

export function InteractionalUI(props: InteractionalUIProps) {
  const [local] = useState(() => `local:${crypto.randomUUID()}`);
  const key = props.session_key === undefined ? local : `host:${props.session_key}`;
  return <Document key={key} {...props} identity={key} />;
}

function Document(props: InteractionalUIProps & { /** Scope of the mounted document. */ identity: string }) {
  const [session, set_session] = useState<IUISession>();
  useEffect(() => {
    const lease = acquire_session(props.identity);
    set_session(lease.session);
    return lease.release;
  }, [props.identity]);
  return session ? <Surface {...props} session={session} /> : null;
}

function Surface({ session, source, streaming = false, disabled_action_labels, on_button_action, on_action, on_state_change, initial_state, fallback, resolve_image, on_image_error, on_render_error }: InteractionalUIProps & { /** Shared runtime for the current document. */ session: IUISession }) {
  const { frame, failed, failure, busy, submitting, rejected, published_source } = useSyncExternalStore(session.subscribe, session.read, session.read);
  // Wait for the formal frame, including during a React preview → publication handoff.
  const published = !streaming && published_source === source;
  const report = useRef(on_render_error);
  report.current = on_render_error;
  const initial = useRef(initial_state);
  const save = useRef(on_state_change);
  save.current = on_state_change;
  useEffect(() => { session.update(source, streaming, initial.current); }, [session, source, streaming]);
  useEffect(() => {
    if (!streaming && failure && session.read().failure === failure) report.current?.(failure);
  }, [session, streaming, failure]);
  useEffect(() => {
    if (published && frame && !frame.incomplete && !busy && session.read().frame === frame && !session.read().busy) save.current?.(frame.values);
  }, [frame, session, published, busy]);
  const host = useMemo(() => ({ session, submitting, published, disabled_action_labels, resolve_image, on_image_error,
    on_button_action: frame?.incomplete ? undefined : on_button_action,
    on_action: frame?.incomplete ? undefined : on_action }),
    [session, submitting, published, disabled_action_labels, resolve_image, on_image_error, frame?.incomplete, on_button_action, on_action]);
  if (failed) return streaming ? null : <div role="status">{fallback ?? 'IUI unavailable'}</div>;
  if (!frame) return null;

  return <div data-slot="interactional-ui" className="dc-iui-flow" aria-busy={busy || submitting}>
    {render_tree(frame.tree, host)}
    {published && frame.incomplete && fallback}
    {rejected === 'button' && <span role="alert">{navigator.language.startsWith('zh') ? '操作未完成。' : 'Action not completed.'}</span>}
    {rejected === 'submit' && <span role="alert">{typeof navigator !== 'undefined' && navigator.language.startsWith('zh') ? '未确认接收，请重试。' : 'Submission not confirmed. Please retry.'}</span>}
  </div>;
}

type RenderHost = Pick<InteractionalUIProps, 'disabled_action_labels' | 'on_action' | 'on_button_action' | 'resolve_image' | 'on_image_error'> & {
  /** Shared logical document, the only destination for local events. */
  session: IUISession;
  /** True only for the exact settled formal source. */
  published: boolean;
  /** All controls lock for the duration of an explicit submission. */
  submitting: boolean;
};

type NodeProps = {
  /** A validated node whose identity is preserved across unrelated changes. */
  item: ViewNode;
  /** Capabilities shared by this surface, independent of the current frame. */
  host: RenderHost;
};

function Unavailable() {
  const zh = typeof navigator !== 'undefined' && navigator.language.startsWith('zh');
  return <span role="status" className="dc-surface-muted text-xs">{zh ? '此项暂时无法显示。' : 'This item is unavailable.'}</span>;
}

/** A renderer fault must not unmount its siblings. Retry only when this subtree changes. */
class NodeBoundary extends PureComponent<NodeProps, {
  /** Last node seen by this boundary, used to retry a changed subtree. */
  item: ViewNode;
  /** Whether rendering this node threw an exception. */
  failed: boolean;
}> {
  state = { item: this.props.item, failed: false };
  static getDerivedStateFromProps({ item }: NodeProps, state: NodeBoundary['state']) {
    return item === state.item ? null : { item, failed: false };
  }
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Unavailable /> : <Control {...this.props} />; }
}

function render_tree(tree: Tree, host: RenderHost): ReactNode {
  return tree.map(item => typeof item === 'string' ? item : <NodeBoundary key={item.id} item={item} host={host} />);
}
const ignore_updates = () => () => {};

function Control({ item, host }: NodeProps): ReactNode {
  const { session, submitting, published, resolve_image, on_image_error, on_action } = host;
  const render = (tree: Tree) => render_tree(tree, host);
  const { tag, id, props, children } = item;
  const label = String(props.label ?? '');
  // Busy changes only affect text synchronization and submission, never charts or static content.
  const track_busy = tag === 'Input' || tag === 'Textarea' || (tag === 'Button' && !!(props.action || props.submit));
  const read_busy = () => track_busy && session.read().busy;
  const busy = useSyncExternalStore(track_busy ? session.subscribe : ignore_updates, read_busy, read_busy);
  switch (tag) {
    case 'Invalid': return <Unavailable />;
    case 'EditableTable': return <IUIEditableTable node={item} disabled={submitting} session={session} />;
    case 'Icon': case 'ListItem': case 'List': case 'Steps': case 'Metric':
      return <IUIRich key={id} node={item} disabled={submitting} render={render} activate={target => session.change(target)} />;
    case 'Carousel': case 'ImageGallery':
      return <IUIPager key={id} node={item} disabled={submitting} render={render}
        change={next => session.change(id, next)} resolve_image={published ? resolve_image : undefined} on_image_error={on_image_error} />;
    case 'Tabs': case 'Accordion':
      return <IUIPanels key={id} node={item} disabled={submitting} render={render}
        change={next => session.change(id, next)} />;
    case 'Svg':
      return <IUIDrawing key={id} node={item} disabled={submitting} activate={target => session.change(target)} />;
    case 'Image':
      return <IUIImage key={id} source={String(props.src)} alt={String(props.alt)}
        resolve_image={published ? resolve_image : undefined} on_image_error={on_image_error} />;
    // Validated descendants are consumed by their owning panel or drawing, never as roots.
    case 'Slide': case 'TabItem': case 'AccordionItem': case 'G': case 'SvgAction': case 'Circle': case 'Rect':
    case 'Line': case 'Path': case 'Polyline': case 'Polygon': case 'SvgText': return null;
    case 'Stack': {
      const row = props.direction === 'row';
      const centered = props.align === 'center';
      // 纵向居中且以画布开头时，整组跟随画布的自然宽度，长标签在组内换行。
      const first = children[0];
      const canvas = centered && !row && typeof first !== 'string' && first?.tag === 'Svg' ? first : undefined;
      return <div key={id} className="dc-iui-stack" data-direction={row ? 'row' : 'column'}
        data-centered={centered || undefined} data-equal={props.distribute === 'equal' || undefined}
        style={canvas ? { width: Number(canvas.props.width) } : undefined}>{render(children)}</div>;
    }
    case 'Card': return <Card key={id} size="sm" className="dc-iui-card">
      {(props.title || props.description) ? <CardHeader>
        {props.title ? <CardTitle>{String(props.title)}</CardTitle> : null}
        {props.description ? <CardDescription>{String(props.description)}</CardDescription> : null}
      </CardHeader> : null}
      <CardContent><div className="dc-iui-flow">{render(children)}</div></CardContent>
    </Card>;
    case 'Separator': return <Separator key={id} />;
    case 'Badge': return <Badge key={id} style={{ justifySelf: 'start' }}>{children.join('')}</Badge>;
    case 'Table': {
      const rows = props.rows as (number | string | boolean | null)[][];
      return <DataTable<(typeof rows)[number]> key={id} data={rows} getRowId={(_, index) => String(index)} empty="—"
        columns={(props.columns as string[]).map((header, index) => ({
          id: String(index), header,
          align: rows.length && rows.every(row => typeof row[index] === 'number') ? 'right' : 'left',
          cell: row => String(row[index] ?? '—'),
        }))} />;
    }
    case 'BarChart': case 'HorizontalBarChart': case 'LineChart': case 'AreaChart': case 'PieChart':
      return <IUIChart key={id} kind={tag} label={label} labels={props.labels as string[]}
        series={props.series as React.ComponentProps<typeof IUIChart>['series']} />;
    case 'Text': return <span key={id} style={{ whiteSpace: 'pre-wrap' }}>{children.join('')}</span>;
    case 'Markdown': {
      const text = children.join('');
      // No remote media, HTML or active links in guest-supplied Markdown.
      return /[<\[]|:\/\/|```/.test(text) ? <span key={id} style={{ whiteSpace: 'pre-wrap' }}>{text}</span> : <MarkdownView key={id} layout="embedded" text={text} />;
    }
    case 'Button':
      if (props.submit) {
        const request = { label: children.join(''), data: props.submit as Record<string, unknown> };
        return <Button key={id} className="dc-iui-action" type="button" variant="primary" size="action"
          disabled={!on_action || !published || busy || submitting} onClick={event => {
            if (event.isTrusted && published && on_action) void session.submit(request, on_action);
          }}>{request.label}</Button>;
      }
      if (props.action) {
        const execute = host.disabled_action_labels?.includes(children.join('')) ? undefined : host.on_button_action;
        const action = { label: children.join(''), ...props.action as Omit<IUIButtonAction, 'label'> };
        return <Button key={id} className="dc-iui-action" type="button" variant="default" disabled={!published || !execute || busy || submitting}
          onClick={event => {
            if (event.isTrusted && published && execute) void session.submit(action, execute);
          }}>{action.label}</Button>;
      }
      return <Button key={id} className="dc-iui-action" type="button" variant="default" disabled={submitting}
        onClick={() => session.change(id)}>{children.join('')}</Button>;
    case 'Checkbox': return <Checkbox key={id} label={label} checked={Boolean(props.checked)} disabled={submitting} onCheckedChange={checked => session.change(id, checked)} />;
    case 'Switch': return <label key={id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <Switch aria-label={label} checked={Boolean(props.checked)} disabled={submitting}
        onCheckedChange={checked => session.change(id, checked)} />{label}
    </label>;
    case 'DatePicker': return <label key={id} style={{ display: 'grid', gap: 6, minWidth: 0 }}>{label}
      <Input type="date" aria-label={label} value={String(props.value)} disabled={submitting}
        min={String(props.min ?? '0001-01-01')} max={String(props.max ?? '9999-12-31')}
        onChange={event => {
          const field = event.currentTarget;
          if (field.validity.valid) session.change(id, field.value);
        }} />
    </label>;
    case 'CheckboxGroup': case 'Select': case 'Selector': case 'RadioGroup': {
      const options = props.options as SelectOption[];
      const value = String(props.value);
      const choose = (next: string) => session.change(id, next);
      if (tag === 'Selector') {
        const hide_label = props.hideLabel === true;
        return <div key={id} className={hide_label ? 'dc-iui-presets' : 'dc-iui-choice'}>
          {!hide_label && <span>{label}</span>}
          <Selector aria_label={label} full_width={hide_label} value={value} on_value_change={choose} disabled={submitting}>
            {options.map(option => <SelectorItem key={option.value} value={option.value}>{option.label}</SelectorItem>)}
          </Selector>
        </div>;
      }
      return <div key={id} style={{ display: 'grid', gap: 6, minWidth: 0 }}>
        <span>{label}</span>
        {tag === 'CheckboxGroup' && <CheckboxGroup aria-label={label} value={props.value as string[]} options={options}
          disabled={submitting} onValueChange={next => session.change(id, next)} />}
        {tag === 'Select' && <Select aria-label={label} value={value} options={options} disabled={submitting} on_value_change={choose} />}
        {tag === 'RadioGroup' && <RadioGroup aria-label={label} value={value} options={options} disabled={submitting} onValueChange={choose} />}
      </div>;
    }
    case 'Input': case 'Textarea': {
      const Field = tag === 'Textarea' ? Textarea : Input;
      return <label key={id} style={{ display: 'grid', gap: 6 }}>{label}
        <Field aria-label={label} disabled={submitting} defaultValue={String(props.value)} ref={(element: HTMLInputElement | HTMLTextAreaElement | null) => {
          // While QuickJS processes keystrokes, keep the live DOM value and caret intact.
          if (element && !busy && element.value !== props.value) element.value = String(props.value);
        }} onChange={event => session.change(id, event.currentTarget.value)} />
      </label>;
    }
    case 'Slider': return <div key={id} style={{ display: 'grid', minWidth: 0, width: '100%', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <span>{label}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'end' }}>{Number(props.value)}</span>
      </div>
      <Slider aria-label={label} style={{ width: '100%' }} min={Number(props.min ?? 0)} max={Number(props.max ?? 100)}
        step={Number(props.step ?? 1)} value={Number(props.value)} disabled={submitting}
        onValueChange={value => session.change(id, Number(value))} />
    </div>;
    default: return tag satisfies never;
  }
}
