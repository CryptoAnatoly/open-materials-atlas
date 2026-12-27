"""Random rows for load-testing storage. They describe no real material and always carry the synthetic tier."""
from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import numpy as np
import pyarrow as pa

from pipelines.ingest.base import Batch, Connector
from pipelines.shards import MATERIAL_SCHEMA

CATEGORIES = np.array(["insulation", "concrete", "metal", "wood", "plastic_composite", "other"])


class SyntheticConnector(Connector):
    name = "synthetic"

    def __init__(self, rows: int, batch_rows: int = 100_000, seed: int = 7) -> None:
        self.rows, self.batch_rows, self.seed = rows, batch_rows, seed

    def batches(self, cursor: Any) -> Iterator[Batch]:
        start = cursor or 0
        while start < self.rows:
            n = min(self.batch_rows, self.rows - start)
            rng = np.random.default_rng([self.seed, start])  # seeded by offset: a resumed run repeats exactly
            ids = [f"synthetic-{i:012d}" for i in range(start, start + n)]
            values: dict[str, Any] = {
                "id": ids, "name": [f"SYNTHETIC TEST ROW {i}" for i in range(start, start + n)],
                "category": CATEGORIES[rng.integers(0, len(CATEGORIES), n)],
                "tier": ["synthetic_smoke_test"] * n, "license_spdx": ["CC0-1.0"] * n,
                "license_status": ["stated"] * n, "source_id": ["synthetic-generator"] * n,
                "thermal_conductivity_w_mk": np.round(10 ** rng.uniform(-2, 2, n), 4),
                "density_kg_m3": np.round(rng.uniform(10, 8000, n), 1),
            }
            arrays = [pa.array(values[f.name], f.type) if f.name in values else pa.nulls(n, f.type)
                      for f in MATERIAL_SCHEMA]
            start += n
            yield Batch(pa.Table.from_arrays(arrays, schema=MATERIAL_SCHEMA), start)
