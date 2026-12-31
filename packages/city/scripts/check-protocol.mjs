/** Test real City projections against the same wire examples consumed by the Go SDK. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { resource } from '../bin/city/rpc/Kernel.js';
import { manifest } from '../bin/city/rpc/Manifest.js';
import { Directory, Project, Records, SessionCommands, public_receipt, capability_snapshot } from '../bin/city/rpc/Resources.js';

const samples = JSON.parse(readFileSync(new URL('../../client/protocol.samples.json', import.meta.url), 'utf8'));
for (const { kind, input, expected } of samples) {
  const actual = kind === 'capabilities' ? capability_snapshot(false, input)
    : public_receipt(input);
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, kind);
}

// 使用真实 TypeScript 代理对照 Go 的参数顺序、缺省值和返回投影，不启动宿主。
const contract = JSON.parse(readFileSync(new URL('../../../go/city/rpc_contract.json', import.meta.url), 'utf8'));
const views = { directory: Directory, session: SessionCommands, project: Project, records: Records };
const keys = Object.entries(manifest).flatMap(([kind, methods]) => Object.keys(methods).map(name => `${kind}.${name}`));
assert.deepEqual(Object.keys(contract), keys);
for (const key of keys) {
  const [kind, method] = key.split('.');
  assert.deepEqual(Object.keys(contract[key].input.fields), Object.keys(manifest[kind][method].shape), key);
}
const calls = JSON.parse(readFileSync(new URL('../../client/rpc.samples.json', import.meta.url), 'utf8'));
for (const { key, args, value, invalid_input, invalid_output } of calls) {
  const [kind, method] = key.split('.');
  const schema = manifest[kind][method];
  assert.equal(schema.safeParse(args).success, !invalid_input, key);
  if (invalid_input) continue;
  const proxy = resource(kind, z.string(), views[kind]).proxy('test', async input => {
    assert.deepEqual(JSON.parse(JSON.stringify(input.args)), args, key);
    return value === undefined ? {} : { value };
  });
  const call = proxy[method](...Object.keys(schema.shape).map(field => args[field]));
  if (invalid_output) await assert.rejects(call, z.ZodError);
  else assert.deepEqual(await call, value, key);
}
