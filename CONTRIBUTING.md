# Contributing

1. Open an issue for anything larger than a small fix.
2. Run `npm run check`, `ruff check pipelines packages` and `pytest -q` before opening a pull request.
3. Keep commits focused and sign off with `git commit -s` ([DCO](https://developercertificate.org/)).

## Contributing data

A data contribution needs all of the following:

- a public source with a stable URL or DOI, and a locator (table, file or row) for each record
- licence terms that permit redistribution, or an honest `missing` / `redistributor_only` status with evidence
- SI values, with any conversion noted in `provenance.notes`
- the right tier; `verified_literature` means a second person checked the value against the publication

Never submit estimated, generated or remembered values as measurements. Digitised curves use `digitized_curve`
and state the digitisation method. See [docs/data-guide.md](docs/data-guide.md) for the walkthrough.

## Contributing a connector

Subclass `Connector` in `pipelines/ingest/base.py`, yield bounded batches with a resume cursor, and add a test
that interrupts and resumes the run.
