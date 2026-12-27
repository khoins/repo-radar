# Repo Radar

Trending GitHub repos for today, this week and this month, with history, filters, and a live view of stars landing as they happen.

## Set up
1. In the repo on GitHub, open **Settings > Pages** and set **Source** to **GitHub Actions**. On the free plan, Pages needs a public repo.
2. Open **Actions > Update and deploy** and choose **Run workflow**. It then runs every four hours.

## How it works
- `scripts/collect.mjs` reads github.com/trending, adds topics from GitHub's search API, and saves to `site/data/`.
- `site/` is the whole website. It has no build step.
- The Live tab asks GitHub's search API for star counts every 10 seconds, directly from your browser. No token needed.

GitHub has no official trending API, so a redesign of its Trending page can break the collector. When that happens the site keeps the last good data and shows a warning, and the workflow run fails. The parser is `parseTrending` in `scripts/lib.mjs`.

## Run locally
Needs Node 22 and Python 3.

    npm test
    npm run collect
    npm run serve
