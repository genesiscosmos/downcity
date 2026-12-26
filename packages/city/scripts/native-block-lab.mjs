/** 仅供离线实验：以固定可信样例模拟原生批准，不接受外部工程或接入正式安装入口。 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile_block } from '@downcity/city/block/build';
import { set_block_origin } from '../bin/block/BlockOrigin.js';
import { listen_socket } from '../bin/block/projects/ProjectSocket.js';

/** 本实验只使用当前工作树 SDK 和 Node 内置模块，无可变第三方依赖。 */
function version_of({ name, source, esm }) {
  return createHash('sha256').update(JSON.stringify(['native-node-v1', name, 'index.ts', source, esm])).digest('hex');
}

/** 静态构建与加载分开，批准前不 import。 */
export async function preview(t, name, source) {
  const root = await mkdtemp(new URL('./.native-', import.meta.url));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entry = join(root, 'index.ts');
  await writeFile(entry, source);
  const esm = await compile_block({ name, entry });
  return Object.freeze({ name, source, esm, version: version_of({ name, source, esm }) });
}

/** 批准值由测试宿主单独传入，重新核对内存里的实际产物，再写入本次加载的私有目录。 */
export async function install(t, city, { name, source, esm }, approval, network) {
  const version = version_of({ name, source, esm });
  if (approval?.execution !== 'native' || approval.version !== version) throw Error('native_approval_mismatch');
  const dir = await mkdtemp(new URL('./.load-', import.meta.url));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, version + '.mjs');
  await writeFile(file, esm, { flag: 'wx', mode: 0o400 });
  const { default: Definition } = await import(pathToFileURL(file));
  const open = (url, frame, receive, signal) => {
    if (!network) throw Error('lab_network_missing');
    void listen_socket(signal, () => network.connect({ url }, name, version, signal), async () => ({
      frame, capture: () => async message => receive(message),
    }));
  };
  const block = new Definition(undefined, open);
  if (block.name !== name) throw Error('native_name_mismatch');
  set_block_origin(block, { source: 'project', execution: 'host', version });
  await city.host.blocks.add(block);
  return block;
}
