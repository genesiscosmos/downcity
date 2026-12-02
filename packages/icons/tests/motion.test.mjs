/** 通过已编译公开入口守护曲线、部件时段、形变及静态/SSR 同源。 */
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { default_motion, evaluate_motion, cubic_bezier_progress, validate_motion, evaluate_icon, get_static_svg } from "@downcity/icons";
import { folder_definition } from "@downcity/icons/definitions/folder";
import { copy_definition } from "@downcity/icons/definitions/copy";

import { FolderIcon } from "@downcity/icons/react/folder";
const paths = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);

test("贝塞尔真实反解 x、端点、单调性与非法输入", () => {
  assert.equal(cubic_bezier_progress(-1, default_motion.cubic_bezier), 0);
  assert.equal(cubic_bezier_progress(2, default_motion.cubic_bezier), 1);
  for (const time of [0.01, 0.2, 0.5, 0.8, 0.99]) assert(Math.abs(cubic_bezier_progress(time, [0, 0, 1, 1]) - time) < 1e-8);
  let previous = 0;
  for (let i = 0; i <= 100; i++) { const value = cubic_bezier_progress(i / 100, [0, 0, 0, 1]); assert(value >= previous); previous = value; }
  for (const curve of [null, [], [0, 0, 1], [0, 0, 1, 1, 1], [NaN, 0, 1, 1], [-0.1, 0, 1, 1], [0, 2, 1, 1], Array(4)]) assert.throws(() => cubic_bezier_progress(0.5, curve));
  for (const time of [NaN, Infinity, -Infinity, "0.5"]) assert.throws(() => evaluate_motion(default_motion, time));
});

test("有限 MotionSpec 校验与部件独立时段", () => {
  for (const patch of [{ duration: 0 }, { duration: 2001 }, { duration: Infinity }, { amplitude: -0.01 }, { amplitude: 1.51 }, { amplitude: NaN }, { tracks: [] }, { tracks: { unknown: { start: 0, end: 1 } } }, { tracks: { front: { start: 0.5, end: 0.5 } } }, { tracks: { front: { start: -0.1, end: 1 } } }, { tracks: { front: { start: 0, end: 1.1 } } }, { tracks: { front: null } }]) assert.throws(() => validate_motion({ ...default_motion, ...patch }));
  const spec = { ...default_motion, cubic_bezier: [0, 0, 1, 1], tracks: { content: { start: 0.2, end: 0.8 } } };
  assert.equal(evaluate_motion(spec, 0.2).parts.content, 0);
  assert.equal(evaluate_motion(spec, 0.8).parts.content, 1);
  assert(Math.abs(evaluate_motion(spec, 0.5).parts.content - 0.5) < 1e-8);
  assert(Math.abs(evaluate_motion(spec, 0.1).parts.front - 0.1) < 1e-8);
  const default_early = evaluate_motion(default_motion, 0.12);
  assert(default_early.parts.front > 0);
  assert.equal(default_early.parts.content, default_early.parts.front); // 默认轨道本身仍正确，v1 folder不消费动作。
});

test("幅度在几何层生效，打开/进入同构、稳定背板与非整体平移", () => {
  for (const definition of [copy_definition]) {
    const spec = definition.motion;
    const rest = evaluate_icon(definition, 0, "layered", spec);
    assert.deepEqual(evaluate_icon(definition, 1, "layered", { ...spec, amplitude: 0 }), rest);
    const end = evaluate_icon(definition, 1, "layered", spec);
    assert.notDeepEqual(rest, end);
    assert.deepEqual(rest.filter((node) => node.part === "back"), end.filter((node) => node.part === "back"));
    for (const time of [0, 0.12, 0.5, 0.9, 1]) {
      const nodes = evaluate_icon(definition, time, "layered", { ...spec, amplitude: 1.5 });
      assert.deepEqual(nodes.map((node) => [node.key, node.d.replace(/[^a-z]/gi, "")]), rest.map((node) => [node.key, node.d.replace(/[^a-z]/gi, "")]));
    }
  }
  const copy = evaluate_icon(copy_definition, .5, 'layered');
  assert(copy.findIndex((node) => node.key === 'back') < copy.findIndex((node) => node.key === 'front'));
  assert.notDeepEqual(copy, evaluate_icon(copy_definition, 0, 'layered'));
});

test("静态中间帧与 evaluate 同源，覆盖参数的 SSR 首帧一致", () => {
  const spec = { ...default_motion, amplitude: 0.6, duration: 500, cubic_bezier: [0.1, 0.2, 0.8, 1], tracks: { front: { start: 0, end: 0.9 }, content: { start: 0.4, end: 1 } } };
  assert.deepEqual(paths(get_static_svg(folder_definition, { progress: 0.5, variant: "layered", motion_spec: spec })), evaluate_icon(folder_definition, 0.5, "layered", spec).map((node) => node.d));
  for (const motion of ["off", "auto"]) assert.deepEqual(paths(renderToStaticMarkup(createElement(FolderIcon, { state: "open", variant: "layered", motion_spec: spec, motion }))), paths(get_static_svg(folder_definition, { state: "open", variant: "layered", motion_spec: spec })));
  assert.throws(() => get_static_svg(folder_definition, { progress: NaN }));
});
