"""Check every shard of a dataset against its manifest: python -m pipelines.shards.verify out/<dataset>"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pyarrow.parquet as pq

from pipelines.shards.writer import sha256_file


def verify(root: Path) -> dict:
    manifest = json.loads((root / "manifest.json").read_text())
    rows = shards = 0
    for part in manifest["parts"]:
        for shard in json.loads((root / part["path"]).read_text())["shards"]:
            path = root / shard["path"]
            if sha256_file(path) != shard["sha256"]:
                raise ValueError(f"checksum mismatch: {shard['path']}")
            meta = pq.read_metadata(path)
            if meta.num_rows != shard["rows"]:
                raise ValueError(f"row count mismatch: {shard['path']}")
            if meta.num_rows and meta.row_group(0).column(0).compression != "ZSTD":
                raise ValueError(f"not zstd: {shard['path']}")
            rows += meta.num_rows
            shards += 1
    if (rows, shards) != (manifest["total_rows"], manifest["shard_count"]):
        raise ValueError("manifest totals do not match shards")
    return {"dataset_id": manifest["dataset_id"], "rows": rows, "shards": shards, "ok": True}


if __name__ == "__main__":
    print(json.dumps(verify(Path(sys.argv[1]))))
