import { ulid } from "ulid";
import { divRound, type LineUnit } from "@rally/shared";
import { withTransaction, type DbPool, type Queryable } from "@rally/service-kit/db";

export interface CatalogItem {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: LineUnit;
  currency: string;
  priceMinor: number;
  costMinor: number;
  vendorName: string | null;
  archived: boolean;
  updatedAt: string;
}

export interface PackagePart {
  itemId: string;
  name: string;
  unit: LineUnit;
  qtyMilli: number;
  priceMinor: number;
  costMinor: number;
}

/**
 * A package's price comes from its parts. Per-guest parts depend on the guest count, so they are added up
 * separately: "৳80,000 + ৳1,250 per guest".
 */
export interface CatalogPackage {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  currency: string;
  parts: PackagePart[];
  fixedPriceMinor: number;
  fixedCostMinor: number;
  perGuestPriceMinor: number;
  perGuestCostMinor: number;
  archived: boolean;
  updatedAt: string;
}

interface ItemRow {
  id: string;
  kind: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: LineUnit;
  currency: string;
  price_minor: string | number | null;
  cost_minor: string | number | null;
  vendor_name: string | null;
  archived_at: Date | null;
  updated_at: Date;
}

const toItem = (r: ItemRow): CatalogItem => ({
  id: r.id,
  name: r.name,
  description: r.description,
  category: r.category,
  unit: r.unit,
  currency: r.currency,
  priceMinor: Number(r.price_minor ?? 0),
  costMinor: Number(r.cost_minor ?? 0),
  vendorName: r.vendor_name,
  archived: r.archived_at !== null,
  updatedAt: r.updated_at.toISOString(),
});

export function packageTotals(parts: PackagePart[]) {
  const t = { fixedPriceMinor: 0, fixedCostMinor: 0, perGuestPriceMinor: 0, perGuestCostMinor: 0 };
  for (const p of parts) {
    if (p.unit === "per_guest") {
      t.perGuestPriceMinor += p.priceMinor;
      t.perGuestCostMinor += p.costMinor;
    } else {
      t.fixedPriceMinor += divRound(p.priceMinor * p.qtyMilli, 1000);
      t.fixedCostMinor += divRound(p.costMinor * p.qtyMilli, 1000);
    }
  }
  return t;
}

export interface ItemInput {
  name: string;
  description?: string | null | undefined;
  category?: string | null | undefined;
  unit: LineUnit;
  currency: string;
  priceMinor: number;
  costMinor: number;
  vendorName?: string | null | undefined;
}

export interface PackageInput {
  name: string;
  description?: string | null | undefined;
  category?: string | null | undefined;
  currency: string;
  parts: { itemId: string; qtyMilli: number }[];
}

