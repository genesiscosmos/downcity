/**
 * Render a validated IUI drawing using a closed set of native SVG elements.
 * Only explicit geometry, semantic paint and escaped text reach the DOM.
 * Actions dispatch a node identity to the local session, never a DOM event.
 */
import type { ReactNode } from 'react';
import { drawing_color } from './drawing_rules';
import type { ViewNode } from './types';

type DrawingProps = {
  /** Validated Svg root with its complete drawing subtree. */
  node: ViewNode;
  /** Suppress pointer and keyboard activation while the session is locked. */
  disabled: boolean;
  /** Dispatch a local onClick binding by the SvgAction identity in this frame. */
  activate: (id: string) => void;
};

/** Keep the root a group rather than an image so child buttons remain accessible. */
export function IUIDrawing({ node, disabled, activate }: DrawingProps) {
  const width = node.props.width as number;
  const height = node.props.height as number;

  function render(item: ViewNode | string): ReactNode {
    if (typeof item === 'string') return null;
    const { id, tag, props, children } = item;
    const x = props.x as number;
    const y = props.y as number;
    switch (tag) {
      case 'G':
        return (
          <g key={id} transform={`translate(${x ?? 0} ${y ?? 0}) rotate(${props.rotate ?? 0})`}>
            {children.map(render)}
          </g>
        );
      case 'SvgAction':
        return (
          <g key={id} role="button" tabIndex={disabled ? -1 : 0} aria-label={props.label as string}
            aria-disabled={disabled} aria-pressed={props.pressed as boolean | undefined}
            style={{ cursor: disabled ? 'default' : 'pointer', outline: 'none' }}
            onClick={event => {
              event.stopPropagation();
              if (!disabled) activate(id);
            }}
            onKeyDown={event => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              event.stopPropagation();
              if (!disabled && !event.repeat) activate(id);
            }}>
            {children.map(render)}
          </g>
        );
      case 'SvgText':
        return (
          <text key={id} x={x} y={y} fill={drawing_color(props.fill, 'foreground')}
            fontSize={(props.size as number) ?? 14} textAnchor={(props.anchor ?? 'start') as 'start' | 'middle' | 'end'}>
            {children.join('')}
          </text>
        );
    }

    const fill = drawing_color(props.fill, 'none');
    // 填色图形无需额外轮廓；线条、空心图形和指定了线宽的轮廓默认使用前景色。
    const outline = fill === 'none' || props.strokeWidth !== undefined;
    const stroke = drawing_color(props.stroke, outline ? 'foreground' : 'none');
    const stroke_width = (props.strokeWidth as number) ?? 2;
    switch (tag) {
      case 'Circle':
        return <circle key={id} cx={props.cx as number} cy={props.cy as number} r={props.r as number}
          fill={fill} stroke={stroke} strokeWidth={stroke_width} />;
      case 'Rect':
        return <rect key={id} x={x} y={y} width={props.width as number} height={props.height as number}
          rx={(props.radius as number) ?? 0} fill={fill} stroke={stroke} strokeWidth={stroke_width} />;
      case 'Line':
        return <line key={id} x1={props.x1 as number} y1={props.y1 as number} x2={props.x2 as number}
          y2={props.y2 as number} stroke={stroke} strokeWidth={stroke_width} strokeLinecap="round" />;
      case 'Path':
        return <path key={id} d={props.d as string} fill={fill} stroke={stroke} strokeWidth={stroke_width} />;
      case 'Polyline':
        return <polyline key={id} points={(props.points as number[]).join(' ')}
          fill="none" stroke={stroke} strokeWidth={stroke_width} />;
      case 'Polygon':
        return <polygon key={id} points={(props.points as number[]).join(' ')}
          fill={fill} stroke={stroke} strokeWidth={stroke_width} />;
      default: return null;
    }
  }

  return (
    <svg role="group" aria-label={node.props.label as string} viewBox={`0 0 ${width} ${height}`}
      width={width} height={height} style={{ display: 'block', width: '100%', maxWidth: width, height: 'auto', marginInline: 'auto' }}>
      {node.children.map(render)}
    </svg>
  );
}
