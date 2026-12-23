/** Treat even JSON returned by the guest as untrusted. No component receives a props spread. */
import { validate_drawing } from './drawing_rules';
import { icon_names } from './rich_rules';
import { accepts_text, check_child, check_stack, definition, item_limit } from './catalog';
import type { Frame, Tree, ViewNode } from './types';

function require_valid(value: unknown): asserts value {
  if (!value) throw Error('Invalid IUI frame');
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function validate_json(value: unknown, depth = 0) {
  require_valid(depth <= 64);
  if (typeof value === 'number') require_valid(Number.isFinite(value));
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    require_valid(!['constructor', '__proto__', 'prototype'].includes(key));
    validate_json(child, depth + 1);
  }
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

/** A calendar day is local data. Compare canonical dates without browser timezone conversions. */
function calendar_day(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value);
}

const icons = new Set<string>(icon_names);

/** Check computed data before mapping it to the SDK. Structural bounds also limit DOM size. */
function validate_props({ tag, props, children }: ViewNode, labels: string[]) {
  require_valid(typeof tag === 'string' && Array.isArray(children));
  const spec = definition(tag === 'Markdown' ? 'Text' : tag);
  if (spec.children === 'none') require_valid(!children.length);
  if (spec.children === 'text') require_valid(children.every(child => typeof child === 'string'));
  for (const field of Object.keys(spec.required)) require_valid(Object.hasOwn(props, field));
  for (const [name, field] of Object.entries(props)) {
    const expected = Object.hasOwn(spec.required, name) ? spec.required[name] : spec.optional[name];
    if (expected === 'function') require_valid(field === true);
    else if (expected === 'array') require_valid(Array.isArray(field));
    else if (expected === 'object') require_valid(record(field));
    else require_valid(expected === typeof field);
  }
  const { direction, label, data, min = 0, max = 100, step = 1, value, options, columns, rows, series } = props;
  if ('label' in props) require_valid(nonempty(label));
  switch (tag) {
    case 'Stack': check_stack(direction ?? 'column', props.align, props.distribute); break;
    case 'Slider':
      require_valid(typeof min === 'number' && typeof max === 'number' && typeof step === 'number' && typeof value === 'number');
      require_valid(min < max && value >= min && value <= max && step > 0 && (max - min) / step <= 1e6);
      break;
    case 'Icon': require_valid(icons.has(String(props.name))); break;
    case 'ListItem': require_valid(props.icon === undefined || icons.has(String(props.icon))); break;
    case 'Metric': require_valid(nonempty(value)); break;
    case 'DatePicker': {
      const start = props.min ?? '0001-01-01';
      const end = props.max ?? '9999-12-31';
      require_valid(calendar_day(start) && calendar_day(end) && start <= end);
      require_valid(value === '' || (calendar_day(value) && start <= value && value <= end));
      break;
    }
    case 'ImageGallery': case 'Carousel': {
      const index = props.index;
      require_valid(typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < children.length);
      break;
    }
    case 'Select': case 'RadioGroup': case 'Selector': case 'CheckboxGroup': {
      require_valid(Array.isArray(options) && options.length >= 1 && options.length <= 50);
      const values = new Set<string>();
      for (const item of options) {
        require_valid(record(item) && Object.keys(item).length === 2 && nonempty(item.label) && nonempty(item.value));
        require_valid(!values.has(item.value));
        values.add(item.value);
      }
      if (tag === 'CheckboxGroup') {
        require_valid(Array.isArray(value) && value.length <= values.size && new Set(value).size === value.length);
        require_valid(value.every(entry => typeof entry === 'string' && values.has(entry)));
      } else require_valid(typeof value === 'string' && values.has(value));
      break;
    }
    case 'EditableTable': {
      require_valid(Array.isArray(columns) && columns.length >= 1 && columns.length <= 12 && columns.every(nonempty));
      require_valid(Array.isArray(rows) && rows.length <= 100);
      const ids = new Set<string>();
      for (const row of rows) {
        require_valid(record(row) && Object.keys(row).length === 2 && nonempty(row.id) && row.id.length <= 128 && !ids.has(row.id));
        ids.add(row.id);
        require_valid(Array.isArray(row.cells) && row.cells.length === columns.length);
        require_valid(row.cells.every(cell => typeof cell === 'string' && cell.length <= 2048));
      }
      break;
    }
    case 'Table':
      // 对照表首列可用作行标题，左上角允许留空。列身份由位置决定。
      require_valid(Array.isArray(columns) && columns.length >= 1 && columns.length <= 16);
      require_valid(columns.every((header, index) => nonempty(header) || (index === 0 && header === '')));
      require_valid(Array.isArray(rows) && rows.length <= 200);
      for (const row of rows) {
        require_valid(Array.isArray(row) && row.length === columns.length);
        require_valid(row.every(cell => cell === null || ['string', 'number', 'boolean'].includes(typeof cell)));
      }
      break;
    case 'BarChart': case 'HorizontalBarChart': case 'LineChart': case 'AreaChart': case 'PieChart': {
      const categories = props.labels;
      const pie = tag === 'PieChart';
      const limit = pie ? 10 : tag === 'HorizontalBarChart' ? 20 : 60;
      require_valid(Array.isArray(categories) && categories.length >= 1 && categories.length <= limit && categories.every(nonempty));
      require_valid(Array.isArray(series) && series.length >= 1 && series.length <= (pie ? 1 : 5));
      for (const group of series) {
        require_valid(record(group) && Object.keys(group).length === 2 && nonempty(group.name) && Array.isArray(group.values));
        require_valid(group.values.length === categories.length);
        require_valid(group.values.every(n => typeof n === 'number' && Math.abs(n) <= 1e12 && (!pie || n >= 0)));
        if (pie) require_valid(group.values.some(n => n > 0));
      }
      break;
    }
    case 'Submit': require_valid(typeof label === 'string' && labels.includes(label) && record(data)); break;
  }
}

