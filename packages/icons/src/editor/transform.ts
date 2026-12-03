/**
 * 对内置绝对 SVG 路径做缩放与平移，保持主体和装饰为同一构图。
 * 直接更新路径并移除过时模板参数，连续编辑不会被模板重建覆盖。
 * 内置圆弧均无旋转；无法无损处理的相对路径或旋转弧保持原样。
 */
import type {Shape} from "../types/shapes";
import type {Spec} from "../types/generate";
const ARITY: Record<string, number> = {M:2,L:2,H:1,V:1,C:6,S:4,Q:4,T:2,A:7,Z:0};
export function transform_foreground(shapes: Shape[], spec: Spec): Shape[] {
  const sx = spec.narrow ? 0.8 : spec.wide ? 1.18 : spec.small ? 0.86 : spec.big ? 1.14 : 1;
  const sy = spec.big ? 1.12 : spec.small ? 0.86 : 1;
  const dy = spec.down ? 34 : spec.up ? -34 : 0;
  const tx = 211 * (1 - sx), ty = 211 * (1 - sy) + dy;
  return shapes.map(shape => {
    if (shape.role === "field" || shape.role === "user" || (spec.hook && shape.role !== "hook")) return shape;
    const d = transform_path(shape.d, sx, sy, tx, ty);
    return d === null ? shape : {...shape, d, tune: undefined};
  });
}
function transform_path(path: string, sx: number, sy: number, tx: number, ty: number): string | null {
  if (/[mlhvcsqtaz]/.test(path)) return null;
  let valid = true;
  const result = path.replace(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/g, (_segment, command: string, body: string) => {
    const numbers = (body.match(/[-+]?(?:\d*\.?\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    const arity = ARITY[command];
    if (arity === 0) return command;
    if (!numbers.length || numbers.length % arity !== 0) {valid = false; return "";}
    for (let start = 0; start < numbers.length; start += arity) {
      if (command === "A") {
        if (numbers[start + 2] !== 0) {valid = false; return "";}
        numbers[start] *= sx; numbers[start + 1] *= sy;
        numbers[start + 5] = numbers[start + 5] * sx + tx;
        numbers[start + 6] = numbers[start + 6] * sy + ty;
      } else if (command === "H") numbers[start] = numbers[start] * sx + tx;
      else if (command === "V") numbers[start] = numbers[start] * sy + ty;
      else for (let index = start; index < start + arity; index += 2) {
        numbers[index] = numbers[index] * sx + tx;
        numbers[index + 1] = numbers[index + 1] * sy + ty;
      }
    }
    return `${command} ${numbers.map(value => Number(value.toFixed(2))).join(" ")} `;
  });
  return valid ? result.trim() : null;
}
