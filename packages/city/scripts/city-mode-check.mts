/** Ownership is determined by the constructor, never by endpoint inference. */
import { City, type CityAPI } from '../bin/index.js';
import type { Downtown } from '@downcity/downtown';
declare const downtown: Downtown;
const owner: CityAPI = new City({ downtown });
new City({ name: 'embedded', downtown }).models;
owner.downtown.ai.list();
// @ts-expect-error A City always has one injected Downtown.
new City();
// @ts-expect-error An owner cannot select a second service target.
new City({ downtown, town: {} });
// @ts-expect-error A business view cannot dispose of shared services.
owner.downtown.dispose();
// @ts-expect-error Only CityClient accepts endpoints.
new City({ downtown, endpoint: '/tmp/example' });
// @ts-expect-error Business interfaces cannot stop their owner.
owner.stop();
