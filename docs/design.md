# Repo Radar design

**Why:** find useful GitHub repos, and have something fun to watch live. Personal use.

**What it does**
- Top lists for today, this week and this month: description, language, total stars, stars gained.
- Filter by language, topic, text, or "new to the list" (first seen in the last 24 hours).
- Rank and star history per repo. Starts empty, keeps 30 days.
- Live view: trending repos float as bubbles and each new star flies in and lands on its repo, beside a race of who has gained most since the page was opened.
- Shows when data was updated. If a scrape fails, keeps the last good list and says so.

**Not included:** globe, accounts, alerts, server, database.

## Approaches considered
1. **Fork Starquake:** a live globe, but needs an always-on server and token. Rejected: cost and upkeep.
2. **Poll GitHub's public events feed from the browser:** needs a token to be lively, and most events are for repos that are not trending. Rejected.
3. **Static page, scheduled snapshots, live counts via the search API (chosen):** one search request returns exact star counts for the whole list. No server, no token.

## Decisions
- Lists come from scraping github.com/trending, because there is no official API. A page that parses to nothing, or mostly fails to parse, counts as a failure and never replaces good data.
- The collector runs every 4 hours in GitHub Actions and commits JSON to `site/data/`.
- The live view polls every 10 seconds (6 a minute; GitHub allows 10 without a token), pauses in hidden tabs, and backs off when rate limited.
- A star counts only when a repo passes its highest count so far, so un-starring and stale replies cannot inflate totals.
- Plain JavaScript, no dependencies, no build step.
