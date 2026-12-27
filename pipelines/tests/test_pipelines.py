from __future__ import annotations

import io
import json
import urllib.error
from pathlib import Path

import jsonschema
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from oma_schemas import License, MaterialRecord, ProvenanceTier
from pydantic import ValidationError

from pipelines.ingest.base import Batch, Connector, HttpClient, RateLimiter, SourceError, run
from pipelines.ingest.classify import classify
from pipelines.ingest.connectors.bhom import recycled_from_name, strength_from_name
from pipelines.ingest.connectors.energyplus import iter_idf
from pipelines.ingest.connectors.literature import OpenAlexConnector, parse_crossref
from pipelines.ingest.connectors.synthetic import SyntheticConnector
from pipelines.ingest.connectors.tabular import CsvTableConnector, ParquetCorpusConnector
from pipelines.shards import ShardWriter
from pipelines.shards.verify import verify

ROOT = Path(__file__).resolve().parents[2]
SEED = ROOT / "apps/web/public/data/materials.json"
CC0 = License(spdx="CC0-1.0", status="stated", attribution="test")


def make_writer(path: Path, **kw) -> ShardWriter:
    return ShardWriter(path, dataset_id="demo", title="demo", tier=ProvenanceTier.SYNTHETIC_SMOKE_TEST, license=CC0, **kw)


def base_record(**kw) -> dict:
    return {"id": "x-1a", "name": "X", "category": "other",
            "license": {"spdx": "CC0-1.0", "status": "stated", "attribution": "t"},
            "provenance": {"tier": "open_directory", "source_id": "s", "source_title": "s", "record_locator": "l",
                           "retrieved_on": "2026-01-01"}, **kw}


def read_ids(root: Path) -> list[str]:
    ids: list[str] = []
    for part in json.loads((root / "manifest.json").read_text())["parts"]:
        for s in json.loads((root / part["path"]).read_text())["shards"]:
            ids += pq.read_table(root / s["path"], columns=["id"], partitioning=None)["id"].to_pylist()
    return ids


def test_seed_matches_pydantic_and_json_schema():
    schema = json.loads((ROOT / "packages/schemas/json-schema/material-record.v1.schema.json").read_text())
    validator = jsonschema.Draft202012Validator(schema)
    rows = json.loads(SEED.read_text())
    assert len(rows) > 400
    for row in rows:
        validator.validate(row)
        assert MaterialRecord.model_validate(row).to_json_dict() == row
    assert len({r["id"] for r in rows}) == len(rows)


def test_seed_has_no_synthetic_rows_or_invented_prices():
    for row in json.loads(SEED.read_text()):
        assert row["provenance"]["tier"] == "open_directory"
        assert "economics_supply" not in row
        assert row["license"]["status"] == "redistributor_only"


def test_optional_blocks_are_optional_and_strict():
    MaterialRecord.model_validate(base_record())
    for bad in (
        base_record(hygrothermal_voc={"thermal_conductivity_w_mk": -1}),
        base_record(hygrothermal_voc={"conductivity": 1}),
        base_record(economics_supply={"price_amount": 5}),
        base_record(license={"spdx": None, "status": "stated", "attribution": "t"}),
        base_record(hygrothermal_voc={"moisture_isotherm": {"form": "table", "points": [[0.5, 1], [0.4, 2]]}}),
    ):
        with pytest.raises(ValidationError):
            MaterialRecord.model_validate(bad)


def test_shards_round_trip_and_verify(tmp_path):
    manifest = run(SyntheticConnector(25_000, 1_000), make_writer(tmp_path, rows_per_shard=2_000, shards_per_part=4),
                   commit_rows=10_000)
    assert manifest["total_rows"] == 25_000 and len(manifest["parts"]) > 1
    assert verify(tmp_path / "demo")["ok"]
    facets = json.loads((tmp_path / "demo/facets.json").read_text())["dimensions"]
    assert sum(v["rows"] for v in facets["category"].values()) == 25_000


