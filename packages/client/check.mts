/** Both entry points must satisfy the same business contract. */
import { City } from '@downcity/city';
import { CityClient, type CityAPI } from './bin/index.js';
const list = (city: CityAPI) => city.agents.list();
declare const owner: City;
list(owner);
const proxy = await new CityClient().city();
list(proxy);
// @ts-expect-error A connection never owns process lifetime.
proxy.stop();
