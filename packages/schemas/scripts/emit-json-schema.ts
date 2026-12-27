import { mkdirSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { FacetIndex, LiteratureRecord, ManifestPart, MaterialRecord, SCHEMA_VERSION, ShardManifest } from "../src/index.ts";

const out = new URL("../json-schema/", import.meta.url);
mkdirSync(out, { recursive: true });
const all = { "material-record": MaterialRecord, "literature-record": LiteratureRecord, "shard-manifest": ShardManifest, "manifest-part": ManifestPart, "facet-index": FacetIndex };
for (const [name, schema] of Object.entries(all)) {
  const json = { $id: `urn:open-materials-atlas:${name}:${SCHEMA_VERSION}`, title: name, ...z.toJSONSchema(schema, { io: "input" }) };
  writeFileSync(new URL(`${name}.v1.schema.json`, out), JSON.stringify(json, null, 2) + "\n");
}
