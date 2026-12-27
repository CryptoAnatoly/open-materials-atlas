"""Rebuild the seed set from local checkouts of the two source repositories.

python -m pipelines.ingest.build_curated --energyplus ../energyplus --bhom ../lifecycleassessment_toolkit
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from collections import Counter
from datetime import date
from itertools import chain
from pathlib import Path

from oma_schemas import License, ProvenanceTier

from pipelines.ingest.connectors import bhom, energyplus
from pipelines.shards import ShardWriter, records_to_table

DATASET = "seed-open-directory"


def head(repo: Path) -> tuple[str, str]:
    out = subprocess.run(["git", "-C", str(repo), "log", "-1", "--format=%H %cs"], capture_output=True, text=True, check=True)
    commit, day = out.stdout.split()
    return commit, day


def dump(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--energyplus", type=Path, required=True)
    parser.add_argument("--bhom", type=Path, required=True)
    parser.add_argument("--public", type=Path, default=Path("apps/web/public"))
    parser.add_argument("--retrieved-on", default=date.today().isoformat(), help="date the checkouts were fetched")
    args = parser.parse_args()
    ep_commit, ep_day = head(args.energyplus)
    bh_commit, bh_day = head(args.bhom)

    records, skipped = {}, 0
    for r in chain(
        energyplus.ashrae_materials(args.energyplus, ep_commit, args.retrieved_on),
        energyplus.moisture_materials(args.energyplus, ep_commit, args.retrieved_on),
        bhom.boverket(args.bhom, bh_commit, args.retrieved_on), bhom.quartz(args.bhom, bh_commit, args.retrieved_on),
    ):
        if r.id in records:
            if records[r.id].hygrothermal_voc != r.hygrothermal_voc:
                raise SystemExit(f"two different records share the id {r.id}")
            skipped += 1
            continue
        records[r.id] = r
    rows = sorted(records.values(), key=lambda r: r.id)
    data = args.public / "data"
    dump(data / "materials.json", [r.to_json_dict() for r in rows])
    dump(data / "climates.json", list(energyplus.climates(args.energyplus)))
    dump(data / "electricity-factors.json", energyplus.electricity_factors(args.energyplus))
    dump(data / "price-escalation.json", energyplus.price_escalation(args.energyplus))
    dump(data / "build-info.json", {
        "record_count": len(rows), "exact_duplicates_skipped": skipped,
        "sources": {"energyplus": {"commit": ep_commit, "commit_date": ep_day},
                    "bhom_lca_toolkit": {"commit": bh_commit, "commit_date": bh_day}}})
    target = args.public / "shards" / DATASET
    if target.exists():
        shutil.rmtree(target)
    writer = ShardWriter(
        args.public / "shards", dataset_id=DATASET, title="Seed records (EnergyPlus, Boverket, Quartz)",
        tier=ProvenanceTier.OPEN_DIRECTORY, row_group_size=100,
        license=License(spdx="LicenseRef-EnergyPlus AND LGPL-3.0-only", status="redistributor_only",
                        attribution="See each record's licence block"))
    writer.write(records_to_table(rows))
    writer.commit("complete")
    writer.finalize()
    for leftover in ("_journal.jsonl", "_state.checkpoint.json"):
        (target / leftover).unlink()
    datasets = sorted(p.parent.name for p in (args.public / "shards").glob("*/manifest.json"))
    dump(args.public / "shards" / "index.json", {"datasets": datasets})
    print(json.dumps({"records": len(rows), "duplicates": skipped, "categories": Counter(r.category for r in rows)}, indent=1))


if __name__ == "__main__":
    main()
