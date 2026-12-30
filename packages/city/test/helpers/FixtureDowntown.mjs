/** 普通 City 用例不允许发出网络请求，每个用例独立持有服务身份。 */
import { Downtown } from '@downcity/downtown';
import { after } from 'node:test';

export function fixture_downtown() {
  const downtown = new Downtown({
    id: 'fixture', url: 'https://fixture.invalid',
    fetch: async () => { throw new Error('Unexpected Downtown request'); },
  });
  after(() => downtown.dispose());
  return downtown;
}
