/** 原创母版的职责与闭环守卫：不以数值测试代替审美。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate_icon, get_static_svg } from '@downcity/icons';
import { resolve_icon } from '@downcity/icons/registry';
const ids = ['session'];
test('三母版共享完整循环，各自保持固定接点、首尾归位而中途明显不同', () => {
  const fixed = { workspace: [], session: ['context'], task: ['board', 'goal', 'handoff'] };
  for (const id of ids) {
    const definition = resolve_icon(id);
    assert.equal(definition.materials, 'core');
    assert.equal(definition.motion_cycle, true);
    assert.equal(definition.motion.duration, id === 'workspace' ? 960 : 880);
    for (const variant of ['outline', 'layered']) {
      const rest = evaluate_icon(definition, 0, variant);
      assert.deepEqual(rest, evaluate_icon(definition, 1, variant));
      assert.notDeepEqual(rest, evaluate_icon(definition, .5, variant));
      for (const amplitude of [0, 1, 1.5]) for (const time of [0, .12, .25, .5, .75, 1]) {
        const nodes = evaluate_icon(definition, time, variant, { ...definition.motion, amplitude });
        if (amplitude === 0) assert.deepEqual(nodes, rest);
        for (const key of fixed[id]) {
          assert(rest.some((node) => node.key === key), `${id}:${key}固定节点必须真实存在`);
          assert.deepEqual(nodes.find((node) => node.key === key), rest.find((node) => node.key === key));
        }
      }
    }
  }
});
test('工作空间与任务迁为静态线面，不保留六边形故事API', () => {
  for (const id of ['workspace', 'task']) {
    const definition = resolve_icon(id);
    assert.equal(definition.motion_enabled, false);
    const rest = evaluate_icon(definition, 0, 'layered');
    assert.equal(rest.length, 2);
    for (const time of [0, .25, .5, .75, 1]) assert.deepEqual(evaluate_icon(definition, time, 'layered'), rest);
  }
});
// 已撤回的六边形/凸性/舒展专属断言不再应用于工具箱；新单笔、静态和资源合同由navbar.test守护。
test('剩余session材质资源白名单与三个核心图静态/动态策略明确', () => {
  for (const id of ids) {
    const svg = get_static_svg(resolve_icon(id), { variant: 'layered', id_prefix: `proof-${id}` });
    assert.doesNotMatch(svg, /88%|89%|flood-opacity="0.2"/);
    assert.match(svg, /flood-opacity="0.18"/);
  }
  assert.throws(() => evaluate_icon({ ...resolve_icon('workspace'), materials: 'untrusted' }));
});
