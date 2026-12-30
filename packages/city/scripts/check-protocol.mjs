/** Test real City projections against the same wire examples consumed by the Go SDK. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { public_receipt, capability_snapshot } from '../bin/city/rpc/Resources.js';

const samples = JSON.parse(readFileSync(new URL('../../client/protocol.samples.json', import.meta.url), 'utf8'));
for (const { kind, input, expected } of samples) {
  const actual = kind === 'capabilities' ? capability_snapshot(false, input)
    : public_receipt(input);
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, kind);
}
