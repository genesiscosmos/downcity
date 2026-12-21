/**
 * React-free IUI drawing vocabulary and value checks. The frame validator owns
 * child placement, attribute types and event markers. Here we constrain geometry
 * after expression evaluation and resolve paint only through SDK theme tokens.
 */
import type { ViewNode } from './types';

/** Inject the catalog factory so loading the vocabulary has no runtime cycle. */
export function drawing_components(component: typeof import('./catalog').component) {
  const stroke = { stroke: 'string', strokeWidth: 'number' } as const;
  const paint = { ...stroke, fill: 'string' } as const;
  const position = { x: 'number', y: 'number' } as const;
  return {
    Svg: component({ width: 'number', height: 'number', label: 'string' }, 'nodes'),
    G: component({}, 'nodes', { ...position, rotate: 'number' }),
    SvgAction: component({ label: 'string', onClick: 'function' }, 'nodes', { pressed: 'boolean' }),
    Circle: component({ cx: 'number', cy: 'number', r: 'number' }, 'none', paint),
    Rect: component({ ...position, width: 'number', height: 'number' }, 'none', { ...paint, radius: 'number' }),
    Line: component({ x1: 'number', y1: 'number', x2: 'number', y2: 'number' }, 'none', stroke),
    Path: component({ d: 'string' }, 'none', paint),
    Polyline: component({ points: 'array' }, 'none', stroke),
    Polygon: component({ points: 'array' }, 'none', paint),
    SvgText: component(position, 'text', { fill: 'string', size: 'number', anchor: 'string' }),
  };
}

const colors = new Set([
  'none', 'foreground', 'muted', 'primary', 'background', 'border', 'destructive',
  'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6', 'chart-7', 'chart-8',
]);

/** The validator and renderer share the exact same set of permitted paint names. */
export function drawing_color(value: unknown, fallback: 'foreground' | 'none'): string {
  const name = value === undefined ? fallback : value;
  if (typeof name !== 'string' || !colors.has(name)) throw Error('Invalid IUI drawing color');
  if (name === 'none') return 'none';
  return `var(--${name === 'muted' ? 'muted-foreground' : name})`;
}

function check_range(value: unknown, min = -10000, max = 10000) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw Error(`Expected IUI drawing number in [${min}, ${max}]`);
  }
}

const path_arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/**
 * Consume every character, counting repeated argument sets as separate segments.
 * Sticky patterns never skip over invalid input. Arc flags consume one digit
 * each because SVG permits adjacent flags and coordinates without separators.
 */
function check_path(value: unknown) {
  if (typeof value !== 'string' || value.length > 16000 || !/^[ \t\r\n]*[Mm]/.test(value)) {
    throw Error('IUI path must start with M or m and fit 16000 characters');
  }
  const d = value;
  const number = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
  const flag = /[01]/y;
  let cursor = 0;
  let segments = 0;
  let command = '';
  function skip_space() {
    while (cursor < d.length && /[ \t\r\n]/.test(d[cursor])) cursor++;
  }
  skip_space();
  while (cursor < d.length) {
    if (++segments > 512) throw Error('IUI path exceeds 512 segments');
    const explicit = /[MmLlHhVvCcSsQqTtAaZz]/.test(d[cursor]);
    if (explicit) {
      command = d[cursor++].toUpperCase();
      skip_space();
    } else if (!command || command === 'Z') {
      throw Error('Expected IUI path command');
    }
    for (let index = 0; index < path_arity[command]; index++) {
      if ((!explicit || index > 0) && d[cursor] === ',') {
        cursor++;
        skip_space();
      }
      const arc = command === 'A';
      const pattern = arc && (index === 3 || index === 4) ? flag : number;
      pattern.lastIndex = cursor;
      const match = pattern.exec(d);
      if (!match) throw Error('Invalid IUI path arguments');
      check_range(Number(match[0]), arc && index < 2 ? 0 : -10000);
      cursor = pattern.lastIndex;
      skip_space();
    }
  }
}

/** Check one node; traversal and document-wide budgets belong to validate_frame. */
export function validate_drawing({ tag, props, children }: ViewNode): void {
  if (props.fill !== undefined) drawing_color(props.fill, 'none');
  if (props.stroke !== undefined) drawing_color(props.stroke, 'foreground');
  if (props.strokeWidth !== undefined) check_range(props.strokeWidth, 0, 50);
  switch (tag) {
    case 'Svg': case 'SvgAction': {
      const limit = tag === 'Svg' ? 500 : 200;
      if (typeof props.label !== 'string' || !props.label.trim() || props.label.length > limit) {
        throw Error(`Expected IUI ${tag} label of 1–${limit} characters`);
      }
      if (tag === 'Svg') {
        check_range(props.width, 1, 2000);
        check_range(props.height, 1, 2000);
      }
      break;
    }
    case 'G':
      if (props.x !== undefined) check_range(props.x);
      if (props.y !== undefined) check_range(props.y);
      if (props.rotate !== undefined) check_range(props.rotate, -360, 360);
      break;
    case 'Circle':
      check_range(props.cx);
      check_range(props.cy);
      check_range(props.r, 0);
      break;
    case 'Rect':
      check_range(props.x);
      check_range(props.y);
      check_range(props.width, 0);
      check_range(props.height, 0);
      if (props.radius !== undefined) check_range(props.radius, 0);
      break;
    case 'Line':
      check_range(props.x1);
      check_range(props.y1);
      check_range(props.x2);
      check_range(props.y2);
      break;
    case 'Path': check_path(props.d); break;
    case 'Polyline': case 'Polygon': {
      const points = props.points;
      const minimum = tag === 'Polygon' ? 3 : 2;
      if (!Array.isArray(points) || points.length % 2 || points.length < minimum * 2 || points.length > 1024) {
        throw Error(`Expected ${minimum}–512 coordinate pairs for IUI ${tag}`);
      }
      for (const value of points) check_range(value);
      break;
    }
    case 'SvgText': {
      check_range(props.x);
      check_range(props.y);
      if (props.size !== undefined) check_range(props.size, 8, 72);
      const { anchor } = props;
      if (anchor !== undefined && anchor !== 'start' && anchor !== 'middle' && anchor !== 'end') {
        throw Error('Invalid IUI text anchor');
      }
      if (children.join('').length > 500) throw Error('IUI drawing text exceeds 500 characters');
      break;
    }
  }
}
