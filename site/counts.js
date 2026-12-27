// Asks GitHub's search API for star counts, over and over. Both the board and the live view use this.
const POLL_MS = 10_000;
// Shared by every watcher, so moving between views cannot get around GitHub's limit of 10 searches a minute.
let notBefore = 0;

/**
 * query: the search, already URL-encoded, such as "q=repo:a/b".
 * onCounts gets [[lower-case name, stars], ...]. onError gets a message to show. Returns a function that stops it.
 */
export function watchCounts(query, onCounts, onError) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer;

  async function poll() {
    let wait = POLL_MS;
    notBefore = Date.now() + POLL_MS * 0.7;
    const started = Date.now();
    try {
      const res = await fetch(`https://api.github.com/search/repositories?per_page=100&${query}`,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), cache: 'no-store' });
      if (res.status === 403 || res.status === 429) {
        const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
        wait = Math.min(Math.max(Number(res.headers.get('retry-after')) * 1000, reset || 0, 15_000), 5 * 60_000);
        notBefore = Date.now() + wait;
        throw new Error(`GitHub asked us to slow down. Trying again in ${Math.round(wait / 1000)} seconds.`);
      }
      if (!res.ok) throw new Error(`GitHub returned an error (${res.status}). Trying again soon.`);
      const { items } = await res.json();
      if (signal.aborted) return;
      onCounts(items.map((i) => [i.full_name.toLowerCase(), i.stargazers_count]));
    } catch (e) {
      if (signal.aborted) return;
      onError(e.message.startsWith('GitHub') ? e.message : 'Could not reach GitHub. Trying again soon.');
    }
    timer = setTimeout(poll, Math.max(1000, wait - (Date.now() - started)));
  }

  timer = setTimeout(poll, Math.max(0, notBefore - Date.now()));
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

/** Spreads stars over the gap until the next check, so they do not all land at once. */
export const landingDelay = () => Math.random() * POLL_MS;
export const reposQuery = (names) => `q=${encodeURIComponent(names.map((n) => `repo:${n}`).join(' '))}`;
