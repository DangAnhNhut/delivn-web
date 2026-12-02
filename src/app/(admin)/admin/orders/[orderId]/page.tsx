import { notFound } from "next/navigation";

import { AdminOrderDetailClient } from "@/components/admin/AdminOrderDetailClient";
import { requireAdminPageSession } from "@/server/auth/admin-session";
import { createAdminOrderService } from "@/server/services/admin-order.service";

export const dynamic = "force-dynamic";

export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  await requireAdminPageSession(`/admin/orders/${encodeURIComponent(orderId)}`);
  const order = await createAdminOrderService().getOrderDetail(orderId);
  if (!order) notFound();

  return (
    <main className="bg-background py-12 sm:py-16">
      <div className="site-shell">
        <AdminOrderDetailClient initialOrder={order} />
      </div>
    </main>
  );
}

