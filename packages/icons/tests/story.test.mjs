/** 产品故事的可验证因果合同：准备不漂底座，跟随不能先于动作；数值不证明审美。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate_icon, default_motion } from '@downcity/icons';
import { resolve_icon } from '@downcity/icons/registry';
const nodes = (id, time, spec = default_motion) => evaluate_icon(resolve_icon(id), time, 'layered', spec);
const path = (id, time, key, spec) => nodes(id, time, spec).find((node) => node.key === key).d;
const numbers = (d) => d.match(/-?\d+(?:\.\d+)?/g).map(Number);
test('Navbar线面母版明确静态，不再要求旧故事开封过程', () => {
  for (const id of ['folder','file','inbox','message','search','workspace','task','skill','mail','messenger','memory','web','settings']) {
    assert.equal(resolve_icon(id).motion_enabled, false);
    assert.deepEqual(nodes(id, .55), nodes(id, 0));
  }
});
test('阶段使用同一合法曲线和部件时段，力度零静止，余韵不泄漏到固定层', () => {
  for (const id of ['folder','file','inbox','message','task-check','terminal','search','copy','check','close']) {
    for (const time of [0,.08,.2,.4,.64,.8,1]) {
      assert.deepEqual(nodes(id,time,{ ...default_motion, amplitude: 0 }), nodes(id,0,{ ...default_motion, amplitude: 0 }));
    }
  }
  const delayed = { ...default_motion, tracks: { front: { start: .4, end: 1 } } };
  assert.equal(path('folder', .3, 'front', delayed), path('folder', 0, 'front', delayed));
  for (const time of [.1,.4,.7,.9]) assert.equal(path('copy',time,'back'),path('copy',0,'back'));
});
