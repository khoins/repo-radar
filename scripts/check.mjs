// Runs after deploy, so a failed scrape still publishes its warning but turns the run red.
import { readFile } from 'node:fs/promises';
const { lists } = JSON.parse(await readFile('site/data/latest.json', 'utf8'));
const bad = Object.entries(lists).filter(([, l]) => l.error);
for (const [p, l] of bad) console.log(`::error::${p}: ${l.error}`);
process.exitCode = bad.length ? 1 : 0;
