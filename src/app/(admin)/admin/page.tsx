import { AdminDashboardClient } from "@/components/admin/AdminDashboardClient";
import { requireAdminPageSession } from "@/server/auth/admin-session";
import { createAdminOrderService } from "@/server/services/admin-order.service";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const actor = await requireAdminPageSession("/admin");
  const service = createAdminOrderService();
  const [summary, orders] = await Promise.all([
    service.getDashboardSummary(),
    service.listOrders({ page: 1, pageSize: 20 }),
  ]);

  return (
    <main className="bg-background py-12 sm:py-16">
      <div className="site-shell">
        <AdminDashboardClient
          initialSummary={summary}
          initialOrders={orders}
          adminEmail={actor.email}
        />
      </div>
    </main>
  );
}