/** Panels are controlled by guest state. Never silently select a different value on the host. */
function validate_panels(node: ViewNode) {
  const values = new Set<string>();
  for (const child of node.children) {
    require_valid(typeof child !== 'string' && nonempty(child.props.value) && !values.has(child.props.value));
    values.add(child.props.value);
  }
  const selected = node.props.value;
  require_valid(typeof selected === 'string' && (values.has(selected) || (node.tag === 'Accordion' && selected === '')));
}

export function validate_frame(frame: Frame, labels: string[], images: string[], actions: import('./types').IUIButtonAction[] = []): Frame {
  validate_json(frame);
  require_valid(record(frame.values));
  const ids = new Set<string>();
  let count = 0;
  let image_count = 0;
  // Enforce document limits before isolating component faults. A rejected subtree still counts.
  function inspect(tree: Tree) {
    require_valid(Array.isArray(tree));
    for (const item of tree) {
      require_valid(++count <= 1000);
      if (typeof item === 'string') continue;
      const { id, tag, props, children } = item;
      require_valid(typeof id === 'string' && id.length <= 1024 && !ids.has(id) && record(props));
      ids.add(id);
      if (tag === 'Image') require_valid(++image_count <= 16 && nonempty(props.src) && images.includes(props.src));
      if (tag === 'Submit') require_valid(nonempty(props.label) && labels.includes(props.label));
      if (tag === 'Button') {
        require_valid(Object.hasOwn(props, 'onClick') !== Object.hasOwn(props, 'action'));
        if (Object.hasOwn(props, 'action')) {
          require_valid(record(props.action) && children.length === 1 && typeof children[0] === 'string');
          const declaration = JSON.stringify({ label: children[0], ...props.action });
          require_valid(!Object.hasOwn(props.action, 'label') && actions.some(entry => JSON.stringify(entry) === declaration));
        }
      }
      inspect(children);
    }
  }
  inspect(frame.tree);
  let incomplete = false;
  function visit(tree: Tree, parent: string, in_action = false) {
    for (const [position, item] of tree.entries()) {
      if (typeof item === 'string') {
        require_valid(accepts_text(parent));
        continue;
      }
      const { id, tag, children } = item;
      try {
        validate_props(item, labels);
        check_child(parent, tag);
        const limit = item_limit(tag);
        if (limit) require_valid(children.length >= 1 && children.length <= limit);
        if (tag === 'Image') require_valid(nonempty(item.props.alt));
        if (tag === 'SvgAction') require_valid(!in_action && children.length > 0);
        if (tag === 'Svg' || parent === 'Svg' || parent === 'G' || parent === 'SvgAction') validate_drawing(item);
        visit(children, tag, in_action || tag === 'SvgAction');
        if (tag === 'Tabs' || tag === 'Accordion') validate_panels(item);
      } catch (error) {
        // Typed children (e.g. SVG geometry or tab items) cannot be replaced individually.
        if (!accepts_text(parent)) throw error;
        tree[position] = { id, tag: 'Invalid', props: {}, children: [] };
        incomplete = true;
      }
    }
  }
  visit(frame.tree, 'document');
  return { tree: frame.tree, values: frame.values, incomplete };
}
