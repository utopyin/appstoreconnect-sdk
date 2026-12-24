import { defineConfig } from "oxfmt";

// Distilled's settings, so generated code reads the same as its SDKs.
export default defineConfig({
  printWidth: 100,
  sortPackageJson: true,
  ignorePatterns: ["lib/**", "specs/**", ".generated-specs/**", "**/*.md"],
});
