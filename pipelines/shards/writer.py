"""Partitioned Parquet + Zstandard shard writer with crash-safe commits.

Memory is bounded by `max_buffered_rows`. Committed shards are recorded in an append-only journal, so neither the
checkpoint nor the writer's memory grows with corpus size. On resume, anything written after the last commit is
discarded and replayed from the committed cursor, which makes each source row land exactly once.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from oma_schemas import SCHEMA_VERSION, License, MaterialRecord, ProvenanceTier

MATERIAL_SCHEMA = pa.schema([
    ("id", pa.string()), ("name", pa.string()), ("category", pa.string()), ("tier", pa.string()),
    ("license_spdx", pa.string()), ("license_status", pa.string()), ("source_id", pa.string()),
    ("thermal_conductivity_w_mk", pa.float64()), ("density_kg_m3", pa.float64()),
    ("specific_heat_j_kgk", pa.float64()), ("thermal_resistance_m2k_w", pa.float64()),
    ("vapour_resistance_factor", pa.float64()), ("gwp_a1_a3_kgco2e", pa.float64()),
    ("declared_unit", pa.string()), ("recycled_content_fraction", pa.float64()),
    ("record_json", pa.string()),
])
_SAFE = re.compile(r"[^A-Za-z0-9_.-]+")
_PART = re.compile(r"^part-(\d{10})\.parquet$")


def records_to_table(records: Iterable[MaterialRecord]) -> pa.Table:
    rows = []
    for r in records:
        h, lca, circ = r.hygrothermal_voc, r.lca_carbon, r.circularity_mfa
        rows.append({
            "id": r.id, "name": r.name, "category": r.category, "tier": r.provenance.tier.value,
            "license_spdx": r.license.spdx, "license_status": r.license.status, "source_id": r.provenance.source_id,
            "thermal_conductivity_w_mk": h.thermal_conductivity_w_mk if h else None,
            "density_kg_m3": h.density_kg_m3 if h else None,
            "specific_heat_j_kgk": h.specific_heat_j_kgk if h else None,
            "thermal_resistance_m2k_w": h.thermal_resistance_m2k_w if h else None,
            "vapour_resistance_factor": h.vapour_resistance_factor if h else None,
            "gwp_a1_a3_kgco2e": lca.gwp_kgco2e.a1_a3 if lca else None,
            "declared_unit": lca.declared_unit if lca else None,
            "recycled_content_fraction": circ.recycled_content_fraction if circ else None,
            "record_json": json.dumps(r.to_json_dict(), ensure_ascii=False, separators=(",", ":")),
        })
    return pa.Table.from_pylist(rows, schema=MATERIAL_SCHEMA)


def _atomic_json(path: Path, payload: Any) -> None:
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
        fh.flush()
        os.fsync(fh.fileno())
    tmp.replace(path)


def sha256_file(path: Path) -> str:
    with path.open("rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


class ShardWriter:
    def __init__(
        self, out_dir: Path | str, *, dataset_id: str, title: str, tier: ProvenanceTier, license: License,
        schema: pa.Schema = MATERIAL_SCHEMA, partition_keys: tuple[str, ...] = ("category",),
        facet_columns: tuple[str, ...] = ("category", "tier", "license_status"),
        rows_per_shard: int = 1_000_000, row_group_size: int = 50_000, max_buffered_rows: int = 2_000_000,
        shards_per_part: int = 1_000, compression_level: int = 6,
    ) -> None:
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", dataset_id):
            raise ValueError(f"unsafe dataset_id: {dataset_id!r}")
        self.root = Path(out_dir) / dataset_id
        self.root.mkdir(parents=True, exist_ok=True)
        self.dataset_id, self.title, self.tier, self.license = dataset_id, title, tier, license
        self.schema, self.partition_keys, self.facet_columns = schema, partition_keys, facet_columns
        self.rows_per_shard, self.row_group_size = rows_per_shard, row_group_size
        self.max_buffered_rows, self.shards_per_part = max_buffered_rows, shards_per_part
        self.compression_level = compression_level
        self._buffers: dict[tuple[str, ...], list[pa.Table]] = {}
        self._counts: dict[tuple[str, ...], int] = {}
        self._journal = self.root / "_journal.jsonl"
        self._checkpoint = self.root / "_state.checkpoint.json"
        self.cursor: Any = None
        self._seq = 0
        self._recover()

    def _recover(self) -> None:
        journal_bytes = 0
        if self._checkpoint.exists():
            state = json.loads(self._checkpoint.read_text())
            self.cursor, self._seq, journal_bytes = state["cursor"], state["seq"], state["journal_bytes"]
        if self._journal.exists():
            with self._journal.open("r+b") as fh:
                fh.truncate(journal_bytes)
        # Only files this writer names itself, numbered at or after the last commit, are uncommitted leftovers.
        for path in self.root.rglob("part-*.parquet"):
            match = _PART.match(path.name)
            if match and int(match.group(1)) >= self._seq:
                path.unlink()

    def write(self, table: pa.Table) -> None:
        if table.num_rows == 0:
            return
        table = table.select(self.schema.names).cast(self.schema)
        for key, group in self._split(table):
            self._buffers.setdefault(key, []).append(group)
            self._counts[key] = self._counts.get(key, 0) + group.num_rows
            while self._counts.get(key, 0) >= self.rows_per_shard:
                self._flush(key, self.rows_per_shard)
        while sum(self._counts.values()) > self.max_buffered_rows:
            self._flush(max(self._counts, key=self._counts.__getitem__))

    def _split(self, table: pa.Table) -> Iterator[tuple[tuple[str, ...], pa.Table]]:
        combos = table.select(list(self.partition_keys)).group_by(list(self.partition_keys)).aggregate([])
        for combo in combos.to_pylist():
            mask = None
            for name in self.partition_keys:
                value = combo[name]
                col = pc.is_null(table[name]) if value is None else pc.equal(table[name], value)
                mask = col if mask is None else pc.and_kleene(mask, col)
            key = tuple("__null__" if combo[k] is None else str(combo[k]) for k in self.partition_keys)
            yield key, table.filter(mask)

    def _flush(self, key: tuple[str, ...], limit: int | None = None) -> None:
        merged = pa.concat_tables(self._buffers.pop(key))
        self._counts.pop(key)
        chunk = merged if limit is None else merged.slice(0, limit)
        rest = None if limit is None else merged.slice(limit)
        if rest is not None and rest.num_rows:
            self._buffers[key], self._counts[key] = [rest], rest.num_rows
        chunk = chunk.sort_by("id")
        parts = [f"{k}={_SAFE.sub('_', v) or '_'}" for k, v in zip(self.partition_keys, key, strict=True)]
        rel = "/".join([*parts, f"part-{self._seq:010d}.parquet"])
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        pq.write_table(chunk, path, compression="zstd", compression_level=self.compression_level,
                       row_group_size=self.row_group_size, write_statistics=True)
        facets = {}
        for col in self.facet_columns:
            if col in chunk.column_names:
                facets[col] = {str(v["values"]): v["counts"] for v in chunk[col].value_counts().to_pylist()}
        entry = {
            "path": rel, "sha256": sha256_file(path), "bytes": path.stat().st_size, "rows": chunk.num_rows,
            "row_groups": pq.read_metadata(path).num_row_groups,
            "partition": dict(zip(self.partition_keys, key, strict=True)),
            "min_id": chunk["id"][0].as_py(), "max_id": chunk["id"][-1].as_py(),
        }
        with self._journal.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps({"entry": entry, "facets": facets}, separators=(",", ":")) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
        self._seq += 1

    def commit(self, cursor: Any) -> None:
        """Flush every buffer, then atomically advance the durable cursor."""
        for key in list(self._buffers):
            self._flush(key)
        size = self._journal.stat().st_size if self._journal.exists() else 0
        _atomic_json(self._checkpoint, {"cursor": cursor, "seq": self._seq, "journal_bytes": size})
        self.cursor = cursor

    def finalize(self) -> dict:
        """Write paged manifests and the facet index by streaming the journal. Requires a prior commit()."""
        if self._buffers:
            raise RuntimeError("commit() before finalize()")
        parts, facets = [], {}
        totals = {"rows": 0, "bytes": 0, "shards": 0}
        page: list[dict] = []

        def close_page() -> None:
            name = f"manifest-{len(parts):05d}.json"
            _atomic_json(self.root / name, {"part": len(parts), "shards": page})
            parts.append({"path": name, "shard_count": len(page), "rows": sum(s["rows"] for s in page)})

        if self._journal.exists():
            with self._journal.open(encoding="utf-8") as fh:
                for line in fh:
                    item = json.loads(line)
                    entry = item["entry"]
                    if len(page) == self.shards_per_part:
                        close_page()
                        page = []
                    for dim, values in item["facets"].items():
                        for value, count in values.items():
                            slot = facets.setdefault(dim, {}).setdefault(value, {"rows": 0, "parts": []})
                            slot["rows"] += count
                            if not slot["parts"] or slot["parts"][-1] != len(parts):
                                slot["parts"].append(len(parts))
                    page.append(entry)
                    totals["rows"] += entry["rows"]
                    totals["bytes"] += entry["bytes"]
                    totals["shards"] += 1
        if page:
            close_page()
        _atomic_json(self.root / "facets.json", {"dimensions": facets})
        manifest = {
            "manifest_version": 1, "schema_version": SCHEMA_VERSION, "dataset_id": self.dataset_id,
            "title": self.title, "tier": self.tier.value,
            "license": {"spdx": None, **self.license.model_dump(mode="json", exclude_none=True)},
            "total_rows": totals["rows"], "total_bytes": totals["bytes"], "shard_count": totals["shards"],
            "partition_keys": list(self.partition_keys), "compression": "zstd", "parts": parts,
            "facets_path": "facets.json",
        }
        _atomic_json(self.root / "manifest.json", manifest)  # written last: its presence means the set is complete
        return manifest
