/**
 * Read-only charts for validated IUI frames. Geometry is local to the measured
 * viewport; only plain text and numbers from the frame reach the SVG and table.
 * The disclosure preserves full labels and precision for keyboard and screen
 * reader users regardless of available space on the visual axes.
 */
import { useEffect, useRef, useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@downcity/ui';

type ChartProps = {
  /** Validated chart tag; bars are grouped and areas share a zero baseline. */
  kind: 'BarChart' | 'HorizontalBarChart' | 'LineChart' | 'AreaChart' | 'PieChart';
  /** Category names in display order, one per observation in each series. */
  labels: string[];
  /** Aligned data series. Pies have one nonnegative series with a positive total. */
  series: {
    /** Display name for the legend, point descriptions and column heading. */
    name: string;
    /** Finite observations ordered by category, with no missing entries. */
    values: number[];
  }[];
  /** Accessible chart name and visible caption for the exact data. */
  label: string;
};

function chart_color(index: number) {
  if (index < 8) return `var(--chart-${index + 1})`;
  return `color-mix(in srgb, var(--chart-${index - 7}) 65%, var(--background))`;
}

function axis_label(label: string, width: number) {
  const characters = Array.from(label);
  const limit = Math.max(1, Math.floor(width / 11));
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : label;
}

function tick_label(value: number) {
  const rounded = Number(value.toPrecision(3));
  return String(rounded).length > 8 ? rounded.toExponential(2) : String(rounded);
}

function render_pie({ labels, series, label }: ChartProps) {
  const { values } = series[0];
  const total = values.reduce((sum, value) => sum + value, 0);
  let start = 0;
  return (
    <svg role="img" aria-label={label} viewBox="0 0 200 200" style={{ width: '100%', maxWidth: 200, display: 'block', margin: 'auto' }}>
      {values.map((value, index) => {
        if (!value) return null;
        const share = value / total;
        const angle = start * 360 - 90;
        start += share;
        // A stroke twice the radius forms a sector, including a full single slice.
        return (
          <circle key={index} cx={100} cy={100} r={49} fill="none" stroke={chart_color(index)} strokeWidth={98}
            pathLength={1} strokeDasharray={`${share} 1`} transform={`rotate(${angle} 100 100)`}>
            <title>{`${labels[index]}: ${value}`}</title>
          </circle>
        );
      })}
    </svg>
  );
}

/** Measure the container, not the SVG: dense grouped bars can exceed its width. */
function CartesianChart({ kind, labels, series, label }: ChartProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [available, set_available] = useState(360);
  useEffect(() => {
    if (!viewport.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => set_available(Math.floor(entry.contentRect.width)));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);

  const horizontal = kind === 'HorizontalBarChart';
  const bars = horizontal || kind === 'BarChart';
  const values = series.flatMap(item => item.values);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values) || (low === 0 ? 1 : 0); // Give all-zero data a finite scale.
  const left = horizontal ? Math.min(136, Math.max(50, available * 0.26)) : 68;
  const top = 12;
  const minimum_plot = kind === 'BarChart' ? labels.length * (series.length * 2 + 2) : 0;
  const width = Math.max(available, 200, left + minimum_plot + 8);
  const plot_width = width - left - (horizontal ? 36 : 8);
  const plot_height = horizontal ? labels.length * Math.max(28, series.length * 9 + 10) : 180;
  const bottom = top + plot_height;
  const step = (horizontal ? plot_height : plot_width) / labels.length;
  const group = Math.min(step * 0.8, 32 * series.length);
  const slot = group / series.length;
  const thickness = slot * 0.86;
  const label_stride = Math.max(1, Math.ceil(56 / step));

  function position(value: number) {
    const ratio = (value - low) / (high - low);
    return horizontal ? left + ratio * plot_width : bottom - ratio * plot_height;
  }
  const zero = position(0);
  const center = (index: number) => (horizontal ? top : left) + (index + 0.5) * step;
  const ticks = [...new Set([low, low / 2, 0, high / 2, high])];
  const spacing = horizontal ? 68 : 24;
  const visible_ticks = ticks.filter(value => {
    if (value === 0) return true;
    if (Math.abs(position(value) - zero) < spacing) return false;
    const edge = value < 0 ? low : high;
    return value === edge || Math.abs(position(value) - position(edge)) >= spacing;
  });

  return (
    <div ref={viewport} style={{ overflowX: 'auto' }} tabIndex={width > available ? 0 : undefined}>
      <svg width={width} height={bottom + 28} role="img" aria-label={label}
        style={{ display: 'block', fontSize: 11, fill: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
        {visible_ticks.map(value => {
          const at = position(value);
          const stroke = value === 0 ? 'var(--muted-foreground)' : 'var(--divider)';
          return (
            <g key={value}>
              {horizontal ? <line x1={at} x2={at} y1={top} y2={bottom} stroke={stroke} />
                : <line x1={left} x2={left + plot_width} y1={at} y2={at} stroke={stroke} />}
              <text x={horizontal ? at : left - 8} y={horizontal ? bottom + 17 : at + 4} textAnchor={horizontal ? 'middle' : 'end'}>
                {tick_label(value)}
              </text>
            </g>
          );
        })}
        {labels.map((name, index) => {
          if (!horizontal && index % label_stride !== 0) return null;
          const size = horizontal ? left - 10 : Math.min(step * label_stride, 2 * (width - center(index))) - 6;
          return (
            <text key={index} x={horizontal ? left - 8 : center(index)} y={horizontal ? center(index) + 4 : bottom + 17}
              textAnchor={horizontal ? 'end' : 'middle'}>
              {axis_label(name, size)}<title>{name}</title>
            </text>
          );
        })}
        {series.map(({ name, values }, index) => {
          const color = chart_color(index);
          const points = bars ? '' : values.map((value, i) => `${center(i)},${position(value)}`).join(' ');
          return (
            <g key={index} fill={color}>
              {kind === 'AreaChart' && <polygon points={`${center(0)},${zero} ${points} ${center(values.length - 1)},${zero}`} fillOpacity={0.16} />}
              {!bars && <polyline points={points} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />}
              {values.map((value, i) => {
                const at = position(value);
                const title = <title>{`${labels[i]} · ${name}: ${value}`}</title>;
                if (!bars) return <circle key={i} cx={center(i)} cy={at} r={step < 10 ? 1.5 : 3}>{title}</circle>;
                const offset = center(i) - group / 2 + slot * (index + 0.5) - thickness / 2;
                const start = Math.min(zero, at);
                const length = Math.abs(at - zero);
                return (
                  <rect key={i} x={horizontal ? start : offset} y={horizontal ? offset : start}
                    width={horizontal ? length : thickness} height={horizontal ? thickness : length} rx={1.5}>{title}</rect>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** The disclosure is local to the host and submits no IUI events. */
export function IUIChart(props: ChartProps) {
  const { label, kind, series, labels } = props;
  const pie = kind === 'PieChart';
  const legend = pie ? labels : series.map(item => item.name);
  return (
    <figure style={{ margin: 0, minWidth: 0, width: '100%', fontSize: 'var(--ui-font-size-xs)', overflowWrap: 'anywhere' }}>
      {pie ? render_pie(props) : <CartesianChart {...props} />}
      <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '4px 14px', marginBlock: 8 }}>
        {legend.map((name, index) => (
          <span key={index} style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <span style={{ flex: 'none', width: 8, height: 8, borderRadius: 2, backgroundColor: chart_color(index) }} />
            <span title={name} style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', maxWidth: '18ch' }}>{name}</span>
            {pie && <span>{series[0].values[index]}</span>}
          </span>
        ))}
      </div>
      <figcaption>
        <details>
          <summary style={{ cursor: 'pointer', color: 'var(--muted-foreground)', paddingBlock: 4 }}>{label}</summary>
          <Table aria-label={label} tabIndex={0} style={{ fontVariantNumeric: 'tabular-nums' }}>
            <TableHeader><TableRow>
              <TableHead scope="col">{label}</TableHead>
              {series.map(({ name }, index) => <TableHead key={index} scope="col" style={{ textAlign: 'right' }}>{name}</TableHead>)}
            </TableRow></TableHeader>
            <TableBody>
              {labels.map((name, row) => (
                <TableRow key={row}>
                  <TableHead scope="row">{name}</TableHead>
                  {series.map(({ values }, column) => <TableCell key={column} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{values[row]}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </details>
      </figcaption>
    </figure>
  );
}
