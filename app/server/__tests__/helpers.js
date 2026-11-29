/**
 * Test helper: Fastify inject calls must send the loopback Host header, and
 * every /api route except /api/health needs the API token.
 */
export function testClient(app, { token, port = 47831 } = {}) {
  const host = `127.0.0.1:${port}`;

  const call = (options, headers) =>
    app.inject({
      ...options,
      headers: { host, ...headers, ...(options.headers ?? {}) },
    });

  return {
    /** Sends the host and the token. */
    inject(options) {
      return call(options, token ? { 'x-reclastmem-token': token } : {});
    },
    /** Sends only the host; used to assert 401. */
    injectRaw(options) {
      return call(options, {});
    },
  };
}

/** Minimal in-memory credential store for tests. */
export function memoryCredentials(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    async get(name) {
      return map.has(name) ? map.get(name) : null;
    },
    async set(name, value) {
      map.set(name, value);
    },
    async remove(name) {
      return map.delete(name);
    },
    async list() {
      return [...map.keys()].sort();
    },
  };
}
