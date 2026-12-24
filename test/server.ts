/** A local HTTP server in the place of Apple's, and credentials that point at it. */

import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as AppStoreConnect from "../src/index.ts";

export const KEY_ID = "2X9R4HXF34";
export const ISSUER_ID = "57246542-96fe-1a63-e053-0824d011072a";

/** A fresh P-256 key pair: the private half as the `.p8` file Apple issues. */
export const generateKey = async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const body = der
    .toBase64()
    .match(/.{1,64}/g)!
    .join("\n");
  return {
    p8: `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`,
    publicKey: pair.publicKey,
  };
};

/** The requests a server got, with its layer of client and credentials. */
export const serve = async (handler: (request: Request, url: URL) => Response) => {
  const requests: Array<{ readonly url: URL; readonly request: Request; readonly body: string }> =
    [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      requests.push({ url, request, body: await request.clone().text() });
      return handler(request, url);
    },
  });
  const { p8, publicKey } = await generateKey();
  const layer = Layer.mergeAll(
    FetchHttpClient.layer,
    AppStoreConnect.fromApiKey({
      keyId: KEY_ID,
      issuerId: ISSUER_ID,
      privateKey: Redacted.make(p8),
      apiBaseUrl: server.url.origin,
    }),
  );
  return {
    requests,
    publicKey,
    layer,
    origin: server.url.origin,
    [Symbol.asyncDispose]: () => server.stop(true),
  };
};

export const failure = (status: number, code: string, detail: string, headers?: HeadersInit) =>
  Response.json(
    { errors: [{ id: "e1", status: String(status), code, title: "Title.", detail }] },
    { status, ...(headers ? { headers } : {}) },
  );
