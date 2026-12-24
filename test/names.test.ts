import { expect, test } from "bun:test";
import { operationName } from "../scripts/names.ts";

test.each([
  ["apps_getCollection", "listApps"],
  ["apps_getInstance", "getApp"],
  ["bundleIds_getInstance", "getBundleId"],
  ["appInfos_getInstance", "getAppInfo"],
  [
    "buildBundles_buildBundleFileSizes_getToManyRelationship",
    "listBuildBundleBuildBundleFileSizeLinkages",
  ],
  ["appCategories_getInstance", "getAppCategory"],
  ["inAppPurchasesV2_getInstance", "getInAppPurchaseV2"],
  ["betaGroups_createInstance", "createBetaGroup"],
  ["apps_builds_getToManyRelated", "listAppBuilds"],
  ["apps_builds_getToManyRelationship", "listAppBuildLinkages"],
  ["builds_app_getToOneRelated", "getBuildApp"],
  ["builds_app_getToOneRelationship", "getBuildAppLinkage"],
  ["betaGroups_builds_createToManyRelationship", "addBetaGroupBuilds"],
  ["betaGroups_builds_deleteToManyRelationship", "removeBetaGroupBuilds"],
  ["apps_betaTesterUsages_getMetrics", "getAppBetaTesterUsagesMetrics"],
])("%s is %s", (operationId, name) => {
  expect(operationName(operationId)).toBe(name);
});

test("an id no rule covers fails the generator", () => {
  expect(() => operationName("apps_archiveInstance")).toThrow("no naming rule");
});
