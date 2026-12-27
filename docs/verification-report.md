# Verification report

Date: 2026-12-27. Everything below was run in a Linux container with Node 22.24.0, npm 10.9.9, Python 3.13.18,
git 2.43.0 and wrangler 4.177.0.

## Results

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint` | pass |
| Types | `npm run typecheck` | pass |
| TypeScript tests | `npm test` | 77 passed in 4 files |
| Python lint | `ruff check pipelines packages` | pass |
| Python tests | `pytest -q` | 17 passed |
| Build | `npm run build` | pass |
| Excluded names | `npm run guard:strings` | none, in source and build |
| Seed shards | `python -m pipelines.shards.verify apps/web/public/shards/seed-open-directory` | 607 rows, 16 shards, hashes match |
| Deploy packaging | `npx wrangler deploy --dry-run`, also with `--env r2` | pass; assets bound in both, R2 bound in the second |
| Smoke test, static only | `npm run smoke` against `wrangler dev` | 14 of 14 |
| Smoke test, with R2 | same, against `wrangler dev --env r2` with local storage | 14 of 14 |
| Scale test | 3,000,000 synthetic rows | 18 shards, 49.9 MB, 6.3 s, 542 MB peak memory |
| Live connectors | 200 rows each from OpenAlex (no key) and Crossref | both imported and verified |
| Browser flows | Chromium: search, paging, filters, CSV, comparison, study export and reopen, warnings, trade-offs, bulk rows from local R2 | all 19 checks pass |
| Live site, https://open-materials-atlas.sydneysampa68.workers.dev | smoke test three times, and the browser flows | 14 of 14 each time; all 19 pass. Requests failed now and then in the first minutes after publishing |
| Browser layout | 16 pages in light, dark and 390 px wide | no console errors, no sideways scrolling |

## What the tests cover

- SI and declared-unit conversions, including refusals when a density or thickness is missing.
- Schema validation of core and optional blocks, and parity between Zod, JSON Schema and Pydantic.
- Applicability guards on every simulator, and the surrogate's out-of-domain warnings.
- Streaming shards: manifests, hashes, bounded buffers, resume after interruption without duplicates or losses.
- Physical checks: steady limit of the transient solver, moisture and VOC mass balance, known circularity cases.
- Blank price, recycled content or recovery stays unavailable and never becomes zero.

## Not verified

- **Static-assets deployment.** The live site was published with its files packed inside the Worker, because the
  build environment could not use Cloudflare's asset upload. The configuration in `wrangler.jsonc` was tested locally only.
- **Billions of rows** is a design target. The largest run was three million.
- OpenAlex paging with an API key was tested with sample responses only.
- The simulators were checked against analytical cases, not against laboratory data or a certified tool.
- Seed values were not checked against the original ASHRAE, Boverket or Quartz publications.

## Known data gaps

- No open prices, VOC coefficients, stiffness, acoustic or fire-test values.
- Every seed record is `redistributor_only`: the original publisher's terms still need confirming.
- Grid carbon factors are from 1999. They are off by default and carry a warning when used.
- Climate stations and price indices cover the United States only.
- Module C is not declared by the seed carbon sources, so A to C totals omit end of life.
- Quartz hazard values have no stated basis in the copy we read.
