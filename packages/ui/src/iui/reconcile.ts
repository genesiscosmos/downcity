/** Reuse unchanged, validated subtrees across structured clones. Keys identify siblings, not positions. */
import type { Tree, ViewNode } from './types';

/** Only plain, bounded JSON reaches this comparison. Object field order is not significant. */
function same_value(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((item, index) => same_value(item, right[index]));
  }
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) && same_value(Reflect.get(left, key), Reflect.get(right, key)));
}

/** Only mutate the incoming clone, never an object already observed by React. */
export function reconcile_tree(previous: Tree, incoming: Tree): Tree {
  let by_id: Map<string, ViewNode> | undefined;
  let unchanged = previous.length === incoming.length;
  for (const [index, next] of incoming.entries()) {
    const current = previous[index];
    if (typeof next !== 'string') {
      let prior = typeof current === 'object' ? current : undefined;
      if (prior?.id !== next.id) {
        by_id ??= new Map(previous.flatMap(item => typeof item === 'string' ? [] : [[item.id, item] as const]));
        prior = by_id.get(next.id);
      }
      if (prior && prior.tag === next.tag) {
        next.children = reconcile_tree(prior.children, next.children);
        if (next.children === prior.children && same_value(prior.props, next.props)) incoming[index] = prior;
      }
    }
    if (current !== incoming[index]) unchanged = false;
  }
  return unchanged ? previous : incoming;
}