def test_manifests_match_json_schema(tmp_path):
    run(SyntheticConnector(500, 100), make_writer(tmp_path))
    for file, name in (("manifest.json", "shard-manifest"), ("manifest-00000.json", "manifest-part"),
                       ("facets.json", "facet-index")):
        schema = json.loads((ROOT / f"packages/schemas/json-schema/{name}.v1.schema.json").read_text())
        jsonschema.validate(json.loads((tmp_path / "demo" / file).read_text()), schema)


def test_interrupted_run_resumes_exactly_once(tmp_path):
    class Dies(Connector):
        name = "dies"

        def batches(self, cursor):
            for i, batch in enumerate(SyntheticConnector(10_000, 500).batches(cursor)):
                if i == 11:
                    raise ConnectionError("lost")
                yield batch

    opts = dict(rows_per_shard=100)
    with pytest.raises(ConnectionError):
        run(Dies(), make_writer(tmp_path, **opts), commit_rows=2_000)
    assert not (tmp_path / "demo/manifest.json").exists()
    on_disk = len(list((tmp_path / "demo").rglob("*.parquet")))
    resumed = make_writer(tmp_path, **opts)
    assert resumed.cursor == 4_000
    assert len(list((tmp_path / "demo").rglob("*.parquet"))) < on_disk  # uncommitted leftovers removed
    run(SyntheticConnector(10_000, 500), resumed, commit_rows=2_000)
    assert sorted(read_ids(tmp_path / "demo")) == [f"synthetic-{i:012d}" for i in range(10_000)]
    assert verify(tmp_path / "demo")["ok"]


def test_buffer_is_bounded(tmp_path):
    writer = make_writer(tmp_path, rows_per_shard=10**9, max_buffered_rows=1_500)
    for batch in SyntheticConnector(10_000, 500).batches(None):
        writer.write(batch.table)
        assert sum(writer._counts.values()) <= 1_500


def test_verify_detects_corruption(tmp_path):
    run(SyntheticConnector(100), make_writer(tmp_path))
    shard = next((tmp_path / "demo").rglob("*.parquet"))
    shard.write_bytes(shard.read_bytes()[:-1] + b"x")
    with pytest.raises(ValueError, match="checksum"):
        verify(tmp_path / "demo")


