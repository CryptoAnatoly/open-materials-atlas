# Open Materials Atlas

Open-source materials intelligence, screening LCA/circularity and simulation. It runs as a static app plus a small
Cloudflare Worker, with bulk corpora in partitioned Parquet that the browser reads by HTTP range request.

**Status: screening tool.** Results support early comparison and teaching. They are not a substitute for a
verified EPD, a code-compliance calculation or a qualified engineer.

## What is in the box

| Path | Contents |
|---|---|
| `packages/schemas` | Canonical record schema: Zod (source of truth), generated JSON Schema, Pydantic mirror |
| `packages/models` | Pure TypeScript simulators, trade-off tools, query engine, ML surrogate runner |
| `pipelines/ingest` | Streaming, resumable, rate-limited connectors |
| `pipelines/shards` | Partitioned Parquet + Zstandard writer, paged manifests, facet index |
| `apps/web` | React + Vite + Tailwind app |
| `worker` | Cloudflare Worker: query API and shard proxy with range support |
| `docs` | [Architecture](docs/architecture.md), [verification report](docs/verification-report.md), [deployment](docs/deployment.md), [data guide](docs/data-guide.md) |

## Quick start

```bash
npm ci
```
```bash
npm run dev
```

Full check (lint, types, tests, build, string guard):

```bash
npm run check
```
```bash
pip install -e ".[dev]" && ruff check pipelines packages && pytest -q
```

To run the Worker and built app together: `npm run build && npx wrangler dev`.

## Data honesty rules

- Every record carries a provenance tier, a source locator and a licence status. A missing upstream licence is shown as missing.
- Missing values stay missing. They are never zero-filled, averaged in or borrowed from a similar material.
- Quantities with different declared units are not compared unless the record itself holds what the conversion needs.
- Synthetic rows exist only to test scale. They carry the `synthetic_smoke_test` tier and are hidden in the Explorer unless you filter for them.

The seed set has **no** open price, VOC-coefficient, stiffness, acoustic or fire-test values. The app says so and takes your own inputs.

## Licences

Code is [Apache-2.0](LICENSE). Seed data keeps its own terms: see [data/README.md](data/README.md).

## Maintainer

Maintained by [@CryptoAnatoly](https://github.com/CryptoAnatoly).
