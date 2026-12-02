import { expect, type Page } from "@playwright/test";

import { COFFEE_LINE_DETAILS } from "../../src/data/content/products";
import { DEMO_PRODUCTS, DEMO_VARIANTS } from "../../src/server/demo/demo-data";
import { readOrderByNumber } from "./demo-db";

export const E2E_ESPRESSO_NAME = COFFEE_LINE_DETAILS.espresso.officialName;
export const E2E_RANG_XAY_NAME = COFFEE_LINE_DETAILS.rang_xay.officialName;
export const E2E_ESPRESSO_250_ALT = `${E2E_ESPRESSO_NAME} — 250g`;
export const E2E_ESPRESSO_500_ALT = `${E2E_ESPRESSO_NAME} — 500g`;

export const E2E_CUSTOMER = {
  name: "E2E Customer",
  phone: "0900000000",
  email: "e2e.customer@example.com",
  provinceCode: "01",
  provinceName: "Thành phố Hà Nội",
  communeCode: "00004",
  communeName: "Phường Ba Đình",
  addressDetail: "123 Đường Kiểm Thử",
  address: "123 Đường Kiểm Thử, Phường Ba Đình, Thành phố Hà Nội, Việt Nam",
  note: "DEV-DEMO E2E CHECKOUT",
} as const;

export async function addEspresso250ToCart(page: Page): Promise<void> {
  await page.goto("/san-pham");
  const product = page.getByRole("article").filter({ hasText: E2E_ESPRESSO_NAME });
  await expect(product).toBeVisible();

  await product.getByRole("radio", { name: /250g/i }).click();
  await product.getByRole("button", { name: "THÊM VÀO GIỎ" }).click();
  await expect(product.getByText("ĐÃ THÊM VÀO GIỎ", { exact: true })).toBeVisible();

  let cartLink = page.getByRole("link", { name: "GIỎ HÀNG (1)" });
  let openedMobileMenu = false;
  if ((await cartLink.count()) === 0) {
    await page.getByRole("button", { name: "Mở menu" }).click();
    openedMobileMenu = true;
    cartLink = page.getByRole("link", { name: "GIỎ HÀNG (1)" });
  }
  await expect(cartLink.first()).toBeVisible();
  if (openedMobileMenu) await page.getByRole("button", { name: "Đóng menu" }).click();
}

export async function continueToCheckout(page: Page): Promise<void> {
  await page.goto("/gio-hang");
  await expect(page.getByRole("link", { name: E2E_ESPRESSO_NAME })).toBeVisible();
  await expect(page.getByLabel(new RegExp(`Số lượng ${E2E_ESPRESSO_NAME}`))).toHaveText("1");
  await page.getByRole("link", { name: /TIẾP TỤC THANH TOÁN/i }).click();
  await expect(page).toHaveURL(/\/thanh-toan$/);
}

export async function fillCheckoutDetails(
  page: Page,
  note: string = E2E_CUSTOMER.note,
): Promise<void> {
  await page.getByLabel(/Họ và tên/).fill(E2E_CUSTOMER.name);
  await page.getByLabel(/Số điện thoại/).fill(E2E_CUSTOMER.phone);
  await page.getByLabel(/^Email/).fill(E2E_CUSTOMER.email);
  const province = page.getByRole("combobox", { name: /Tỉnh \/ thành phố/i });
  await province.fill("ha noi");
  await province.press("ArrowDown");
  await province.press("Enter");
  await expect(province).toHaveValue(E2E_CUSTOMER.provinceName);

  const commune = page.getByRole("combobox", { name: /Phường \/ xã \/ đặc khu/i });
  await expect(commune).toBeEnabled();
  await commune.fill("ba dinh");
  await commune.press("ArrowDown");
  await commune.press("Enter");
  await expect(commune).toHaveValue(E2E_CUSTOMER.communeName);

  await page.getByLabel(/Địa chỉ chi tiết/).fill(E2E_CUSTOMER.addressDetail);
  await page.getByLabel(/^Ghi chú/).fill(note);
  await page.getByRole("radio", { name: /THANH TOÁN KHI NHẬN HÀNG/i }).check();
}

export async function acceptCheckoutTerms(page: Page): Promise<void> {
  await page.getByRole("checkbox", { name: /Tôi đã đọc và đồng ý/i }).check();
}

export async function fillCheckout(
  page: Page,
  note: string = E2E_CUSTOMER.note,
): Promise<void> {
  await fillCheckoutDetails(page, note);
  await acceptCheckoutTerms(page);
}

export async function expectPersistedEspresso250Order(
  orderNumber: string,
  shippingFeeVnd = 30_000,
): Promise<void> {
  const persisted = await readOrderByNumber(orderNumber);
  expect(persisted).not.toBeNull();
  expect(persisted?.order).toMatchObject({
    customerName: E2E_CUSTOMER.name,
    phone: E2E_CUSTOMER.phone,
    email: E2E_CUSTOMER.email,
    address: E2E_CUSTOMER.address,
    note: E2E_CUSTOMER.note,
    totalVnd: 173_000 + shippingFeeVnd,
    paymentMethod: "cod",
    paymentStatus: "unpaid",
    orderStatus: "pending",
  });
  expect(persisted?.items).toEqual([
    {
      variantId: DEMO_VARIANTS[0].id,
      productName: DEMO_PRODUCTS[0].name,
      variantName: "250g",
      sku: "DEV-DEMO-ESPRESSO-250",
      unitPriceVnd: 173_000,
      quantity: 1,
      lineTotalVnd: 173_000,
    },
  ]);
  expect(persisted?.inventory).toEqual({ quantity: 100, reservedQuantity: 1 });
  expect(persisted?.history).toEqual([{ fromStatus: null, toStatus: "pending" }]);
}
