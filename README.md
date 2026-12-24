# @utopyin/appstoreconnect

A typed [Effect](https://effect.website) client for the [App Store Connect API](https://developer.apple.com/documentation/appstoreconnectapi): apps, builds, TestFlight, in-app purchases, reviews, provisioning, Xcode Cloud, reports and the rest.

It is generated from Apple's OpenAPI document (version 4.6.1, 1183 operations) with the [Distilled](https://github.com/alchemy-run/distilled) toolchain. Every operation is an Effect with typed input, output and errors, and it signs tokens, retries and paginates for you.

This project is not affiliated with Apple.

## Install

```sh
bun add @utopyin/appstoreconnect effect
```

It runs in Bun, Node 24 or later, and Workers.

## Use

```ts
import * as AppStoreConnect from "@utopyin/appstoreconnect";
import * as Apps from "@utopyin/appstoreconnect/apps";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

const program = Effect.gen(function* () {
  const { data } = yield* Apps.listApps({
    "filter[bundleId]": ["com.example.app"],
    "fields[apps]": ["name", "bundleId"],
  });
  return data.map((app) => app.attributes?.name);
});

const live = Layer.mergeAll(FetchHttpClient.layer, AppStoreConnect.CredentialsFromEnv);

console.log(await program.pipe(Effect.provide(live), Effect.runPromise));
```

Each resource is its own import, named after the resource in Apple's paths: `@utopyin/appstoreconnect/builds`, `/betaGroups`, `/customerReviews`. Your program loads only the resources it imports.

Operation names follow from Apple's paths:

| Request | Operation |
| --- | --- |
| `GET /v1/betaGroups` | `listBetaGroups` |
| `GET /v1/betaGroups/{id}` | `getBetaGroup` |
| `POST /v1/betaGroups` | `createBetaGroup` |
| `PATCH /v1/betaGroups/{id}` | `updateBetaGroup` |
| `DELETE /v1/betaGroups/{id}` | `deleteBetaGroup` |
| `GET /v1/betaGroups/{id}/builds` | `listBetaGroupBuilds` |
| `GET /v1/betaGroups/{id}/relationships/builds` | `listBetaGroupBuildLinkages` |
| `POST /v1/betaGroups/{id}/relationships/builds` | `addBetaGroupBuilds` |
| `DELETE /v1/betaGroups/{id}/relationships/builds` | `removeBetaGroupBuilds` |

Query parameters keep Apple's names, such as `"filter[bundleId]"`. Operations that Apple marks as deprecated are left out.

## Credentials

Create an API key in App Store Connect under Users and Access > Integrations. `CredentialsFromEnv` reads it from the environment:

| Variable | Value |
| --- | --- |
| `APP_STORE_CONNECT_KEY_ID` | The key ID |
| `APP_STORE_CONNECT_PRIVATE_KEY` | The contents of the `.p8` file. Line breaks may be written as `\n` |
| `APP_STORE_CONNECT_ISSUER_ID` | The issuer ID. Leave it unset for an individual key |

To pass the key yourself:

```ts
import { fromApiKey } from "@utopyin/appstoreconnect";
import * as Redacted from "effect/Redacted";

const credentials = fromApiKey({
  keyId: "2X9R4HXF34",
  issuerId: "57246542-96fe-1a63-e053-0824d011072a",
  privateKey: Redacted.make(p8),
});
```

Secrets in responses, such as the demo account password for App Review and the URLs that files upload to, are `Redacted` too. Read one with `Redacted.value(...)`.

A key that cannot sign fails with `ConfigError` when the layer is built. Tokens last 19 minutes and are reused until shortly before they expire.

## Pagination

Calling a list operation returns one page. `.pages()` and `.items()` return a `Stream` that follows `links.next`:

```ts
import * as Builds from "@utopyin/appstoreconnect/builds";
import * as Stream from "effect/Stream";

const versions = Builds.listBuilds
  .items({ "filter[app]": ["1234567890"], sort: ["-uploadedDate"], limit: 200 })
  .pipe(
    Stream.map((build) => build.attributes?.version),
    Stream.take(500),
    Stream.runCollect,
  );
```

## Errors

A failed request becomes a class you can catch by tag: `BadRequest`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `UnprocessableEntity`, `TooManyRequests`, or one of the 5xx classes. Any other status is an `UnknownAppStoreConnectError`. The 4xx classes have `errors`, which holds every entry Apple sent, with its `code`, `detail` and `source`:

```ts
import * as BetaGroups from "@utopyin/appstoreconnect/betaGroups";
import * as Effect from "effect/Effect";

const group = BetaGroups.createBetaGroup({
  data: {
    type: "betaGroups",
    attributes: { name: "Friends" },
    relationships: { app: { data: { type: "apps", id: "1234567890" } } },
  },
}).pipe(
  Effect.tapErrorTag("Conflict", (error) =>
    Effect.logError(error.errors?.map((entry) => `${entry.code}: ${entry.detail ?? entry.title}`)),
  ),
);
```

Rate limits, 5xx responses and network failures are retried up to twice. That includes creates, so one that Apple processed before it answered with a 5xx can run twice. Change that for a whole program with `AppStoreConnect.Retry.policy(...)`, or turn it off with `AppStoreConnect.Retry.none`.

## Response checking

Apple's responses do not always match its own document. By default the SDK does not check them: you get what Apple sent, so a field can hold something other than its type says. To check every response against its type, provide a mode:

```ts
import * as AppStoreConnect from "@utopyin/appstoreconnect";
import * as Effect from "effect/Effect";

program.pipe(Effect.provide(AppStoreConnect.ResponseValidation.additionalProperties));
```

| Mode | A field of the wrong type, or a missing one | A field the SDK does not know |
| --- | --- | --- |
| `lenient`, the default | passed on | passed on |
| `additionalProperties` | fails with `AppStoreConnectParseError` | passed on |
| `strict` | fails with `AppStoreConnectParseError` | fails with `AppStoreConnectParseError` |

`strict` suits tests that call Apple. It also fails when Apple adds a field, so do not use it in production.

## Reports

Sales and finance reports arrive as a stream of the bytes Apple sends, a gzip file:

```ts
import { gunzipSync } from "node:zlib";
import * as SalesReports from "@utopyin/appstoreconnect/salesReports";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

const report = Effect.gen(function* () {
  const { body } = yield* SalesReports.listSalesReports({
    "filter[vendorNumber]": ["12345678"],
    "filter[reportType]": ["SALES"],
    "filter[reportSubType]": ["SUMMARY"],
    "filter[frequency]": ["DAILY"],
  });
  const chunks = yield* Stream.runCollect(body);
  return gunzipSync(Buffer.concat(chunks)).toString();
});
```

## Develop

```sh
bun install
bun run generate   # specs/openapi.json + patches/ -> src/services/
bun run check      # types, lint, format
bun run test
```

`src/services/` is generated, so do not edit it. To correct what Apple's document gets wrong about one shape, add a [JSON patch](https://datatracker.ietf.org/doc/html/rfc6902) in `patches/<resource>/`, say in it what shows the real behavior, and generate again. A patch names a shape after Apple's operation ID or schema, as in `AppStoreVersionsBuildUpdateToOneRelationshipRequest`. `bun run convert` writes the patched models, under their final names, to `.generated-specs/`.

To move to a new version of the API, run `bun run spec:fetch`, then `bun run generate`, and add a changeset with `bun run changeset`.

### Release

Merging a changeset to `main` opens a `chore: release` pull request, and merging that one publishes to npm. This needs, once:

1. "Allow GitHub Actions to create and approve pull requests", under Settings > Actions > General.
2. The first version, published by hand: npm accepts a trusted publisher only for a package that exists. Merge the first `chore: release` pull request, whose publish step fails, then run `npm login` and `bun run publish-packages` on `main`.
3. A trusted publisher on npm for this repository, workflow `release.yml` and environment `npm`.

## License

[Apache-2.0](LICENSE). `specs/openapi.json` is Apple's document, [published by Apple](https://developer.apple.com/documentation/appstoreconnectapi) and included unmodified apart from its formatting.
