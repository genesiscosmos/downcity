/** Compile-only consumer contract for ownership and dynamic endpoint narrowing. */
import { City } from '../bin/index.js';
declare const endpoint: string;
const owner = new City({ name: 'embedded' });
owner.host;
owner.models;
const local = new City({ endpoint: '/tmp/example' });
local.watch;
local.stop;
// @ts-expect-error A connection does not own the host.
local.host;
const remote = new City({ endpoint: 'https://example.com' });
// @ts-expect-error A remote client cannot shut down the host.
remote.stop();
// @ts-expect-error Local management is unavailable remotely.
remote.watch;
// @ts-expect-error Model registration belongs to the owner.
remote.models;
const target = new City({ endpoint });
// @ts-expect-error An arbitrary string is not necessarily a directory.
target.stop();
if (target.mode === 'local') target.stop();
