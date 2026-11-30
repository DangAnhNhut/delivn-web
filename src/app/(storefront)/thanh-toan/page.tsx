import { CheckoutClient } from "@/components/checkout/CheckoutClient";
import { requirePageSession } from "@/server/auth/session";
import { isOrderSubmissionEnabled } from "@/server/config/order-submission-gate";

export default async function ThanhToanPage() {
  await requirePageSession("/thanh-toan");
  return <CheckoutClient orderSubmissionEnabled={isOrderSubmissionEnabled()} />;
}
