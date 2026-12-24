/**
 * No response ends a call in a defect. One call of each kind gets answers
 * Apple should not send. It may succeed or fail with a typed error, but it
 * must not crash the fiber, and it must not fail with `SdkError`, which is how
 * core reports a line that threw.
 *
 * After Distilled's packages/core/test/hostile.test.ts.
 */

import { expect, test } from "bun:test";
import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as AppStoreConnect from "../src/index.ts";
import * as Apps from "../src/services/apps.ts";
import * as AppScreenshots from "../src/services/appScreenshots.ts";
import * as BetaGroups from "../src/services/betaGroups.ts";
import * as SalesReports from "../src/services/salesReports.ts";
import { generateKey, KEY_ID } from "./server.ts";

const calls = {
  "a resource with secrets": AppScreenshots.getAppScreenshot({ id: "1" }),
  // Bounded: a page that always links to a new one would never end.
  "a stream of pages": Apps.listApps.items({}).pipe(Stream.take(5), Stream.runDrain),
  "a report": SalesReports.listSalesReports({
    "filter[vendorNumber]": ["1"],
    "filter[reportType]": ["SALES"],
    "filter[reportSubType]": ["SUMMARY"],
    "filter[frequency]": ["DAILY"],
  }).pipe(Effect.flatMap(({ body }) => Stream.runDrain(body))),
  "a create": BetaGroups.createBetaGroup({
    data: {
      type: "betaGroups",
      attributes: { name: "Friends" },
      relationships: { app: { data: { type: "apps", id: "1" } } },
    },
  }),
};

// No redirect: core takes one that leads nowhere for a success, and a report's
// `body` is then not a stream. Apple has not been seen to send one.
const STATUSES = [200, 201, 204, 400, 401, 404, 409, 418, 429, 500, 503];
const TYPES = ["application/json", "text/html", undefined];
const BODIES = [
  "",
  "null",
  "[]",
  "{}",
  '"x"',
  "0",
  "true",
  "{",
  "[1,",
  "<html><body>502 Bad Gateway</body></html>",
  "\u0000\u0001\ufffd binary",
  '{"data":null,"included":null,"links":null,"meta":null,"errors":null}',
  '{"data":"x","included":"x","links":"x","meta":"x","errors":"x"}',
  '{"data":[null,1,"x",{}],"included":[null,1,{"type":null}],"links":{"next":7},"errors":[null]}',
  '{"data":[{"type":"apps","id":"1"}],"links":{"next":"not a url"}}',
  '{"data":[{"type":"apps","id":"1"}],"links":{"next":"https://example.com/?cursor="}}',
  '{"data":{"attributes":{"uploadOperations":[null,{"url":null},{"url":7}]}}}',
  '{"data":{"attributes":{"uploadOperations":"x"}}}',
  '{"errors":[]}',
  '{"errors":[{"code":null,"title":{},"detail":[],"meta":7,"source":"x"}]}',
  '{"errors":{"code":"x"}}',
];

test("a response Apple should not send fails the call with a typed error, or is passed on", async () => {
  let reply = () => new Response();
  const { p8 } = await generateKey();
  const layer = Layer.mergeAll(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) => Effect.sync(() => HttpClientResponse.fromWeb(request, reply()))),
    ),
    AppStoreConnect.fromApiKey({ keyId: KEY_ID, privateKey: Redacted.make(p8) }),
  );
  const context = await Effect.runPromise(Effect.scoped(Layer.build(layer)));

  const defects: string[] = [];
  let succeeded = 0;
  let failed = 0;
  for (const [name, call] of Object.entries<
    Effect.Effect<unknown, { readonly _tag: string }, AppStoreConnect.AppStoreConnectOpContext>
  >(calls)) {
    for (const mode of ["lenient", "strict"] as const) {
      for (const status of STATUSES) {
        for (const type of TYPES) {
          for (const body of BODIES) {
            reply = () =>
              new Response(status === 204 ? null : body, {
                status,
                // Values that the headers a client reads should not have.
                headers: { "retry-after": "soon", ...(type && { "content-type": type }) },
              });
            const exit = await call.pipe(
              AppStoreConnect.Retry.none,
              Effect.provide(ResponseValidation[mode]),
              Effect.provideContext(context),
              Effect.runPromiseExit,
            );
            if (Exit.isSuccess(exit)) {
              succeeded++;
              continue;
            }
            failed++;
            const error = Cause.squash(exit.cause) as { readonly _tag?: string };
            if (
              Cause.hasDies(exit.cause) ||
              error._tag === undefined ||
              error._tag === "SdkError"
            ) {
              defects.push(`${name}, ${mode}, ${status} ${type} ${body}: ${String(error)}`);
            }
          }
        }
      }
    }
  }
  expect(defects).toEqual([]);
  // The replies reached the calls: some pass, and some fail.
  expect(succeeded).toBeGreaterThan(0);
  expect(failed).toBeGreaterThan(0);
}, 60_000);
