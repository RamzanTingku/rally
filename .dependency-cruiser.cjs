// Architecture rules checked by `pnpm lint:deps` (TDD §5.1, §2.3). Run after a build: workspace
// packages resolve to their dist/ output.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "raw-db-outside-db",
      severity: "error",
      comment:
        "Only a service's own src/db/ may hold the raw database client; everything else goes through its scoped repositories (TDD §5.1 rule 2).",
      from: { path: "^services/[^/]+/src/", pathNot: "^services/[^/]+/src/db/" },
      to: {
        // The pg driver and drizzle-orm/node-postgres, plus @rally/service-kit/db (createDb, scoped).
        path: ["(^|/)pg(/|$)", "(^|/)node-postgres(/|$)", "^packages/service-kit/(src|dist)/db/"],
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "no-service-imports-another",
      severity: "error",
      comment:
        "Services talk through the gateway, internal calls and events, never by importing each other (TDD §2.3). Only the bundle composes them.",
      from: { path: "^services/([^/]+)/", pathNot: "^services/bundle/" },
      to: { path: "^services/", pathNot: ["^services/$1/"] },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      comment: "An import that resolves to nothing, such as another service a package doesn't depend on.",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    // Workspace packages resolve to their dist/ output: check those imports, but don't crawl into them.
    doNotFollow: { path: "(^|/)(node_modules|dist)/" },
    exclude: { path: "(^|/)coverage/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "types", "default"],
      mainFields: ["main", "types"],
    },
  },
};
