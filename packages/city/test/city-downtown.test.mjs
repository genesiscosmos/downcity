/** 在 HTTP 协议边界验证共享 Downtown 的来源身份与独立释放。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Downtown } from '@downcity/downtown';
import { City } from '../bin/index.js';
import { migrate_desktop_deployment } from '../bin/local/runtime/DesktopDeployment.js';

test('两个 City 分别标记请求来源，关闭其一不影响共享服务', async () => {
  const origins = [];
  const downtown = new Downtown({
    id: 'shared', url: 'https://fixture.invalid', user_token: 'fixture',
    fetch: async (url, init) => {
      assert.equal(new URL(url).pathname, '/v1/services');
      origins.push(new Headers(init.headers).get('x-downcity-city-id'));
      return Response.json({ items: [] });
    },
  });
  const first = new City({ downtown });
  const second = new City({ downtown });
  try {
    for (const options of [{}, { downtown: [downtown] }, { downtown, town: {} }]) {
      assert.throws(() => new City(options), TypeError);
    }
    await Promise.all([first.start(), second.start()]);
    const expected = [first.host.city_id, second.host.city_id];
    assert.notEqual(...expected);
    assert.equal((await first.downtown.services.list()).sources[0].status, 'available');
    await first.close();
    await assert.rejects(first.downtown.services.list());
    assert.equal((await second.downtown.services.list()).sources[0].status, 'available');
    assert.deepEqual(origins, expected);
  } finally {
    await Promise.all([first.close(), second.close()]);
    await downtown.dispose();
  }
});

test('已有部署不能静默丢弃扩展服务', async () => {
  await assert.rejects(migrate_desktop_deployment({
    settings: { get: key => key === 'desktop.model_deployment' ? { version: 1 } : undefined },
    town_connections: { list: () => [{ source: 'extension' }] },
  }), /desktop_extension_requires_service_migration/);
});
