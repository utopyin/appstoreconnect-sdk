import { expect, test } from "bun:test";
import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as AppStoreConnect from "../src/index.ts";
import * as AppScreenshots from "../src/services/appScreenshots.ts";
import * as Apps from "../src/services/apps.ts";
import * as BetaGroups from "../src/services/betaGroups.ts";
import * as Builds from "../src/services/builds.ts";
import * as SalesReports from "../src/services/salesReports.ts";
import * as Webhooks from "../src/services/webhooks.ts";
import { failure, serve } from "./server.ts";

const app = (id: string) => ({ type: "apps", id, attributes: { name: `App ${id}` } });

test("sends the bearer token, and query parameters under Apple's names", async () => {
  await using server = await serve((_, url) =>
    Response.json({ data: [app("1")], links: { self: url.href } }),
  );
  const page = await Apps.listApps({
    "filter[bundleId]": ["com.example.a", "com.example.b"],
    "fields[apps]": ["name", "bundleId"],
    limit: 2,
  }).pipe(Effect.provide(server.layer), Effect.runPromise);

  expect(page.data[0]!.attributes?.name).toBe("App 1");
  const { url, request } = server.requests[0]!;
  expect(url.pathname).toBe("/v1/apps");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    "filter[bundleId]": "com.example.a,com.example.b",
    "fields[apps]": "name,bundleId",
    limit: "2",
  });
  expect(request.headers.get("authorization")).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  expect(request.headers.get("accept")).toBe("application/json");
});

