/** React-free JSX vocabulary shared by the parser, frame validator and model reference. */
import { icon_names } from './rich_rules';
import { drawing_components } from './drawing_rules';

type Field = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function';
type Component = {
  /** Attributes required in authored JSX, including local event bindings. */
  required: Record<string, Field>;
  /** Optional attributes; omission selects the renderer default. */
  optional: Record<string, Field>;
  /** Permitted child content, checked again after evaluating dynamic expressions. */
  children: 'nodes' | 'text' | 'none';
};

export function component(required: Component['required'] = {}, children: Component['children'] = 'none', optional: Component['optional'] = {}): Component {
  return { required, optional, children };
}

const text = component({}, 'text');
const input = component({ label: 'string', value: 'string', onChange: 'function' });
const toggle = component({ label: 'string', checked: 'boolean', onChange: 'function' });
const choice = component({ label: 'string', value: 'string', options: 'array', onChange: 'function' });
const chart = component({ label: 'string', labels: 'array', series: 'array' });

const panels = component({ label: 'string', value: 'string', onChange: 'function' }, 'nodes');
const panel = component({ label: 'string', value: 'string' }, 'nodes');
const drawing = drawing_components(component);

const paged = component({ label: 'string', index: 'number', onChange: 'function' }, 'nodes');
const list = component({}, 'nodes', { label: 'string' });

export const catalog = {
  Icon: component({ name: 'string' }, 'none', { label: 'string' }),
  Metric: component({ label: 'string', value: 'string' }, 'none', { description: 'string', trend: 'number' }),
  List: list,
  Steps: list,
  ListItem: component({ label: 'string' }, 'nodes', { description: 'string', icon: 'string', onClick: 'function' }),
  DatePicker: component(input.required, 'none', { min: 'string', max: 'string' }),
  CheckboxGroup: component({ ...choice.required, value: 'array' }),
  ImageGallery: paged,
  Carousel: paged,
  Slide: component({ label: 'string' }, 'nodes'),
  Tabs: panels,
  TabItem: panel,
  Accordion: panels,
  AccordionItem: panel,
  Image: component({ src: 'string', alt: 'string' }),
  ...drawing,
  Stack: component({}, 'nodes', { direction: 'string', align: 'string', distribute: 'string' }),
  Card: component({}, 'nodes', { title: 'string', description: 'string' }),
  Separator: component(),
  Text: text,
  Badge: text,
  Button: component({}, 'text', { onClick: 'function', action: 'object', submit: 'object' }),
  Input: input,
  Textarea: input,
  Checkbox: toggle,
  Switch: toggle,
  Select: choice,
  Selector: component(choice.required, 'none', { hideLabel: 'boolean' }),
  RadioGroup: choice,
  Slider: component({ label: 'string', value: 'number', onChange: 'function' }, 'none', { min: 'number', max: 'number', step: 'number' }),
  EditableTable: component({ label: 'string', columns: 'array', rows: 'array', onChange: 'function' }),
  Table: component({ columns: 'array', rows: 'array' }),
  BarChart: chart,
  HorizontalBarChart: chart,
  LineChart: chart,
  AreaChart: chart,
  PieChart: chart,
};

export type ComponentName = keyof typeof catalog;

/** 编译声明和 Worker 帧必须遵守相同的单一行为约束。 */
export function check_button(has: (name: string) => boolean) {
  if (Object.keys(catalog.Button.optional).filter(has).length !== 1) {
    throw new SyntaxError('Button requires exactly one of onClick, action or submit');
  }
}

/** Markdown is internal only. Never resolve model-supplied names on the prototype. */
export function definition(tag: string): Component {
  if (!Object.hasOwn(catalog, tag)) throw new SyntaxError(`Unknown IUI component: ${tag}`);
  return catalog[tag as ComponentName];
}

/** Structural wrappers accept only direct items, including when built by map or conditionals. */
const collections = new Map<string, readonly [string, number]>([
  ['Tabs', ['TabItem', 32]], ['Accordion', ['AccordionItem', 32]],
  ['List', ['ListItem', 50]], ['Steps', ['ListItem', 50]],
  ['Carousel', ['Slide', 16]], ['ImageGallery', ['Image', 16]],
]);
const item_tags = new Set([...collections.values()].map(([name]) => name).filter(name => name !== 'Image'));

export function item_limit(tag: string) {
  return collections.get(tag)?.[1];
}

export function accepts_text(tag: string) {
  return !collections.has(tag) && !['Svg', 'G', 'SvgAction'].includes(tag);
}

/** The same containment rule applies to authored JSX and dynamically constructed children. */
export function check_child(parent: string, tag: string) {
  const graphic = Object.hasOwn(drawing, tag) && tag !== 'Svg';
  const in_drawing = parent === 'Svg' || parent === 'G' || parent === 'SvgAction';
  const expected = collections.get(parent)?.[0];
  if (graphic !== in_drawing || (expected ? tag !== expected : item_tags.has(tag))) {
    throw new SyntaxError(`Invalid ${tag} inside ${parent}`);
  }
}

/** 编译时只检查已知值；动态表达式在每帧渲染前按相同规则复核。 */
export function check_stack(direction: unknown, align: unknown, distribute: unknown) {
  if (direction !== undefined && direction !== 'row' && direction !== 'column') throw new SyntaxError('Expected row or column');
  if (align !== undefined && align !== 'center') throw new SyntaxError('Expected Stack align="center"');
  if (distribute !== undefined && (distribute !== 'equal' || direction === 'column')) {
    throw new SyntaxError('Stack distribution requires direction="row" and distribute="equal"');
  }
}

/** Group matching signatures to keep model instructions compact. */
export function iui_signatures(): string {
  const groups = new Map<Component, string[]>();
  for (const [tag, spec] of Object.entries(catalog)) {
    const names = groups.get(spec) ?? [];
    names.push(tag);
    groups.set(spec, names);
  }
  return Array.from(groups, ([spec, names]) => {
    const fields = [
      ...Object.entries(spec.required).map(([name, kind]) => `${name}:${kind}`),
      ...Object.entries(spec.optional).map(([name, kind]) => `${name}?:${kind}`),
    ];
    return `- ${names.join(' / ')} (${fields.join(', ')}); children: ${spec.children}`;
  }).join('\n') + `\nAllowed Icon names and ListItem icons: ${icon_names.join(', ')}.`;
}
