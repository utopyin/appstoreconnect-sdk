/**
 * smoke: import every module the built package exports, by package name, and
 * run one call against a local server. Run it with Node after `bun run build`.
 */

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import * as fs from "node:fs";
import { createServer } from "node:http";
import * as AppStoreConnect from "@utopyin/appstoreconnect";
import * as Apps from "@utopyin/appstoreconnect/apps";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

const services = fs
  .readdirSync(new URL("../lib/services", import.meta.url))
  .filter((file) => file.endsWith(".js") && file !== "index.js");
for (const file of services) {
  const module = await import(`@utopyin/appstoreconnect/${file.slice(0, -3)}`);
  assert(Object.keys(module).length > 0, `${file} exports nothing`);
}

const server = createServer((request, response) => {
  assert.match(request.headers.authorization, /^Bearer /);
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ data: { type: "apps", id: "1" }, links: { self: request.url } }));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const { data } = await Apps.getApp({ id: "1" }).pipe(
  Effect.provide(
    Layer.mergeAll(
      FetchHttpClient.layer,
      AppStoreConnect.fromApiKey({
        keyId: "KEY",
        privateKey: Redacted.make(privateKey.export({ type: "pkcs8", format: "pem" })),
        apiBaseUrl: `http://127.0.0.1:${server.address().port}`,
      }),
    ),
  ),
  Effect.runPromise,
);
server.close();
server.closeAllConnections();
assert.equal(data.id, "1");
console.log(`${services.length} modules import in Node ${process.version}, and a call works`);
