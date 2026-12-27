# Data guide

## Before you add data

1. Confirm the licence allows redistribution. If the publisher's terms are unclear, set `license_status` to
   `redistributor_only` or `missing`. Do not guess an SPDX identifier.
2. Pick the tier: `verified_literature` only when a second person checked the value against the publication;
   `open_directory` for copied datasets; `digitized_curve` for values read off a figure; `computational_bulk` for
   model output; `synthetic_smoke_test` for random rows.
3. Leave unknown values out. Never fill a gap with zero, an average or a similar product.

## Import a Parquet corpus

Convert values to the unit in each canonical column name first. The importer copies numbers unchanged.

`mapping.json`:

```json
{
  "dataset_id": "your-dataset",
  "title": "What this dataset is",
  "license": { "spdx": "CC-BY-4.0", "status": "stated", "attribution": "Who to credit", "url": "https://example.org/licence" },
  "columns": { "id": "uid", "name": "material_name", "density_kg_m3": "density" },
  "constants": { "category": "other", "tier": "open_directory", "license_spdx": "CC-BY-4.0", "license_status": "stated", "source_id": "your-source" }
}
```

`columns` maps our column to yours. `constants` gives one value to every row. Between them they must cover `id`, `name`,
`category`, `tier`, `license_status` and `source_id`. The full column list is `MATERIAL_SCHEMA` in `pipelines/shards/`.

```bash
python -m pipelines.ingest --out out parquet --source table.parquet --mapping mapping.json
```
```bash
python -m pipelines.shards.verify out/your-dataset
```

## Import literature metadata

```bash
python -m pipelines.ingest --out out --max-rows 200 openalex --query "hygrothermal building material" --dataset-id openalex-sample
```

`crossref` works the same way. Without a key OpenAlex
returns at most the first 10,000 matches, and the importer says so when it hits that cap. Set the free
`OPENALEX_API_KEY` in your environment to read them all. These rows describe
papers. They are not measurements and never enter the material records.

## Write a connector

Subclass `Connector` in `pipelines/ingest/base.py` and yield `Batch(table, cursor)`. The cursor must be plain JSON and
point just after the rows in the batch, so a run can resume. Use the shared HTTP helper for retries and rate limits.
Test with saved pages, as `pipelines/tests/test_pipelines.py` does.

## Rebuild the seed records

Clone [EnergyPlus](https://github.com/NREL/EnergyPlus) and
[LifeCycleAssessment_Toolkit](https://github.com/BHoM/LifeCycleAssessment_Toolkit), then:

```bash
python -m pipelines.ingest.build_curated --energyplus ../energyplus --bhom ../lifecycleassessment_toolkit --retrieved-on 2026-12-27
```