def test_parquet_connector_maps_and_resumes_at_any_cursor(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    for f in range(2):
        pq.write_table(pa.table({"mid": [f"m-{f}-{i}" for i in range(50)], "rho": [float(i + 1) for i in range(50)]}),
                       src / f"{f}.parquet", row_group_size=20)
    conn = ParquetCorpusConnector(str(src), {"id": "mid", "name": "mid", "density_kg_m3": "rho"},
                                  {"category": "other", "tier": "computational_bulk", "license_status": "missing",
                                   "source_id": "t"}, batch_rows=7)
    full = list(conn.batches(None))
    ids = [i for b in full for i in b.table["id"].to_pylist()]
    assert len(ids) == 100
    for n, batch in enumerate(full):
        rest = [i for b in conn.batches(batch.cursor) for i in b.table["id"].to_pylist()]
        assert rest == [i for b in full[n + 1:] for i in b.table["id"].to_pylist()]
    with pytest.raises(ValueError, match="missing required"):
        ParquetCorpusConnector(str(src), {"id": "mid"}, {})


def test_csv_connector_resumes(tmp_path):
    path = tmp_path / "t.csv"
    path.write_text("name\n" + "\n".join(f"Row {i}" for i in range(7)) + "\n")

    def to_record(row, i):
        return MaterialRecord.model_validate(base_record(id=f"csv-{i}", name=row["name"]))

    conn = CsvTableConnector(path, to_record, batch_rows=3)
    batches = list(conn.batches(None))
    assert [b.cursor for b in batches] == [3, 6, 7]
    assert next(conn.batches(6)).table["name"].to_pylist() == ["Row 6"]


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_http_client_honours_retry_after():
    sleeps, calls = [], []

    def opener(request, timeout):
        calls.append(request.full_url)
        if len(calls) == 1:
            raise urllib.error.HTTPError(request.full_url, 429, "slow", {"Retry-After": "7"}, None)
        return Response(b'{"ok": true}')

    assert HttpClient(per_second=1e9, opener=opener, sleep=sleeps.append).get_json("https://e.org/a", {"q": 1}) == {"ok": True}
    assert 7.0 in sleeps
    with pytest.raises(ValueError):
        HttpClient(opener=opener).get_json("http://e.org")


def test_http_client_does_not_retry_client_errors():
    calls = []

    def opener(request, timeout):
        calls.append(1)
        raise urllib.error.HTTPError(request.full_url, 404, "no", {}, None)

    with pytest.raises(SourceError, match="e.org answered 404: no"):
        HttpClient(per_second=1e9, opener=opener, sleep=lambda s: None).get_json("https://e.org")
    assert len(calls) == 1


def test_rate_limiter_spaces_calls():
    now, slept = [0.0], []

    def sleep(s):
        slept.append(s)
        now[0] += s

    limiter = RateLimiter(2, clock=lambda: now[0], sleep=sleep)
    for _ in range(3):
        limiter.wait()
    assert slept == [0.5, 0.5]


def test_openalex_cursor_paging_and_crossref_nulls():
    pages = {"*": ({"id": "https://openalex.org/W1", "display_name": "A", "doi": "https://doi.org/10.1/A"}, "n2"),
             "n2": ({"id": "https://openalex.org/W2", "display_name": None, "doi": None}, None)}

    class Fake:
        def get_json(self, url, params):
            work, nxt = pages[params["cursor"]]
            return {"results": [work], "meta": {"next_cursor": nxt}}

    batches: list[Batch] = list(OpenAlexConnector("q", "key", client=Fake()).batches(None))
    assert [b.table["id"][0].as_py() for b in batches] == ["W1", "W2"]
    assert batches[0].table["doi"][0].as_py() == "10.1/a"
    assert parse_crossref({"DOI": "10.1/B"}).title is None


def test_openalex_without_a_key_uses_page_numbers_and_admits_the_cap(capsys):
    asked = []

    class Fake:
        def get_json(self, url, params):
            asked.append(params)
            return {"meta": {"count": 20_000}, "results": [{"id": f"https://openalex.org/W{params['page']}", "display_name": "t"}]}

    assert len(list(OpenAlexConnector("q", per_page=5_000, client=Fake()).batches(None))) == 2
    assert [p["page"] for p in asked] == [1, 2] and not any("cursor" in p for p in asked)
    assert "Incomplete" in capsys.readouterr().err


def test_idf_parser_and_name_rules(tmp_path):
    path = tmp_path / "a.idf"
    path.write_text("! note; with, marks\nMaterial,\n  A b, !- Name, x;\n  1.5; !- end\nX,\n ,\n 2;\n")
    assert list(iter_idf(path)) == [(2, "Material", ["A b", "1.5"]), (5, "X", ["", "2"])]
    assert recycled_from_name("Structural steel, 80% primary material").recycled_content_fraction == 0.2
    assert recycled_from_name("Steel sheet, 65% scrap based").recycled_content_fraction == 0.65
    assert recycled_from_name("Steel wire") is None
    assert strength_from_name("Concrete C25/30").compressive_strength_min_mpa == 25
    assert strength_from_name("Mix (3,000 - 4,000 psi)").compressive_strength_max_mpa == pytest.approx(27.579)
    assert classify("Concrete Block: Perlite filled") == "masonry"


def test_cli_imports_the_parquet_example_from_the_data_guide(tmp_path, monkeypatch, capsys):
    import re
    import sys

    from pipelines.ingest.__main__ import main

    guide = (Path(__file__).parents[2] / "docs/data-guide.md").read_text()
    (tmp_path / "m.json").write_text(re.search(r"```json\n(.*?)```", guide, re.S)[1])
    pq.write_table(pa.table({"uid": ["a", "b"], "material_name": ["x", "y"], "density": [1.0, 2.0]}), tmp_path / "t.parquet")
    monkeypatch.setattr(sys, "argv", ["ingest", "--out", str(tmp_path), "parquet", "--source", str(tmp_path / "t.parquet"),
                                      "--mapping", str(tmp_path / "m.json")])
    main()
    assert json.loads(capsys.readouterr().out)["rows"] == 2
