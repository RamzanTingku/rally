/**
 * Keeps the free dev servers awake during the day (docs/ENVIRONMENTS.md §5). Render puts a free server to
 * sleep after 15 quiet minutes; Cloudflare runs this every 10. The timer in wrangler.toml sets the hours:
 * all day would use up the free monthly hours, and Render would then switch the servers off.
 */
export const SERVERS = {
  rally: "https://rally-api-dev.onrender.com/health",
  taskflow: "https://taskflow-api-l9nr.onrender.com/health",
};

/** A sleeping server needs up to a minute to answer the first ping of the day. */
const WAIT_MS = 90_000;

async function ping(name, url) {
  const from = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(WAIT_MS) });
    await res.body?.cancel();
    console.log(`${name}: ${res.status} in ${Date.now() - from} ms`);
    return res.ok;
  } catch (e) {
    console.log(`${name}: no answer (${e.name})`);
    return false;
  }
}

export default {
  async scheduled() {
    const names = Object.keys(SERVERS);
    const up = await Promise.all(names.map((n) => ping(n, SERVERS[n])));
    const down = names.filter((_, i) => !up[i]);
    // Shows the run as failed in Cloudflare; the next one tries again.
    if (down.length) throw new Error(`Not answering: ${down.join(", ")}`);
  },
};
