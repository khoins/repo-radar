# Repo Radar

A sortable table of trending GitHub repos for today, this week and this month, plus the 50 and 100 most-starred. It has history, filters, a night mode, and a live view where every star gained today is a dot and new ones land as they happen.

## Set up
1. In the repo on GitHub, open **Settings > Pages** and set **Source** to **GitHub Actions**. On the free plan, Pages needs a public repo.
2. Open **Actions > Update and deploy** and choose **Run workflow**. It then runs every four hours.

## How it works
- `scripts/collect.mjs` reads github.com/trending, adds topics and the 100 most-starred repos from GitHub's search API, and saves to `site/data/`.
- `site/` is the whole website. It has no build step.
- The open page asks GitHub's search API for star counts every 10 seconds, directly from your browser. No token needed.
- `site/live.js` draws the live view. It uses the same star counts as the table.
- The fonts are Bricolage Grotesque and Atkinson Hyperlegible Next, in `site/fonts/` under the SIL Open Font License.

GitHub has no official trending API, so a redesign of its Trending page can break the collector. When that happens the site keeps the last good data and shows a warning, and the workflow run fails. The parser is `parseTrending` in `scripts/lib.mjs`.

## Run locally
Needs Node 22 and Python 3.

    npm test
    npm run collect
    npm run serve
