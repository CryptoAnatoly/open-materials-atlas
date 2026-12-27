"""Literature metadata from OpenAlex (CC0) and Crossref. Metadata only: no abstracts, no property values."""
from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pyarrow as pa
from oma_schemas import LiteratureRecord

from pipelines.ingest.base import Batch, Connector, HttpClient

LITERATURE_SCHEMA = pa.schema([
    ("id", pa.string()), ("doi", pa.string()), ("title", pa.string()), ("publication_year", pa.int32()),
    ("authors", pa.list_(pa.string())), ("venue", pa.string()), ("work_license", pa.string()),
    ("metadata_source", pa.string()),
])


def _table(records: list[LiteratureRecord]) -> pa.Table:
    return pa.Table.from_pylist([r.model_dump(exclude={"schema_version"}) for r in records], schema=LITERATURE_SCHEMA)


def parse_openalex(work: dict[str, Any]) -> LiteratureRecord:
    location = work.get("primary_location") or {}
    doi = work.get("doi")
    return LiteratureRecord(
        id=work["id"].rsplit("/", 1)[-1], doi=doi.removeprefix("https://doi.org/").lower() if doi else None,
        title=work.get("display_name"), publication_year=work.get("publication_year"),
        authors=[n for a in work.get("authorships") or [] if (n := (a.get("author") or {}).get("display_name"))],
        venue=(location.get("source") or {}).get("display_name"), work_license=location.get("license"),
        metadata_source="openalex")


def parse_crossref(item: dict[str, Any]) -> LiteratureRecord:
    dates = (item.get("issued") or {}).get("date-parts") or [[None]]
    return LiteratureRecord(
        id=f"doi:{item['DOI'].lower()}", doi=item["DOI"].lower(), title=(item.get("title") or [None])[0],
        publication_year=dates[0][0] if dates[0] else None,
        authors=[" ".join(filter(None, [a.get("given"), a.get("family")])) or a.get("name", "")
                 for a in item.get("author") or []],
        venue=(item.get("container-title") or [None])[0],
        work_license=next((entry.get("URL") for entry in item.get("license") or []), None),
        metadata_source="crossref")


class OpenAlexConnector(Connector):
    name = "openalex"

    def __init__(self, search: str, api_key: str | None = None, per_page: int = 100,
                 client: HttpClient | None = None) -> None:
        self.search, self.api_key, self.per_page = search, api_key, per_page
        self.client = client or HttpClient(per_second=5)

    def batches(self, cursor: Any) -> Iterator[Batch]:
        page = cursor or "*"
        while page:
            params = {"search": self.search, "per-page": self.per_page, "cursor": page,
                      "select": "id,doi,display_name,publication_year,authorships,primary_location"}
            if self.api_key:
                params["api_key"] = self.api_key
            data = self.client.get_json("https://api.openalex.org/works", params)
            if not data["results"]:
                return
            page = data["meta"].get("next_cursor")
            yield Batch(_table([parse_openalex(w) for w in data["results"]]), page)
            if page is None:
                return


class CrossrefConnector(Connector):
    name = "crossref"

    def __init__(self, query: str, rows: int = 200, client: HttpClient | None = None) -> None:
        self.query, self.rows, self.client = query, rows, client or HttpClient(per_second=3)

    def batches(self, cursor: Any) -> Iterator[Batch]:
        page = cursor or "*"
        while page:
            message = self.client.get_json("https://api.crossref.org/works", {
                "query.bibliographic": self.query, "rows": self.rows, "cursor": page})["message"]
            if not message["items"]:
                return
            page = message.get("next-cursor")
            yield Batch(_table([parse_crossref(i) for i in message["items"]]), page)
            if len(message["items"]) < self.rows:
                return
