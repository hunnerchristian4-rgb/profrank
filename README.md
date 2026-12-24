# ProfRank 🎓

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25614973.svg)](https://doi.org/10.5281/zenodo.25614973)
[![GHCR](https://img.shields.io/badge/GHCR-profrank--mcp-blue?logo=github)](https://github.com/hunnerchristian4-rgb/profrank/pkgs/container/profrank-mcp)
[![Docker](https://img.shields.io/badge/Docker-ghcr.io%2Fhunnerchristian4--rgb%2Fprofrank--mcp-2496ED?logo=docker&logoColor=white)](https://github.com/hunnerchristian4-rgb/profrank/pkgs/container/profrank-mcp)
[![AlternativeTo](https://img.shields.io/badge/AlternativeTo-profrank--mcp-lightgrey)](https://alternativeto.net/software/profrank-mcp/)
[![GitHub stars](https://img.shields.io/github/stars/hunnerchristian4-rgb/profrank?style=social)](https://github.com/hunnerchristian4-rgb/profrank/stargazers)

**RateMyProfessors rankings for every college on Earth — inside Claude, in your browser, everywhere.**

PittRank ranked one school. ProfRank is the same weighted scoring for **any school, any professor, any course** — as an MCP server, a Chrome extension, a Claude skill, and a plugin. Zero dependencies. MIT.

```
You:    Who's the best Chemistry professor at Pitt?
Claude: 1. George Bandik — 4.578 weighted (391 ratings, 82% would take again)
        2. Jaclyn Powell — 4.030 (47 ratings)
        3. Justin Belardi — 3.979 (135 ratings)
```

## Why weighted?

Raw averages lie. A 5.0 from 2 ratings is not better than a 4.6 from 391.

```
weighted = (avgRating × n + 3.7 × 10) / (n + 10)
```

Bayesian shrinkage toward a 3.7 prior — the exact formula behind [pittrank.me](https://pittrank.me). Small samples get pulled to the mean until they earn their score.

## Quick start (MCP)

```bash
claude mcp add profrank -- npx -y profrank-mcp
```

Or Claude Desktop config:

```json
{ "mcpServers": { "profrank": { "command": "npx", "args": ["-y", "profrank-mcp"] } } }
```

### Tools

| Tool | What it does |
|---|---|
| `search_schools` | Find any college/university worldwide |
| `search_professors` | Find professors by name, optionally per school |
| `rank_professors` | Rank a school's professors, filter by course or department |
| `compare_professors` | Head-to-head: score, difficulty, would-take-again |
| `professor_courses` | Course codes a professor is rated for |

## Chrome extension

`extension/` — badges professor names on course-catalog pages with their weighted score. Load unpacked via `chrome://extensions` → Developer mode.

## Claude skill + plugin

- `skill/profrank/SKILL.md` — teaches Claude the ranking workflow + honesty rules (small samples, same-name caution)
- `plugin/` — Claude Code plugin manifest bundling MCP + skill

## Data reality — read this

RateMyProfessors has **no official public API**. This uses the same public GraphQL endpoint its website calls (`ratemyprofessors.com/graphql`), verified live 2026-12-24. That means:

- **Unofficial**: it can break or be blocked without notice.
- **On-demand only**: one school/professor per lookup, 24h cache, polite pacing. No mass scraping, no dataset republishing.
- **Attribution**: all data © RateMyProfessors and its users. Not affiliated with or endorsed by RateMyProfessors.
- **ToS**: check RateMyProfessors' Terms before commercial use. Personal research tool.
- Rankings are student opinion with shrinkage applied — not teaching-quality proof. Always read the actual reviews.

## Docker & listings

Run the published container image (stdio MCP server) from GitHub Container Registry:

```sh
docker pull ghcr.io/hunnerchristian4-rgb/profrank-mcp:latest
docker run --rm -i ghcr.io/hunnerchristian4-rgb/profrank-mcp:latest
```

- **GHCR / Docker:** <https://github.com/hunnerchristian4-rgb/profrank/pkgs/container/profrank-mcp>
- **Docker Hub:** `hunnerchristian4rgb/profrank-mcp` will auto-create on first Docker Hub push (GHCR above is the published image today)
- **AlternativeTo:** <https://alternativeto.net/software/profrank-mcp/> (submitted, pending review)
- **Cite / archive:** DOI [10.5281/zenodo.25614973](https://doi.org/10.5281/zenodo.25614973) (concept DOI [10.5281/zenodo.25614972](https://doi.org/10.5281/zenodo.25614972))

## Develop

```bash
npm test   # mocked, no network
node bin/profrank-mcp.js   # stdio MCP server
```

MIT © Hunter Christian Smith. Built from PittRank.
