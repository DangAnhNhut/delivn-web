import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { loadEnvConfig } from "@next/env";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

function approvedLocalDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const localHost = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    return localHost && url.pathname === "/delivn_dev" ? raw : undefined;
  } catch {
    return undefined;
  }
}

loadEnvConfig(process.cwd());
const databaseUrl = approvedLocalDatabaseUrl();
const describeDatabase = databaseUrl ? describe : describe.skip;

function runDrizzleStatements(sqlText: string): string[] {
  return sqlText
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

describeDatabase("Phase 07 Migration Safety on Existing Phase 06B Data", () => {
  it("applies 0004_phase07_admin_financial.sql cleanly on populated Phase 06B schema without altering historical data or elevating roles", async () => {
    const tempSchema = `mig_test_${randomUUID().slice(0, 8)}`;
    const client = new Client({ connectionString: databaseUrl! });
    await client.connect();

    try {
      await client.query(`CREATE SCHEMA "${tempSchema}"`);
      await client.query(`SET search_path TO "${tempSchema}"`);

      // 1. Apply Phase 06B schema (0000..0003) in isolated schema
      const migrations = [
        "0000_initial_ecommerce.sql",
        "0001_zippy_slayback.sql",
        "0002_hard_beyonder.sql",
        "0003_colossal_raider.sql",
      ];
      for (const file of migrations) {
        const sql = fs
          .readFileSync(path.join(process.cwd(), "drizzle", file), "utf8")
          .replaceAll('"public".', `"${tempSchema}".`);
        for (const stmt of runDrizzleStatements(sql)) {
          await client.query(stmt);
        }
      }

      // 2. Seed synthetic Phase 06B existing data
      const userId = randomUUID();
      const productId = randomUUID();
      const variantId = randomUUID();
      const orderId = randomUUID();

      await client.query(
        `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'Existing Customer', 'existing@example.local', true)`,
        [userId],
      );
      await client.query(
        `INSERT INTO products (id, slug, name, short_name, category, description, status) VALUES ($1, 'legacy-espresso', 'Legacy Espresso', 'Espresso', 'espresso', 'Desc', 'active')`,
        [productId],
      );
      await client.query(
        `INSERT INTO product_variants (id, product_id, sku, label, weight_grams, price_vnd, active) VALUES ($1, $2, 'DELIVN-ESPRESSO-250', '250g', 250, 173000, true)`,
        [variantId, productId],
      );
      await client.query(
        `INSERT INTO inventory (variant_id, quantity, reserved_quantity) VALUES ($1, 50, 2)`,
        [variantId],
      );
      await client.query(
        `INSERT INTO orders (id, order_number, user_id, customer_name, phone, address, subtotal_vnd, shipping_fee_vnd, total_vnd, payment_method, payment_status, order_status)
         VALUES ($1, 'DLV-20261101-000001', $2, 'Existing Customer', '0901234567', '123 Legacy St', 162000, 0, 162000, 'cod', 'unpaid', 'pending')`,
        [orderId, userId],
      );
      await client.query(
        `INSERT INTO order_items (order_id, product_id, variant_id, product_name_snapshot, variant_name_snapshot, sku_snapshot, unit_price_vnd_snapshot, quantity, line_total_vnd)
         VALUES ($1, $2, $3, 'Legacy Espresso', '250g', 'DELIVN-ESPRESSO-250', 162000, 1, 162000)`,
        [orderId, productId, variantId],
      );

      // 3. Apply 0004_phase07_admin_financial.sql
      const mig0004 = fs
        .readFileSync(path.join(process.cwd(), "drizzle", "0004_phase07_admin_financial.sql"), "utf8")
        .replaceAll('"public".', `"${tempSchema}".`);
      await client.query("BEGIN");
      for (const stmt of runDrizzleStatements(mig0004)) {
        await client.query(stmt);
      }
      await client.query("COMMIT");

      // 4. Verify existing data preservation & defaults
      const userRes = await client.query(`SELECT role FROM "user" WHERE id = $1`, [userId]);
      expect(userRes.rows[0].role).toBe("customer");

      const orderRes = await client.query(
        `SELECT subtotal_vnd, shipping_fee_vnd, total_vnd, payment_status, order_status FROM orders WHERE id = $1`,
        [orderId],
      );
      expect(orderRes.rows[0]).toEqual({
        subtotal_vnd: 162000,
        shipping_fee_vnd: 0,
        total_vnd: 162000,
        payment_status: "unpaid",
        order_status: "pending",
      });

      const invRes = await client.query(
        `SELECT quantity, reserved_quantity FROM inventory WHERE variant_id = $1`,
        [variantId],
      );
      expect(invRes.rows[0]).toEqual({ quantity: 50, reserved_quantity: 2 });

      // 5. Verify new Phase 07 LEFT JOIN query works on historical rows without fulfillment/payment records
      const joinedRes = await client.query(
        `SELECT o.order_number, f.cod_reconciliation_status, p.actual_received_vnd
         FROM orders o
         LEFT JOIN order_fulfillments f ON f.order_id = o.id
         LEFT JOIN payment_confirmations p ON p.order_id = o.id
         WHERE o.id = $1`,
        [orderId],
      );
      expect(joinedRes.rows[0]).toEqual({
        order_number: "DLV-20261101-000001",
        cod_reconciliation_status: null,
        actual_received_vnd: null,
      });
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS "${tempSchema}" CASCADE`).catch(() => {});
      await client.end();
    }
  });
});
