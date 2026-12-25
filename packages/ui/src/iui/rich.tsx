/** Fixed IUI display elements and SDK list rows. Only registered row callbacks reach the guest. */
import type { ReactElement, ReactNode } from 'react';
import {
  ArrowDown, ArrowRight, ArrowUp, Calendar, ChartColumn, Check, CircleCheck, Clock, File, Folder,
  Heart, Image, Info, Lightbulb, Link, MapPin, Minus, Plus, Search, Settings, Star, TrendingDown,
  TrendingUp, TriangleAlert, User, Users,
} from 'lucide-react';
import { List } from '@downcity/ui';
import type { icon_names } from './rich_rules';
import type { Tree, ViewNode } from './types';

type RichProps = {
  /** Validated Icon, Metric, List or Steps node for the current frame. */
  node: ViewNode;
  /** Lock interactive rows while the host is submitting the document. */
  disabled: boolean;
  /** Dispatch a local click using the ListItem identity, never its children’s IDs. */
  activate: (id: string) => void;
  /** Render trailing controls through the document's existing component adapter. */
  render: (tree: Tree) => ReactNode;
};

// Predefined elements keep guest strings out of JSX tag positions.
const icons = {
  info: <Info />, check: <Check />, 'circle-check': <CircleCheck />, 'triangle-alert': <TriangleAlert />,
  star: <Star />, heart: <Heart />, calendar: <Calendar />, clock: <Clock />, users: <Users />,
  user: <User />, 'map-pin': <MapPin />, 'chart-column': <ChartColumn />, 'trending-up': <TrendingUp />,
  'trending-down': <TrendingDown />, 'arrow-right': <ArrowRight />, file: <File />, folder: <Folder />,
  image: <Image />, link: <Link />, settings: <Settings />, plus: <Plus />, minus: <Minus />,
  search: <Search />, lightbulb: <Lightbulb />,
} satisfies Record<(typeof icon_names)[number], ReactElement>;

function icon(name: unknown, label?: string) {
  if (typeof name !== 'string' || !Object.hasOwn(icons, name)) return null;
  return <span className="inline-flex shrink-0 self-center [&>svg]:size-4"
    role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={!label}>
    {icons[name as keyof typeof icons]}
  </span>;
}

// The guest supplies percentage points directly, including fractional changes below 1%.
const trend_number = new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero', maximumSignificantDigits: 15 });

export function IUIRich({ node, disabled, activate, render }: RichProps) {
  const { tag, props, children } = node;
  const label = String(props.label ?? '');
  if (tag === 'Icon') return icon(props.name, label);
  if (tag === 'Metric') {
    const { trend, description } = props;
    return <dl className="m-0 flex min-w-0 flex-col gap-1 wrap-anywhere">
      <dt className="dc-surface-muted text-xs">{label}</dt>
      <dd className="m-0 flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
        <span className="dc-surface-foreground text-2xl font-semibold leading-tight">{String(props.value)}</span>
        {typeof trend === 'number' && <span className="inline-flex items-center gap-1 text-xs">
          <span aria-hidden="true" className="[&>svg]:size-3.5">
            {trend > 0 ? <ArrowUp /> : trend < 0 ? <ArrowDown /> : <ArrowRight />}
          </span>
          {trend_number.format(trend)}%
        </span>}
      </dd>
      {typeof description === 'string' && <dd className="dc-surface-muted m-0 text-xs leading-5">{description}</dd>}
    </dl>;
  }
  // Reuse the list row and its original event identity outside collections.
  if (tag === 'ListItem') return <IUIRich node={{ ...node, tag: 'List', props: {}, children: [node] }} disabled={disabled} activate={activate} render={render} />;
  if (tag !== 'List' && tag !== 'Steps') return null;
  return <List role="group" aria-label={label || undefined}>
    {label && <div className="dc-surface-muted px-3.5 text-xs wrap-anywhere">{label}</div>}
    {(children as ViewNode[]).map((item, index) => {
      const { description, onClick: clickable } = item.props;
      const glyph = icon(item.props.icon);
      const leading = tag === 'Steps' ? <span className="flex items-center gap-2 text-sm tabular-nums">
        {index + 1}{glyph}
      </span> : glyph;
      return <List.Item key={item.id} size="compact" class_name="whitespace-normal wrap-anywhere"
        leading={leading} label={String(item.props.label)}
        description={typeof description === 'string' ? description : undefined}
        disabled={disabled && clickable === true}
        on_click={clickable === true ? () => activate(item.id) : undefined}>
        {item.children.length > 0 ? <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {render(item.children)}
        </div> : null}
      </List.Item>;
    })}
  </List>;
}
