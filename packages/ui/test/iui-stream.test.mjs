/** Exercise the built QuickJS worker through its browser message contract. */
import assert from 'node:assert/strict';
import test from 'node:test';

test('IUI keeps live controls through partial input and checks the final source independently', async () => {
  globalThis.self = globalThis;
  globalThis.location = new URL('https://preview.invalid/iui-worker.js');
  let reply;
  self.postMessage = result => { reply = result; };
  await import('../dist/iui/iui-worker.js');
  async function send(data) {
    reply = undefined;
    await self.onmessage({ data });
    return reply;
  }
  const script = '```iui-js\nconst [n, set_n] = useState(1)\n```\n\n';
  const source = script + '<Button onClick={() => set_n(n + 1)}>Add</Button>';
  assert.equal(await send({ source: '```iui-js\nconst [n,', streaming: true, initial: { n: 3 } }), 'waiting');
  const first = await send({ source, streaming: true });
  assert.equal(first.values.n, 3);
  const click = { id: first.tree[0].id };
  const partial = source + '\n\n<Card>';
  assert.equal(await send({ source: partial, streaming: true }), 'unchanged');
  assert.equal((await send(click)).values.n, 4);
  const complete = partial + '<Text>{n}</Text></Card>';
  assert.equal((await send({ source: complete, streaming: true })).tree.length, 2);
  const duplicate = complete + '\n\n<Stack><Text key="a">A</Text><Text key="a">B</Text></Stack>';
  assert.equal(await send({ source: duplicate, streaming: true }), 'waiting');
  assert.equal((await send(click)).values.n, 5);
  assert.equal(await send({ source: duplicate, streaming: false }), 'duplicate_key');
  assert.equal(await send({ source: partial, streaming: false }), 'invalid_frame');
  const published = await send({ source: complete, streaming: false });
  assert.equal(published.values.n, 5);
  assert.equal(published.tree[0].id, click.id);
});