/** Reads and writes the catalogue. Every query names the agency. */
export function catalogStore(pool: DbPool) {
  async function partsOf(db: Queryable, tenantId: string, packageIds: string[]) {
    if (packageIds.length === 0) return new Map<string, PackagePart[]>();
    const { rows } = await db.query<{
      package_id: string;
      item_id: string;
      qty_milli: number;
      name: string;
      unit: LineUnit;
      price_minor: string;
      cost_minor: string;
    }>(
      `SELECT p.package_id, p.item_id, p.qty_milli, i.name, i.unit, i.price_minor, i.cost_minor
       FROM catalog_package_items p JOIN catalog_items i ON i.id = p.item_id
       WHERE p.tenant_id = $1 AND p.package_id = ANY($2) ORDER BY p.position`,
      [tenantId, packageIds],
    );
    const out = new Map<string, PackagePart[]>();
    for (const r of rows) {
      const list = out.get(r.package_id) ?? [];
      list.push({
        itemId: r.item_id,
        name: r.name,
        unit: r.unit,
        qtyMilli: r.qty_milli,
        priceMinor: Number(r.price_minor),
        costMinor: Number(r.cost_minor),
      });
      out.set(r.package_id, list);
    }
    return out;
  }

  async function checkParts(db: Queryable, tenantId: string, input: PackageInput) {
    const ids = input.parts.map((p) => p.itemId);
    const { rows } = await db.query<{ id: string; currency: string }>(
      `SELECT id, currency FROM catalog_items
       WHERE tenant_id = $1 AND id = ANY($2) AND kind = 'item' AND archived_at IS NULL`,
      [tenantId, ids],
    );
    const found = new Map(rows.map((r) => [r.id, r.currency]));
    const errors = input.parts.flatMap((p, i) =>
      !found.has(p.itemId)
        ? [{ path: `parts.${i}.itemId`, message: "Pick an item from your catalogue" }]
        : found.get(p.itemId) !== input.currency
          ? [{ path: `parts.${i}.itemId`, message: "Every item in a package needs the same currency" }]
          : [],
    );
    return errors;
  }

  async function writeParts(db: Queryable, tenantId: string, packageId: string, input: PackageInput) {
    await db.query("DELETE FROM catalog_package_items WHERE tenant_id = $1 AND package_id = $2", [tenantId, packageId]);
    for (const [i, p] of input.parts.entries()) {
      await db.query(
        `INSERT INTO catalog_package_items (tenant_id, package_id, item_id, qty_milli, position) VALUES ($1, $2, $3, $4, $5)`,
        [tenantId, packageId, p.itemId, p.qtyMilli, i],
      );
    }
  }

  return {
    async list(tenantId: string, opts: { q?: string | undefined; archived?: boolean | undefined } = {}) {
      const params: unknown[] = [tenantId];
      let where = "tenant_id = $1";
      if (!opts.archived) where += " AND archived_at IS NULL";
      if (opts.q) {
        params.push(`%${opts.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
        where += ` AND (name ILIKE $${params.length} OR category ILIKE $${params.length})`;
      }
      const { rows } = await pool.query<ItemRow>(
        `SELECT id, kind, name, description, category, unit, currency, price_minor, cost_minor, vendor_name,
                archived_at, updated_at
         FROM catalog_items WHERE ${where} ORDER BY lower(coalesce(category, '')), lower(name)`,
        params,
      );
      const items = rows.filter((r) => r.kind === "item").map(toItem);
      const pkgRows = rows.filter((r) => r.kind === "package");
      const parts = await partsOf(
        pool,
        tenantId,
        pkgRows.map((r) => r.id),
      );
      const packages: CatalogPackage[] = pkgRows.map((r) => {
        const ps = parts.get(r.id) ?? [];
        return {
          id: r.id,
          name: r.name,
          description: r.description,
          category: r.category,
          currency: r.currency,
          parts: ps,
          ...packageTotals(ps),
          archived: r.archived_at !== null,
          updatedAt: r.updated_at.toISOString(),
        };
      });
      return { items, packages };
    },

    async createItem(tenantId: string, input: ItemInput): Promise<string> {
      const id = ulid();
      await pool.query(
        `INSERT INTO catalog_items (id, tenant_id, kind, name, description, category, unit, currency, price_minor,
           cost_minor, vendor_name)
         VALUES ($1, $2, 'item', $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          tenantId,
          input.name,
          input.description ?? null,
          input.category ?? null,
          input.unit,
          input.currency,
          input.priceMinor,
          input.costMinor,
          input.vendorName ?? null,
        ],
      );
      return id;
    },

    async updateItem(tenantId: string, id: string, input: ItemInput): Promise<boolean> {
      const { rowCount } = await pool.query(
        `UPDATE catalog_items SET name = $3, description = $4, category = $5, unit = $6, currency = $7,
           price_minor = $8, cost_minor = $9, vendor_name = $10, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND kind = 'item'`,
        [
          tenantId,
          id,
          input.name,
          input.description ?? null,
          input.category ?? null,
          input.unit,
          input.currency,
          input.priceMinor,
          input.costMinor,
          input.vendorName ?? null,
        ],
      );
      return rowCount === 1;
    },

    /** Returns field errors, or the new package's id. */
    async createPackage(
      tenantId: string,
      input: PackageInput,
    ): Promise<{ id: string } | { errors: { path: string; message: string }[] }> {
      return withTransaction(pool, async (db) => {
        const errors = await checkParts(db, tenantId, input);
        if (errors.length) return { errors };
        const id = ulid();
        await db.query(
          `INSERT INTO catalog_items (id, tenant_id, kind, name, description, category, unit, currency)
           VALUES ($1, $2, 'package', $3, $4, $5, 'each', $6)`,
          [id, tenantId, input.name, input.description ?? null, input.category ?? null, input.currency],
        );
        await writeParts(db, tenantId, id, input);
        return { id };
      });
    },

    async updatePackage(
      tenantId: string,
      id: string,
      input: PackageInput,
    ): Promise<{ id: string } | { errors: { path: string; message: string }[] } | undefined> {
      return withTransaction(pool, async (db) => {
        const { rowCount } = await db.query(
          `UPDATE catalog_items SET name = $3, description = $4, category = $5, currency = $6, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND kind = 'package'`,
          [tenantId, id, input.name, input.description ?? null, input.category ?? null, input.currency],
        );
        if (rowCount !== 1) return undefined;
        const errors = await checkParts(db, tenantId, input);
        if (errors.length) return { errors };
        await writeParts(db, tenantId, id, input);
        return { id };
      });
    },

    /** Archived entries leave pickers but stay on old quotes and packages. */
    async setArchived(tenantId: string, id: string, archived: boolean): Promise<boolean> {
      const { rowCount } = await pool.query(
        `UPDATE catalog_items SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id],
      );
      return rowCount === 1;
    },
  };
}
