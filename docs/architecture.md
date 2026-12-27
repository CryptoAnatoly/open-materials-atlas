# Architecture

```mermaid
flowchart LR
  A["Open sources"] --> B["Connectors (pipelines/ingest)"]
  B --> C["Shard writer (pipelines/shards)"]
  C --> D["Seed JSON and small shards, static assets"]
  C --> E["Bulk shards, R2 bucket (optional)"]
  D --> F["Web app"]
  D --> G["Worker: /api and /shards"]
  E --> G
  G --> F
```

## Storage tiers

| Tier | Holds | Served by | Suits |
|---|---|---|---|
| Seed | 607 curated records as JSON | static asset, loaded whole | the Explorer and simulators |
| Bundled shards | the same records as Parquet | static asset through the Worker | testing the bulk path |
| Bulk shards | any number of records, partitioned | R2 through the Worker | millions of rows and up |

The Explorer queries the seed tier in the browser. It does not search the bulk tier: the "Bulk datasets" browser on
the data page filters by partition and pages through rows. Free-text search over billions of rows would need a search
service, which this project does not include.

## Shards

A dataset is `<id>/manifest.json`, paged `manifest-00000.json` files, `facets.json` and
`<key>=<value>/part-*.parquet` compressed with Zstandard.

- The root manifest stays small. Shard entries live in pages, and each facet value lists the pages that hold it, so a
  reader fetches only the pages it needs.
- Rows within a shard are sorted by id, and each entry records `min_id`, `max_id`, row count and SHA-256.
- The writer buffers a bounded number of rows, writes each file under a temporary name, then renames it. A checkpoint
  holds the connector cursor, so an interrupted run resumes without repeating or losing rows.
- The browser reads the Parquet footer and then only the needed columns and row groups by HTTP range request.

Measured here: 3,000,000 synthetic rows in 18 shards (49.9 MB), 6.3 s, 542 MB peak memory. Larger volumes follow the
same path but have not been run.

## Record schema

`packages/schemas/src/index.ts` (Zod) is the source of truth. JSON Schema is generated from it and the Pydantic mirror
is tested against it. A record has a required core (id, name, category, licence, provenance) and optional blocks:
`hygrothermal_voc`, `mechanical_acoustic_fire`, `lca_carbon`, `circularity_mfa`, `health_ieq`, `economics_supply`,
`climate_context`. Units are part of field names. Unknown fields are rejected.

## Models

All in `packages/models`, pure TypeScript with no I/O.

| Model | Method | Main limits |
|---|---|---|
| Steady assembly | ISO 6946 resistances, Glaser-type vapour check | one-dimensional; no thermal bridges, air leakage or rain |
| Transient assembly | implicit finite volume, coupled heat and vapour | no liquid transport, hysteresis or driving rain |
| VOC | diffusion from a slab into a ventilated room | no sinks or chemistry; needs your coefficients |
| Screening LCA | declared modules A to C per m², replacements in B4, D apart | generic data, undeclared modules listed and not estimated |
| Circularity | Material Circularity Indicator | needs your recycled and recovery shares |
| Conductivity surrogate | bootstrap ensemble on density and specific heat, 90% conformal band | 124 training rows; band is roughly a factor of 2.5 either way |
| Trade-offs | Pareto screen plus weighted min-max score | scores depend on the options shown |

Each returns notices of severity `info`, `warning` or `out_of_domain`, which the app always shows with the result.

## Worker

Static files are served without running code. The Worker runs only for `/api/*` and `/shards/*`.

| Route | Purpose |
|---|---|
| `GET /api/health` | record count and whether R2 is bound |
| `GET /api/materials` | filters, facets, keyset cursor, at most 100 per page |
| `GET /api/materials/:id` | one record |
| `GET /shards/*` | R2 object with range and ETag support, else the bundled file |

Everything is read-only and public, and the Worker holds no secrets.