test("follows links.next with the cursor and the same filters, on the configured host", async () => {
  await using server = await serve((_, url) => {
    const cursor = url.searchParams.get("cursor");
    const next = { null: "B", B: "C", C: undefined }[String(cursor)];
    return Response.json({
      data: [app(cursor ?? "A")],
      links: {
        self: url.href,
        ...(next && { next: `https://elsewhere.invalid/v1/apps?limit=1&cursor=${next}` }),
      },
    });
  });
  const ids = await Apps.listApps.items({ limit: 1, "filter[sku]": ["s"] }).pipe(
    Stream.map((item) => item.id),
    Stream.runCollect,
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  expect([...ids]).toEqual(["A", "B", "C"]);
  expect(server.requests.map(({ url }) => url.search)).toEqual([
    "?filter%5Bsku%5D=s&limit=1",
    "?filter%5Bsku%5D=s&limit=1&cursor=B",
    "?filter%5Bsku%5D=s&limit=1&cursor=C",
  ]);
});

test("stops when links.next repeats the cursor it was given", async () => {
  await using server = await serve((_, url) =>
    Response.json({
      data: [app("1")],
      links: { self: url.href, next: `${url.origin}/v1/apps?cursor=A` },
    }),
  );
  await Apps.listApps
    .pages({})
    .pipe(Stream.runDrain, Effect.provide(server.layer), Effect.runPromise);
  expect(server.requests).toHaveLength(2);
});

test("stops at an empty page that still links to a next one", async () => {
  await using server = await serve((_, url) => {
    const page = Number(url.searchParams.get("cursor") ?? 0);
    return Response.json({
      data: page === 0 ? [app("1")] : [],
      links: { self: url.href, next: `${url.origin}/v1/apps?cursor=${page + 1}` },
    });
  });
  const items = await Apps.listApps
    .items({})
    .pipe(Stream.take(5), Stream.runCollect, Effect.provide(server.layer), Effect.runPromise);
  expect(items).toHaveLength(1);
  expect(server.requests).toHaveLength(2);
});

test("types a failure by status, with Apple's entries", async () => {
  await using server = await serve(() =>
    failure(409, "ENTITY_ERROR.ATTRIBUTE.INVALID.DUPLICATE", "The name is taken."),
  );
  const error = await BetaGroups.createBetaGroup({
    data: {
      type: "betaGroups",
      attributes: { name: "Friends" },
      relationships: { app: { data: { type: "apps", id: "1" } } },
    },
  }).pipe(
    Effect.catchTag("Conflict", (conflict) => Effect.succeed(conflict)),
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  if (!("_tag" in error)) throw new Error("expected a Conflict");
  expect(error.message).toBe("The name is taken.");
  expect(error.errors?.[0]?.code).toBe("ENTITY_ERROR.ATTRIBUTE.INVALID.DUPLICATE");
  expect(JSON.parse(server.requests[0]!.body).data.attributes).toEqual({ name: "Friends" });
});

test("keeps the status of a failure nothing else matches", async () => {
  await using server = await serve(() => failure(406, "NOT_ACCEPTABLE", "No."));
  const error = await Apps.getApp({ id: "1" }).pipe(
    Effect.flip,
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  expect(error).toMatchObject({
    _tag: "UnknownAppStoreConnectError",
    status: 406,
    code: "NOT_ACCEPTABLE",
  });
});

test("retries a rate limit", async () => {
  let calls = 0;
  await using server = await serve(() =>
    ++calls === 1
      ? failure(429, "RATE_LIMIT_EXCEEDED", "Slow down.")
      : Response.json({ data: app("1"), links: { self: "" } }),
  );
  const { data } = await Apps.getApp({ id: "1" }).pipe(
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  expect(data.id).toBe("1");
  expect(calls).toBe(2);
});

test("a gzip report arrives as the bytes Apple sent", async () => {
  const report = "Provider\tSKU\nAPPLE\tsku-1\n";
  await using server = await serve(
    () => new Response(Bun.gzipSync(report), { headers: { "content-type": "application/a-gzip" } }),
  );
  const bytes = await Effect.gen(function* () {
    const { body, contentType } = yield* SalesReports.listSalesReports({
      "filter[vendorNumber]": ["1"],
      "filter[reportType]": ["SALES"],
      "filter[reportSubType]": ["SUMMARY"],
      "filter[frequency]": ["DAILY"],
    });
    expect(contentType).toBe("application/a-gzip");
    return yield* Stream.runCollect(body);
  }).pipe(Effect.provide(server.layer), Effect.runPromise);
  expect(server.requests[0]!.request.headers.get("accept")).toBe("application/a-gzip");
  expect(new TextDecoder().decode(Bun.gunzipSync(Buffer.concat([...bytes])))).toBe(report);
});

test("asks for Apple's own JSON type where an operation has one", async () => {
  await using server = await serve(() => Response.json({ version: "1.0" }));
  const metrics = await Apps.listAppPerfPowerMetrics({ id: "1" }).pipe(
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  expect(metrics.version).toBe("1.0");
  expect(server.requests[0]!.request.headers.get("accept")).toBe(
    "application/vnd.apple.xcode-metrics+json",
  );
});

test("takes secrets redacted and sends their value", async () => {
  await using server = await serve(() =>
    Response.json({ data: { type: "webhooks", id: "1" }, links: { self: "" } }, { status: 201 }),
  );
  await Webhooks.createWebhook({
    data: {
      type: "webhooks",
      attributes: {
        name: "hook",
        url: "https://example.com",
        enabled: true,
        eventTypes: [],
        secret: Redacted.make("s3cret"),
      },
      relationships: { app: { data: { type: "apps", id: "1" } } },
    },
  }).pipe(Effect.provide(server.layer), Effect.runPromise);
  expect(JSON.parse(server.requests[0]!.body).data.attributes.secret).toBe("s3cret");
});

test("an identifier cannot address another resource", async () => {
  await using server = await serve(() => Response.json({}));
  const error = await Apps.getApp({ id: ".." }).pipe(
    AppStoreConnect.Retry.none,
    Effect.flip,
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  expect(error._tag).toBe("InvalidInput");
  expect(server.requests).toHaveLength(0);
});

test("accepts a null attribute, and a related resource that does not exist", async () => {
  await using server = await serve((_, url) =>
    Response.json({
      data: url.pathname.endsWith("/betaAppReviewSubmission")
        ? null
        : { type: "builds", id: "1", attributes: { version: "7", usesNonExemptEncryption: null } },
      links: { self: url.href },
    }),
  );
  const [build, submission] = await Effect.all([
    Builds.getBuild({ id: "1" }),
    Builds.getBuildBetaAppReviewSubmission({ id: "1" }),
  ]).pipe(Effect.provide([server.layer, ResponseValidation.strict]), Effect.runPromise);
  expect(build.data.attributes?.usesNonExemptEncryption).toBeNull();
  expect(submission.data).toBeNull();
});

test("redacts a secret in an included resource, and passes on types it does not know", async () => {
  await using server = await serve((_, url) =>
    Response.json({
      data: [app("1")],
      included: [
        { type: "betaAppReviewDetails", id: "2", attributes: { demoAccountPassword: "hunter2" } },
        { type: "somethingNew", id: "3" },
      ],
      links: { self: url.href },
    }),
  );
  const { included } = await Apps.listApps({ include: ["betaAppReviewDetail"] }).pipe(
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  const [detail, unknown] = included!;
  if (detail?.type !== "betaAppReviewDetails") throw new Error("expected the review detail");
  const password = detail.attributes!.demoAccountPassword!;
  expect(Redacted.isRedacted(password)).toBe(true);
  expect(Redacted.value(password)).toBe("hunter2");
  expect(JSON.stringify(included)).not.toContain("hunter2");
  expect(unknown?.id).toBe("3");
});

test("redacts the URL of an upload, sent with nothing else to authorize it", async () => {
  const url = "https://upload.invalid/part?signature=abc";
  await using server = await serve(() =>
    Response.json({
      data: {
        type: "appScreenshots",
        id: "1",
        attributes: { uploadOperations: [{ method: "PUT", url, offset: 0, length: 5 }] },
      },
      links: { self: "" },
    }),
  );
  const { data } = await AppScreenshots.getAppScreenshot({ id: "1" }).pipe(
    Effect.provide(server.layer),
    Effect.runPromise,
  );
  expect(JSON.stringify(data)).not.toContain("signature");
  expect(Redacted.value(data.attributes!.uploadOperations![0]!.url!)).toBe(url);
});
