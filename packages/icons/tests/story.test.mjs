/** 产品故事的可验证因果合同：准备不漂底座，跟随不能先于动作；数值不证明审美。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate_icon, default_motion } from '@downcity/icons';
import { resolve_icon } from '@downcity/icons/registry';
const nodes = (id, time, spec = default_motion) => evaluate_icon(resolve_icon(id), time, 'layered', spec);
const path = (id, time, key, spec) => nodes(id, time, spec).find((node) => node.key === key).d;
const numbers = (d) => d.match(/-?\d+(?:\.\d+)?/g).map(Number);
test('三关键物件有预备与跟随，不只从静止线性插到终点', () => {
  const folder_rest = path('folder', 0, 'front');
  const folder_prepare = path('folder', .08, 'front');
  assert(numbers(folder_prepare)[1] < numbers(folder_rest)[1]); // 前板先收口。
  assert.equal(path('folder', .1, 'paper'), path('folder', 0, 'paper'));
  assert.notEqual(path('folder', .55, 'paper'), path('folder', 0, 'paper'));
  assert(numbers(path('inbox', .08, 'letter'))[1] < numbers(path('inbox', 0, 'letter'))[1]);
  assert.equal(path('inbox', .1, 'tray'), path('inbox', 0, 'tray')); // 未进入时不承重。
  assert.notEqual(path('inbox', .5, 'tray'), path('inbox', 0, 'tray'));
  const message_early = numbers(path('message', .1, 'text'));
  const message_rest = numbers(path('message', 0, 'text'));
  assert.equal(message_early[2], message_rest[2]); // 字线长度等气泡行动后再跟进。
  assert.notEqual(path('message', .55, 'text'), path('message', 0, 'text'));
});
test('阶段使用同一合法曲线和部件时段，力度零静止，余韵不泄漏到固定层', () => {
  for (const id of ['folder','file','inbox','message','task-check','terminal','search','copy','check','close']) {
    for (const time of [0,.08,.2,.4,.64,.8,1]) {
      assert.deepEqual(nodes(id,time,{ ...default_motion, amplitude: 0 }), nodes(id,0,{ ...default_motion, amplitude: 0 }));
    }
  }
  const delayed = { ...default_motion, tracks: { front: { start: .4, end: 1 } } };
  assert.equal(path('folder', .3, 'front', delayed), path('folder', 0, 'front', delayed));
  for (const time of [.1,.4,.7,.9]) assert.equal(path('inbox',time,'cavity'),path('inbox',0,'cavity'));
});
