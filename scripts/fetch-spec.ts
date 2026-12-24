#!/usr/bin/env bun
/**
 * fetch-spec: download Apple's OpenAPI document into specs/openapi.json.
 *
 * Apple ships it as a zip with one JSON file in it. The committed copy is
 * indented, so a new version shows up as a readable diff.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const SOURCE =
  "https://developer.apple.com/sample-code/app-store-connect/app-store-connect-openapi-specification.zip";
const target = path.resolve(import.meta.dirname, "../specs/openapi.json");

const response = await fetch(SOURCE);
if (!response.ok) throw new Error(`${SOURCE} answered ${response.status}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "asc-spec-"));
try {
  const zip = path.join(dir, "spec.zip");
  await Bun.write(zip, response);
  // `-p` prints the entry instead of extracting it, so the archive cannot choose a path.
  const text = await Bun.$`unzip -p ${zip} "*.json" -x "__MACOSX/*"`.quiet().text();
  const spec = JSON.parse(text);
  if (typeof spec.openapi !== "string" || typeof spec.paths !== "object") {
    throw new Error(`the archive at ${SOURCE} does not hold an OpenAPI document`);
  }
  fs.writeFileSync(target, `${JSON.stringify(spec, null, 2)}\n`);
  console.log(
    `App Store Connect API ${spec.info.version}: ${Object.keys(spec.paths).length} paths`,
  );
} finally {
  fs.rmSync(dir, { recursive: true });
}
