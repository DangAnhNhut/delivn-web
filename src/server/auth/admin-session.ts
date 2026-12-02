import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";

import { sanitizeReturnTo } from "@/lib/auth/return-to";
import { getDb } from "@/server/db";
import { user } from "@/server/db/schema";
import { CommerceError } from "@/server/errors/commerce-error";
import { getCurrentSession, getSessionFromHeaders } from "./session";

export class UnauthorizedAdminError extends CommerceError {
  constructor() {
    super("FORBIDDEN", "Bạn không có quyền truy cập khu vực quản trị.", 403);
  }
}

export type AdminActor = {
  userId: string;
  email: string;
  name: string;
  role: "admin";
};

async function resolveAdminActor(userId: string): Promise<AdminActor | null> {
  const rows = await getDb()
    .select({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row || row.role !== "admin") {
    return null;
  }

  return {
    userId: row.id,
    email: row.email,
    name: row.name,
    role: "admin",
  };
}

export async function requireAdminSessionFromHeaders(
  requestHeaders: Headers,
): Promise<AdminActor> {
  const session = await getSessionFromHeaders(requestHeaders);
  if (!session) {
    throw new CommerceError("AUTHENTICATION_REQUIRED", "Vui lòng đăng nhập.", 401);
  }

  const actor = await resolveAdminActor(session.user.id);
  if (!actor) {
    throw new UnauthorizedAdminError();
  }
  return actor;
}

export async function requireAdminPageSession(returnTo: string): Promise<AdminActor> {
  const session = await getCurrentSession();
  if (!session) {
    const destination = sanitizeReturnTo(returnTo, "/admin");
    redirect(`/tai-khoan/dang-nhap?returnTo=${encodeURIComponent(destination)}`);
  }

  const actor = await resolveAdminActor(session.user.id);
  if (!actor) {
    redirect("/tai-khoan");
  }
  return actor;
}

