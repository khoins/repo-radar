# Repo Radar design

**Why:** find useful GitHub repos, and have something fun to watch live. Personal use.

**What it does**
- A blue table of today, this week and this month: description, language, stars gained, growth, total stars. Details and history open beside it, or under the repo on small screens. Night mode is a darker navy and follows the device until switched by hand.
- The 50 and 100 most-starred repos on GitHub.
- Filter by language, topic, text, or "new to the list" (first seen in the last 24 hours).
- Rank and star history per repo. Starts empty, keeps 30 days.
- Live view: today's trending repos, with every star gained drawn as a dot. New stars fly in, land on their repo and stay orange for 45 seconds.
- Shows when data was updated. If a scrape fails, keeps the last good list and says so.

**Not included:** globe, accounts, alerts, server, database.

## Approaches considered
1. **Fork Starquake:** a live globe, but needs an always-on server and token. Rejected: cost and upkeep.
2. **Poll GitHub's public events feed from the browser:** needs a token to be lively, and most events are for repos that are not trending. Rejected.
3. **Static page, scheduled snapshots, live counts via the search API (chosen):** one search request returns exact star counts for the whole list. No server, no token.

## Decisions
- Lists come from scraping github.com/trending, because there is no official API. A page that parses to nothing, or mostly fails to parse, counts as a failure and never replaces good data.
- The collector runs every 4 hours in GitHub Actions and commits JSON to `site/data/`.
- The most-starred list comes from GitHub's search API, which has no stars-gained figures, so it has no history, "new" filter or sorting.
- The table and the live view show stars gained at the last update plus stars counted since. They share one feed, so their numbers agree.
- That feed polls every 10 seconds (6 a minute; GitHub allows 10 without a token), pauses in hidden tabs, and backs off when rate limited.
- A star counts only when a repo passes its highest count so far, so un-starring and stale replies cannot inflate totals.
- The split-flap board was replaced because all-caps flaps were slow to scan and cut names off on phones. Its sound went with it.
- Growth is stars gained divided by what the repo had before, so small, fast risers are easy to find.
- The live view shows today's list only. Mixing in weekly and monthly gains would make the dots misleading.
- Stars land at their real pace, about one every nine seconds, rather than being sped up. When the biggest repo would not fit, a dot stands for more stars and the page says so.
- Orange is kept for stars that just arrived, and for the keyboard focus ring.
- Atkinson Hyperlegible was chosen for reading at small sizes: it keeps 0, O, 8 and B apart. Bricolage Grotesque is for names and headline numbers.
- Plain JavaScript, no dependencies, no build step.
