/** 可机器守护的设计合同；这些测试不判断审美，只防止细节/动作/语义token回退。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { icon_tokens, static_tokens, default_motion, evaluate_icon, resolve_paint } from '@downcity/icons';
import { icon_definitions, resolve_icon } from '@downcity/icons/registry';
test('统一节奏、六种材质和纯单色无填充轮廓，不再把材质降成轮廓', () => {
  assert.equal(default_motion.duration, icon_tokens.motion.interaction_duration);
  const used_roles = new Set();
  for (const definition of icon_definitions) {
    assert.equal(definition.layered, true);
    if (definition.motion_enabled !== false) assert.equal((definition.motion ?? default_motion).duration, definition.id === 'workspace' ? 960 : definition.materials === 'core' ? 880 : definition.continuous ? icon_tokens.motion.running_duration : definition.materials ? 360 : icon_tokens.motion.interaction_duration);
    for (const variant of ['outline', 'layered']) {
      for (const time of [0, .25, .5, .75, 1]) {
        const nodes = evaluate_icon(definition, time, variant);
        assert(nodes.length <= (definition.materials ? 6 : 5)); // 新研究允许有职责的渐变/接触影，不再用5path预算压平材质。
        for (const node of nodes) {
          if (node.stroke_width !== undefined) assert((definition.motion_enabled === false ? Object.values(static_tokens.stroke) : definition.materials === 'core' ? [0.5,0.75,1,1.1,1.5] : definition.materials ? [0.55,0.7,0.75,1,1.3,1.5] : Object.values(icon_tokens.stroke)).includes(node.stroke_width));
          if (variant === 'outline') {
            assert(node.fill === undefined || node.fill === 'none' || (definition.id === 'more' && node.fill === 'currentColor'));
            assert(node.stroke === undefined || node.stroke === 'currentColor');
          } else for (const role of [node.fill, node.stroke].filter(Boolean)) used_roles.add(role);
        }
      }
    }
  }
  for (const role of ['back', 'edge', 'paper', 'ink', 'front', 'highlight']) {
    assert(used_roles.has(role)); assert.match(resolve_paint(role), /currentColor/);
  }
});
test('v1试绘保持静态，未迁移历史动作继续有中途变化与固定层', () => {
  for (const definition of icon_definitions) {
    for (const variant of ['outline', 'layered']) {
      const rest = evaluate_icon(definition, 0, variant);
      if (definition.motion_enabled === false) {
        for (const time of [.25, .5, .75, 1]) assert.deepEqual(evaluate_icon(definition, time, variant), rest, definition.id);
      } else {
        assert.notDeepEqual(evaluate_icon(definition, .25, variant), rest, definition.id);
        assert.notDeepEqual(evaluate_icon(definition, .5, variant), rest, definition.id);
      }
      const end = evaluate_icon(definition, 1, variant);
      assert(end.every((node) => !/NaN|Infinity/.test(node.d)));
      if (['close', 'check', 'task-check'].includes(definition.id)) {
        // 余韵不改变最终符号；比较数值而非浮点字符串尾数。
        const numeric = (nodes) => nodes.flatMap((node) => node.d.match(/-?\d+(?:\.\d+)?/g).map(Number));
        const before = numeric(rest), after = numeric(end);
        assert.equal(before.length, after.length);
        before.forEach((value, index) => assert(Math.abs(value - after[index]) < 0.0001));
      }
    }
  }
  for (const [id, fixed_part] of [['copy', 'back']]) {
    const definition = resolve_icon(id);
    const rest = evaluate_icon(definition, 0, 'layered');
    assert(rest.some((node) => node.part === fixed_part));
    for (const time of [0, .25, .5, .75, 1]) {
      const frame = evaluate_icon(definition, time, 'layered', { ...default_motion, amplitude: 1.5 });
      assert.deepEqual(frame.filter((node) => node.part === fixed_part), rest.filter((node) => node.part === fixed_part));
    }
    assert.notDeepEqual(rest, evaluate_icon(definition, 1, 'layered'));
  }
});
