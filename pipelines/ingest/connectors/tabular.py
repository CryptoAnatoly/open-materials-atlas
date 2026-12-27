"""Curated CSV tables and bulk Parquet corpora, mapped to the canonical columns without loading a file whole."""
from __future__ import annotations

import csv
import itertools
import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.dataset as ds
from oma_schemas import MaterialRecord

from pipelines.ingest.base import Batch, Connector
from pipelines.shards import MATERIAL_SCHEMA, records_to_table


class CsvTableConnector(Connector):
    """`to_record` turns one CSV row into a validated MaterialRecord, or None to skip it."""
    name = "csv"

    def __init__(self, path: Path | str, to_record: Callable[[dict[str, str], int], MaterialRecord | None],
                 batch_rows: int = 5_000) -> None:
        self.path, self.to_record, self.batch_rows = Path(path), to_record, batch_rows

    def batches(self, cursor: Any) -> Iterator[Batch]:
        start = cursor or 0
        with self.path.open(newline="", encoding="utf-8-sig") as fh:
            rows = itertools.islice(enumerate(csv.DictReader(fh)), start, None)
            while chunk := list(itertools.islice(rows, self.batch_rows)):
                records = [r for i, row in chunk if (r := self.to_record(row, i)) is not None]
                yield Batch(records_to_table(records), chunk[-1][0] + 1)


class ParquetCorpusConnector(Connector):
    """Bulk scientific corpora already in Parquet (local, S3 or GCS through a pyarrow filesystem URI).

    `columns` maps canonical column -> source column. `constants` fills provenance and licence columns. The cursor
    is [file index, row group index, batch index], so resuming skips finished files without reading them.
    """
    name = "parquet"

    def __init__(self, source: str, columns: dict[str, str], constants: dict[str, Any],
                 batch_rows: int = 100_000) -> None:
        required = {"id", "name", "category", "tier", "license_status", "source_id"}
        if missing := required - columns.keys() - constants.keys():
            raise ValueError(f"mapping is missing required columns: {sorted(missing)}")
        if unknown := (columns.keys() | constants.keys()) - set(MATERIAL_SCHEMA.names):
            raise ValueError(f"unknown canonical columns: {sorted(unknown)}")
        self.source, self.columns, self.constants, self.batch_rows = source, columns, constants, batch_rows

    def batches(self, cursor: Any) -> Iterator[Batch]:
        first_file, first_group, first_batch = cursor or [0, 0, 0]
        fragments = sorted(ds.dataset(self.source, format="parquet").get_fragments(), key=lambda f: f.path)
        for fi, fragment in enumerate(fragments):
            if fi < first_file:
                continue
            for gi, group in enumerate(fragment.split_by_row_group()):
                if (fi, gi) < (first_file, first_group):
                    continue
                scan = group.to_batches(columns=sorted(set(self.columns.values())), batch_size=self.batch_rows)
                for bi, batch in enumerate(scan):
                    if (fi, gi, bi) < (first_file, first_group, first_batch):
                        continue
                    yield Batch(self._map(batch), [fi, gi, bi + 1])

    def _map(self, batch: pa.RecordBatch) -> pa.Table:
        n, arrays = batch.num_rows, []
        for field in MATERIAL_SCHEMA:
            if field.name in self.columns:
                arrays.append(batch.column(self.columns[field.name]).cast(field.type))
            else:
                arrays.append(pa.repeat(pa.scalar(self.constants.get(field.name), field.type), n))
        return pa.Table.from_arrays(arrays, schema=MATERIAL_SCHEMA)

    @staticmethod
    def load_mapping(path: Path | str) -> dict:
        return json.loads(Path(path).read_text())
