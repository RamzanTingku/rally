// @rally/service-kit/db: the database entry point, for a service's own src/db/ only.
export { createDb, scoped, tenantIdColumn, type Db, type Scoped, type TenantTable } from "./scoped.js";
export { createPool, withTransaction, type DbClient, type DbPool, type Queryable } from "./pg.js";
