import * as Pagination from "@distilled.cloud/core/pagination";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

/**
 * Follows `links.next`, the next page's URL, by sending its `cursor` with the
 * same input. Only the cursor is read from the URL, so the request, and the
 * token on it, always go to the configured host.
 */
export const paginateNextLink: Pagination.PaginationStrategy = (operation, input, pagination) => {
  const { inputToken, outputToken } = pagination;
  if (!inputToken || !outputToken) {
    return Pagination.missingPaginationConfig(
      "App Store Connect pagination requires inputToken and outputToken",
    );
  }
  return Stream.paginate(input, (request) =>
    Effect.map(operation(request), (page) => {
      const next = Option.fromNullishOr(
        Pagination.getPath(page, outputToken) as string | null | undefined,
      ).pipe(
        Option.flatMap((url) =>
          Option.fromNullishOr(URL.parse(url, "http://_")?.searchParams.get(inputToken)),
        ),
        // A cursor that does not move would request the same page forever.
        Option.filter((cursor) => cursor !== "" && cursor !== request[inputToken]),
        Option.map((cursor) => ({ ...request, [inputToken]: cursor })),
      );
      return [[page], next] as const;
    }),
  );
};
