import { loadEnvConfig } from "@next/env";

import { DEMO_VARIANT_IDS } from "../../src/server/demo/demo-data";
import { createDemoDatabase } from "../../src/server/demo/demo-database";
import { loadDemoEnvironment } from "../../src/server/demo/demo-environment";
import { runDemoOperation } from "../../src/server/demo/demo-runner";

loadEnvConfig(process.cwd());

async function withDatabase<T>(work: (database: ReturnType<typeof createDemoDatabase>) => Promise<T>) {
  const environment = loadDemoEnvironment(process.env);
  const database = createDemoDatabase(environment);
  try {
    await database.assertTarget();
    return await work(database);
  } finally {
    await database.close();
  }
}

export async function cleanupPhase07E2eRecords(): Promise<void> {
  await withDatabase(async (database) => {
    await database.query(
      `delete from admin_audit_logs
       where target_order_id in (
         select distinct order_id from order_items where variant_id = any($1::uuid[])
       )`,
      [[...DEMO_VARIANT_IDS]],
    );
    await database.query(
      `delete from payment_confirmations
       where order_id in (
         select distinct order_id from order_items where variant_id = any($1::uuid[])
       )`,
      [[...DEMO_VARIANT_IDS]],
    );
    await database.query(
      `delete from order_fulfillments
       where order_id in (
         select distinct order_id from order_items where variant_id = any($1::uuid[])
       )`,
      [[...DEMO_VARIANT_IDS]],
    );
  });
}

export async function resetDemoData(): Promise<void> {
  await cleanupPhase07E2eRecords();
  await runDemoOperation("reset");
  await withDatabase(async (database) => {
    await database.query('delete from "rate_limit"');
  });
}

export async function makeDemoVariantUnavailable(variantId: string): Promise<void> {
  if (!new Set<string>(DEMO_VARIANT_IDS).has(variantId)) {
    throw new Error("Refusing to mutate a non-demo variant.");
  }
  await withDatabase(async (database) => {
    await database.query(
      "update inventory set quantity = 0, reserved_quantity = 0, updated_at = now() where variant_id = $1",
      [variantId],
    );
  });
}

export async function countOrdersByNote(note: string): Promise<number> {
  return withDatabase(async (database) => {
    const result = await database.query<{ count: string }>(
      "select count(*)::text as count from orders where note = $1",
      [note],
    );
    return Number(result.rows[0]?.count ?? "0");
  });
}

export async function readDemoInventory(variantId: string) {
  if (!new Set<string>(DEMO_VARIANT_IDS).has(variantId)) {
    throw new Error("Refusing to inspect a non-demo variant.");
  }
  return withDatabase(async (database) => {
    const result = await database.query<{ quantity: number; reservedQuantity: number }>(
      `select quantity, reserved_quantity as "reservedQuantity"
       from inventory where variant_id = $1`,
      [variantId],
    );
    return result.rows[0] ?? null;
  });
}

export async function readOrderByNumber(orderNumber: string) {
  return withDatabase(async (database) => {
    const orderResult = await database.query<{
      id: string;
      userId: string | null;
      customerName: string;
      phone: string;
      email: string | null;
      address: string;
      note: string | null;
      totalVnd: number;
      paymentMethod: string;
      paymentStatus: string;
      orderStatus: string;
    }>(
      `select id, user_id::text as "userId", customer_name as "customerName", phone, email, address, note,
        total_vnd as "totalVnd", payment_method as "paymentMethod",
        payment_status as "paymentStatus", order_status as "orderStatus"
       from orders where order_number = $1`,
      [orderNumber],
    );
    const order = orderResult.rows[0];
    if (!order) return null;

    const [items, history] = await Promise.all([
      database.query<{
        variantId: string;
        productName: string;
        variantName: string;
        sku: string;
        unitPriceVnd: number;
        quantity: number;
        lineTotalVnd: number;
      }>(
        `select variant_id as "variantId", product_name_snapshot as "productName",
          variant_name_snapshot as "variantName", sku_snapshot as sku,
          unit_price_vnd_snapshot as "unitPriceVnd", quantity,
          line_total_vnd as "lineTotalVnd"
         from order_items where order_id = $1 order by variant_id`,
        [order.id],
      ),
      database.query<{ fromStatus: string | null; toStatus: string }>(
        `select from_status as "fromStatus", to_status as "toStatus"
         from order_status_history where order_id = $1 order by created_at`,
        [order.id],
      ),
    ]);
    const inventory = await database.query<{ quantity: number; reservedQuantity: number }>(
      `select quantity, reserved_quantity as "reservedQuantity"
       from inventory where variant_id = $1`,
      [items.rows[0]?.variantId],
    );

    return { order, items: items.rows, history: history.rows, inventory: inventory.rows[0] ?? null };
  });
}

export async function seedSyntheticBankTransferOrderForE2e(params: {
  userId: string;
  orderNumber: string;
  customerName: string;
  phone: string;
  address: string;
  unitPriceVnd?: number;
}): Promise<{ id: string; orderNumber: string; totalVnd: number }> {
  const unitPriceVnd = params.unitPriceVnd ?? 173_000;
  return withDatabase(async (database) => {
    const orderRow = await database.query<{ id: string }>(
      `insert into orders (
         order_number, user_id, customer_name, phone, address,
         subtotal_vnd, shipping_fee_vnd, total_vnd,
         payment_method, payment_status, order_status
       ) values ($1, $2::uuid, $3, $4, $5, $6, 0, $6, 'bank_transfer', 'pending', 'pending')
       returning id::text as id`,
      [
        params.orderNumber,
        params.userId,
        params.customerName,
        params.phone,
        params.address,
        unitPriceVnd,
      ],
    );
    const orderId = orderRow.rows[0]?.id;
    if (!orderId) throw new Error("Failed to seed synthetic E2E bank transfer order.");

    const variantRow = await database.query<{
      id: string;
      productId: string;
      productName: string;
      variantName: string;
      sku: string;
    }>(
      `select pv.id::text as id, pv.product_id::text as "productId",
         p.name as "productName", pv.label as "variantName", pv.sku
       from product_variants pv
       join products p on p.id = pv.product_id
       where pv.id = $1::uuid`,
      [DEMO_VARIANT_IDS[0]],
    );
    const v = variantRow.rows[0];
    if (!v) throw new Error("Missing demo variant 0 for E2E seed.");

    await database.query(
      `insert into order_items (
         order_id, product_id, variant_id,
         product_name_snapshot, variant_name_snapshot, sku_snapshot,
         unit_price_vnd_snapshot, quantity, line_total_vnd
       ) values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, 1, $7)`,
      [orderId, v.productId, v.id, v.productName, v.variantName, v.sku, unitPriceVnd],
    );

    await database.query(
      `update inventory set reserved_quantity = reserved_quantity + 1, updated_at = now() where variant_id = $1::uuid`,
      [v.id],
    );

    await database.query(
      `insert into order_status_history (order_id, from_status, to_status, note)
       values ($1::uuid, null, 'pending', 'Synthetic local E2E bank transfer seed')`,
      [orderId],
    );

    await database.query(
      `insert into order_fulfillments (order_id) values ($1::uuid)`,
      [orderId],
    );

    return { id: orderId, orderNumber: params.orderNumber, totalVnd: unitPriceVnd };
  });
}

export async function readAdminAuditLogsForOrder(orderId: string): Promise<string[]> {
  return withDatabase(async (database) => {
    const res = await database.query<{ action: string }>(
      `select action from admin_audit_logs where target_order_id = $1::uuid order by created_at asc`,
      [orderId],
    );
    return res.rows.map((r) => r.action);
  });
}
