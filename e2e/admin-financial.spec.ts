import { expect, test, type APIResponse } from "@playwright/test";

import { DEMO_VARIANTS } from "../src/server/demo/demo-data";
import {
  authenticateE2eUser,
  cleanupE2eAuthUsers,
  E2E_ADMIN_CUSTOMER_EMAIL,
  E2E_ADMIN_OPERATOR_EMAIL,
  E2E_ADMIN_OTHER_EMAIL,
  readE2eUserId,
  setE2eUserRole,
} from "./support/auth";
import { E2E_CUSTOMER } from "./support/commerce-flow";
import {
  readAdminAuditLogsForOrder,
  readDemoInventory,
  resetDemoData,
  seedSyntheticBankTransferOrderForE2e,
} from "./support/demo-db";
import { monitorRuntime } from "./support/runtime-monitor";

async function readCsvResponse(response: APIResponse): Promise<string> {
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  const buffer = await response.body();
  expect(buffer[0]).toBe(0xef);
  expect(buffer[1]).toBe(0xbb);
  expect(buffer[2]).toBe(0xbf);
  return buffer.toString("utf8");
}

test.describe.serial("Admin order management, financial reconciliation & authorization", () => {
  test.beforeAll(async () => {
    await resetDemoData();
    await cleanupE2eAuthUsers();
  });

  test.beforeEach(async () => {
    await resetDemoData();
    await cleanupE2eAuthUsers();
  });

  test.afterAll(async () => {
    await resetDemoData();
    await cleanupE2eAuthUsers();
  });

  test("enforces guest/customer/ownership authorization, Admin UI/API access, and immediate role revocation", async ({
    browser,
  }) => {
    // 1. Guest boundaries on Admin UI & APIs
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    await guestPage.goto("/admin");
    await expect(guestPage).toHaveURL(/\/tai-khoan\/dang-nhap\?returnTo=%2Fadmin$/);

    const guestOrdersRes = await guestPage.request.get("/api/admin/orders");
    expect(guestOrdersRes.status()).toBe(401);
    expect(guestOrdersRes.headers()["cache-control"]).toBe("no-store");

    const guestExportRes = await guestPage.request.get("/api/admin/reports/export?type=orders");
    expect(guestExportRes.status()).toBe(401);
    expect(guestExportRes.headers()["cache-control"]).toBe("no-store");
    await guestContext.close();

    // 2. Customer creates COD order & is blocked from /admin
    const custContext = await browser.newContext();
    const custPage = await custContext.newPage();
    await authenticateE2eUser(custPage, E2E_ADMIN_CUSTOMER_EMAIL, "E2E Admin Flow Customer");

    await custPage.goto("/admin");
    await expect(custPage).toHaveURL(/\/tai-khoan$/);
    const custAdminApiRes = await custPage.request.get("/api/admin/orders");
    expect(custAdminApiRes.status()).toBe(403);
    expect(custAdminApiRes.headers()["cache-control"]).toBe("no-store");

    const orderRes = await custPage.request.post("/api/checkout", {
      data: {
        customer: {
          name: E2E_CUSTOMER.name,
          phone: E2E_CUSTOMER.phone,
          address: E2E_CUSTOMER.address,
          note: "Admin RBAC & ownership E2E test",
        },
        paymentMethod: "cod",
        expectedSubtotalVnd: 173_000,
        items: [{ variantId: DEMO_VARIANTS[0].id, quantity: 1, expectedUnitPriceVnd: 173_000 }],
      },
    });
    expect(orderRes.status()).toBe(201);
    const createdOrder = (await orderRes.json()) as { id: string; orderNumber: string };

    // 3. Cross-customer order ownership isolation matches nonexistent order behavior (404)
    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await authenticateE2eUser(otherPage, E2E_ADMIN_OTHER_EMAIL, "Other E2E Customer");
    const foreignOrderRes = await otherPage.request.get(
      `/tai-khoan/don-hang/${createdOrder.orderNumber}`,
    );
    const missingOrderRes = await otherPage.request.get("/tai-khoan/don-hang/DLV-00000000-999999");
    expect(foreignOrderRes.status()).toBe(404);
    expect(missingOrderRes.status()).toBe(404);
    await otherContext.close();

    // 4. Elevate synthetic operator in isolated delivn_e2e -> Admin UI loads cleanly
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    const runtime = monitorRuntime(adminPage);
    await authenticateE2eUser(adminPage, E2E_ADMIN_OPERATOR_EMAIL, "Synthetic Admin Operator");
    await setE2eUserRole(E2E_ADMIN_OPERATOR_EMAIL, "admin");

    await adminPage.goto("/admin");
    await expect(
      adminPage.getByRole("heading", { name: "ĐƠN HÀNG & ĐỐI SOÁT TÀI CHÍNH" }),
    ).toBeVisible();
    await expect(adminPage.getByText(createdOrder.orderNumber)).toBeVisible();

    await adminPage.goto(`/admin/orders/${createdOrder.id}`);
    await expect(adminPage.getByText(createdOrder.orderNumber).first()).toBeVisible();

    // 5. Immediate DB role revocation takes effect without logout/cookie expiration
    await setE2eUserRole(E2E_ADMIN_OPERATOR_EMAIL, "customer");
    const revokedApiRes = await adminPage.request.get("/api/admin/orders");
    expect(revokedApiRes.status()).toBe(403);
    expect(revokedApiRes.headers()["cache-control"]).toBe("no-store");

    await adminPage.goto("/admin");
    await expect(adminPage).toHaveURL(/\/tai-khoan$/);

    runtime.assertClean();
    await adminContext.close();
    await custContext.close();
  });

  test("completes COD fulfillment, internal note isolation, COD remittance reconciliation, invoice tracking, and sanitized CSV exports", async ({
    browser,
  }) => {
    const custContext = await browser.newContext();
    const custPage = await custContext.newPage();
    await authenticateE2eUser(custPage, E2E_ADMIN_CUSTOMER_EMAIL, "COD Lifecycle Customer");

    const orderRes = await custPage.request.post("/api/checkout", {
      data: {
        customer: {
          name: E2E_CUSTOMER.name,
          phone: E2E_CUSTOMER.phone,
          address: E2E_CUSTOMER.address,
          note: "Admin COD & CSV E2E test",
        },
        paymentMethod: "cod",
        expectedSubtotalVnd: 173_000,
        items: [{ variantId: DEMO_VARIANTS[0].id, quantity: 1, expectedUnitPriceVnd: 173_000 }],
      },
    });
    expect(orderRes.status()).toBe(201);
    const createdOrder = (await orderRes.json()) as {
      id: string;
      orderNumber: string;
      totalVnd: number;
    };
    expect(createdOrder.totalVnd).toBe(203_000);

    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    const runtime = monitorRuntime(adminPage);
    await authenticateE2eUser(adminPage, E2E_ADMIN_OPERATOR_EMAIL, "COD Admin Operator");
    await setE2eUserRole(E2E_ADMIN_OPERATOR_EMAIL, "admin");

    await adminPage.goto(`/admin/orders/${createdOrder.id}`);
    await adminPage.getByRole("button", { name: "Xác nhận đơn hàng" }).click();
    await expect(adminPage.getByRole("button", { name: "Chuyển sang Đang chuẩn bị" })).toBeVisible();

    for (const toStatus of ["preparing", "shipping"] as const) {
      const trRes = await adminPage.request.post(`/api/admin/orders/${createdOrder.id}`, {
        data: { action: "transition_status", toStatus },
      });
      expect(trRes.status()).toBe(200);
    }

    const shipRes = await adminPage.request.post(`/api/admin/orders/${createdOrder.id}`, {
      data: {
        action: "update_shipping",
        carrierName: "DELIVN E2E Express",
        trackingNumber: "TRK-E2E-2026",
        trackingUrl: "https://tracking.example.com/TRK-E2E-2026",
        shippingNote: "INTERNAL-SECRET-WAREHOUSE-NOTE",
      },
    });
    expect(shipRes.status()).toBe(200);

    // Customer sees carrier & tracking number, never internal shippingNote
    await custPage.goto(`/tai-khoan/don-hang/${createdOrder.orderNumber}`);
    const custBody = await custPage.locator("body").innerText();
    expect(custBody).toContain("DELIVN E2E Express");
    expect(custBody).toContain("TRK-E2E-2026");
    expect(custBody).not.toContain("INTERNAL-SECRET-WAREHOUSE-NOTE");

    // Two-step COD collection -> remittance + actual carrier cost + duplicate guard
    const codCollected = await adminPage.request.post(`/api/admin/orders/${createdOrder.id}`, {
      data: { action: "record_cod_collection", collectedAmountVnd: 203_000 },
    });
    expect(codCollected.status()).toBe(200);

    const codRemitted = await adminPage.request.post(`/api/admin/orders/${createdOrder.id}`, {
      data: {
        action: "record_cod_remittance",
        remittedAmountVnd: 168_000,
        actualCarrierShippingCostVnd: 35_000,
        verifiedDeductionsVnd: 0,
        remittanceReference: "REM-E2E-001",
      },
    });
    expect(codRemitted.status()).toBe(200);

    const dupCodRem = await adminPage.request.post(`/api/admin/orders/${createdOrder.id}`, {
      data: {
        action: "record_cod_remittance",
        remittedAmountVnd: 168_000,
        remittanceReference: "REM-E2E-DUP",
      },
    });
    expect(dupCodRem.status()).toBe(409);

    // Invoice reference with formula-injection test payload
    const todayVn = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    const invRes = await adminPage.request.post(`/api/admin/orders/${createdOrder.id}`, {
      data: {
        action: "update_invoice",
        invoiceStatus: "issued",
        invoiceNumber: "0000456",
        invoiceSeries: "1C26TDL",
        invoiceIssueDate: todayVn,
        invoiceProviderRef: "INVPROV-E2E-456",
        invoiceAmountVnd: 203_000,
        invoiceAdjustmentRef: "+SUM(A1:A2)",
      },
    });
    expect(invRes.status()).toBe(200);
    const detailJson = (await invRes.json()) as {
      totalVnd: number;
      fulfillment: {
        actualCarrierShippingCostVnd: number;
        codRemittedAmountVnd: number;
        invoiceNumber: string;
      };
    };
    expect(detailJson.totalVnd).toBe(203_000);
    expect(detailJson.fulfillment.codRemittedAmountVnd).toBe(168_000);
    expect(detailJson.fulfillment.actualCarrierShippingCostVnd).toBe(35_000);
    expect(detailJson.fulfillment.invoiceNumber).toBe("0000456");

    // Verify reconciliation & invoices CSV exports (BOM, PII minimization, formula injection guard)
    const reconCsv = await readCsvResponse(
      await adminPage.request.get(
        `/api/admin/reports/export?type=reconciliation&dateFrom=${todayVn}&dateTo=${todayVn}`,
      ),
    );
    expect(reconCsv).toContain(createdOrder.orderNumber);
    expect(reconCsv).toContain("168000");
    expect(reconCsv).toContain("35000");
    expect(reconCsv).not.toContain(E2E_CUSTOMER.phone);
    expect(reconCsv).not.toContain(E2E_CUSTOMER.address);

    const invCsv = await readCsvResponse(
      await adminPage.request.get(
        `/api/admin/reports/export?type=invoices&dateFrom=${todayVn}&dateTo=${todayVn}`,
      ),
    );
    expect(invCsv).toContain("0000456");
    expect(invCsv).toContain("'+SUM(A1:A2)");

    const auditActions = await readAdminAuditLogsForOrder(createdOrder.id);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "ORDER_STATUS_TRANSITION",
        "SHIPPING_FULFILLMENT_UPDATED",
        "COD_COLLECTION_RECORDED",
        "COD_REMITTANCE_RECORDED",
        "INVOICE_REFERENCE_UPDATED",
      ]),
    );

    runtime.assertClean();
    await adminContext.close();
    await custContext.close();
  });

  test("enforces manual bank payment confirmation, duplicate prevention, cancel inventory release, and refund records", async ({
    browser,
  }) => {
    const custContext = await browser.newContext();
    const custPage = await custContext.newPage();
    await authenticateE2eUser(custPage, E2E_ADMIN_CUSTOMER_EMAIL, "Bank E2E Customer");
    const custUserId = await readE2eUserId(E2E_ADMIN_CUSTOMER_EMAIL);
    expect(custUserId).toBeTruthy();

    const bankOrder = await seedSyntheticBankTransferOrderForE2e({
      userId: custUserId!,
      orderNumber: `DLV-E2E-${Date.now().toString().slice(-6)}`,
      customerName: E2E_CUSTOMER.name,
      phone: E2E_CUSTOMER.phone,
      address: E2E_CUSTOMER.address,
      unitPriceVnd: 173_000,
    });
    expect(await readDemoInventory(DEMO_VARIANTS[0].id)).toEqual({
      quantity: 100,
      reservedQuantity: 1,
    });

    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    const runtime = monitorRuntime(adminPage);
    await authenticateE2eUser(adminPage, E2E_ADMIN_OPERATOR_EMAIL, "Bank Admin Operator");
    await setE2eUserRole(E2E_ADMIN_OPERATOR_EMAIL, "admin");

    await adminPage.goto(`/admin/orders/${bankOrder.id}`);
    await expect(adminPage.getByText(bankOrder.orderNumber).first()).toBeVisible();

    // Underpayment rejected (422)
    const mismatchRes = await adminPage.request.post(`/api/admin/orders/${bankOrder.id}`, {
      data: {
        action: "confirm_payment",
        expectedAmountVnd: 173_000,
        actualReceivedVnd: 170_000,
        paymentReference: "E2E-MISMATCH",
      },
    });
    expect(mismatchRes.status()).toBe(422);

    // Exact confirmation succeeds & records formula-escaped paymentReference for CSV
    const confirmRes = await adminPage.request.post(`/api/admin/orders/${bankOrder.id}`, {
      data: {
        action: "confirm_payment",
        expectedAmountVnd: 173_000,
        actualReceivedVnd: 173_000,
        paymentReference: '=HYPERLINK("https://evil.example","EXFIL")',
      },
    });
    expect(confirmRes.status()).toBe(200);

    // Duplicate confirmation rejected (409)
    const dupConfirmRes = await adminPage.request.post(`/api/admin/orders/${bankOrder.id}`, {
      data: {
        action: "confirm_payment",
        expectedAmountVnd: 173_000,
        actualReceivedVnd: 173_000,
        paymentReference: "E2E-DUP-PAY",
      },
    });
    expect(dupConfirmRes.status()).toBe(409);

    const reconCsv = await readCsvResponse(
      await adminPage.request.get("/api/admin/reports/export?type=reconciliation"),
    );
    expect(reconCsv).toContain("\"'=HYPERLINK(\"\"https://evil.example\"\",\"\"EXFIL\"\")\"");

    // Cancel paid order -> releases reserved inventory back to 0 and requires refund
    const cancelRes = await adminPage.request.post(`/api/admin/orders/${bankOrder.id}`, {
      data: { action: "cancel_order", reason: "Customer requested E2E cancellation" },
    });
    expect(cancelRes.status()).toBe(200);
    expect(await readDemoInventory(DEMO_VARIANTS[0].id)).toEqual({
      quantity: 100,
      reservedQuantity: 0,
    });

    // Over-refund rejected (422), exact refund accepted (200), duplicate refund rejected (409)
    const invalidRefundRes = await adminPage.request.post(`/api/admin/orders/${bankOrder.id}`, {
      data: { action: "record_refund", refundAmountVnd: 999_999, refundReference: "REF-TOO-HIGH" },
    });
    expect([400, 422]).toContain(invalidRefundRes.status());

    const validRefundRes = await adminPage.request.post(`/api/admin/orders/${bankOrder.id}`, {
      data: { action: "record_refund", refundAmountVnd: 173_000, refundReference: "REF-E2E-173K" },
    });
    expect(validRefundRes.status()).toBe(200);

    const dupRefundRes = await adminPage.request.post(`/api/admin/orders/${bankOrder.id}`, {
      data: { action: "record_refund", refundAmountVnd: 173_000, refundReference: "REF-E2E-DUP" },
    });
    expect(dupRefundRes.status()).toBe(409);

    const auditActions = await readAdminAuditLogsForOrder(bankOrder.id);
    expect(auditActions).toEqual([
      "MANUAL_PAYMENT_CONFIRMED",
      "ORDER_CANCELLED",
      "REFUND_RECORDED",
    ]);

    runtime.assertClean();
    await adminContext.close();
    await custContext.close();
  });
});

