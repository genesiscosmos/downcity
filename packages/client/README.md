# @downcity/client

Install `@downcity/client` to connect to a running City. `new CityClient()` uses `DC_PLATFORM_ROOT` or `~/.downcity`. Choose a directory with `new CityClient({ endpoint: "./data" })` or use `new CityClient({ endpoint, token })` with an HTTP(S) URL.

```ts
import { CityClient, type CityAPI } from "@downcity/client";

const list_agents = (city: CityAPI) => city.agents.list();
const client = new CityClient();
try {
  const city = await client.city();
  console.log(await list_agents(city));
} finally {
  await client.close();
}
```

`CityAPI` accepts both an owned instance and a proxy. Repeated calls to `client.city()` reuse the connection. `client.close()` releases it and its subscriptions. Accepted work continues on the host. If offline locally, open Desktop or run `downcity on`.
