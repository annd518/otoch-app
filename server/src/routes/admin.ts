import { Router, Request } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "../db/db.config";
import { authenticateToken } from "../middlwares/auth";
import { ApiError, ok, validationError } from "../utils/http";
import { audit } from "../services/audit";
import { ADMIN_ROLES, ADMIN_ROLE_LABELS, allow, can, permissionsOf } from "../services/permissions";
import { adminNurses } from "./adminNurses";
import { adminCancel } from "./adminCancel";
import { adminPayouts } from "./adminPayouts";
import { adminSettings } from "./adminSettings";
import { adminAudit } from "./adminAudit";
import { adminReports } from "./adminReports";
import { adminDisputes } from "./adminDisputes";

interface StaffRequest extends Request {
  user?: { userId: string; role: string; adminRole?: string | null };
}

// Admin web (wclient /dashboard/admin). Any ADMIN account gets in; what it may
// do there depends on its back-office role (services/permissions.ts, spec 109).
export const adminRoutes = Router();
adminRoutes.use(authenticateToken);
// The role and the account state are read from the database, not from the
// token: a changed role or a deactivated account takes effect immediately.
adminRoutes.use(async (req: StaffRequest, _res, next) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: { role: true, adminRole: true, deletedAt: true },
  });
  if (!user || user.deletedAt || user.role !== "ADMIN" || !user.adminRole)
    throw new ApiError(403, "FORBIDDEN", "Админ эрх шаардлагатай");
  req.user!.role = user.role;
  req.user!.adminRole = user.adminRole;
  next();
});

// GET /api/admin/me: the signed-in admin's role and rights (for the menu)
adminRoutes.get("/me", (req: StaffRequest, res) =>
  ok(
    res,
    {
      adminRole: req.user!.adminRole,
      adminRoleLabel: ADMIN_ROLE_LABELS[req.user!.adminRole as keyof typeof ADMIN_ROLE_LABELS],
      permissions: permissionsOf(req.user!.adminRole),
    },
    "Эрх",
  ),
);


adminRoutes.use("/nurses", adminNurses);
adminRoutes.use("/payouts", adminPayouts);
adminRoutes.use(adminCancel);
adminRoutes.use(adminSettings);
adminRoutes.use(adminAudit);
adminRoutes.use(adminReports);
adminRoutes.use(adminDisputes);

const UB_OFFSET_MS = 8 * 3600000;
/** Start of the Ulaanbaatar calendar day / month that contains `now`. */
export function ulaanbaatarDayStart(now: Date): Date {
  const local = new Date(now.getTime() + UB_OFFSET_MS);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) -
      UB_OFFSET_MS,
  );
}
export function ulaanbaatarMonthStart(now: Date): Date {
  const local = new Date(now.getTime() + UB_OFFSET_MS);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - UB_OFFSET_MS,
  );
}

const RECONCILIATION = ["NEEDS_RECONCILIATION", "PAID_AFTER_EXPIRY"];
// A visit the company is still responsible for. INCIDENT stays here until an admin resolves it.
const ACTIVE = [
  "PAID",
  "ASSIGNED",
  "EN_ROUTE",
  "IN_PROGRESS",
  "INCIDENT",
] as const;
// Visits a nurse is committed to (cannot be deactivated or counted free).
const NURSE_BUSY = ["ASSIGNED", "EN_ROUTE", "IN_PROGRESS"] as const;

adminRoutes.get("/summary", allow("reports.view"), async (_req: StaffRequest, res) => {
  const now = new Date();
  const dayStart = ulaanbaatarDayStart(now);
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  const monthStart = ulaanbaatarMonthStart(now);
  const soon = new Date(now.getTime() + 24 * 3600000);

  const [
    byStatus,
    today,
    unassigned,
    reconciliation,
    pendingPayments,
    paidToday,
    paidMonth,
    roles,
    deactivatedStaff,
    patients,
    attentionUnassigned,
    attentionPayments,
    recent,
    pendingNurses,
  ] = await Promise.all([
    prisma.order.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.order.count({
      where: {
        scheduledFor: { gte: dayStart, lt: dayEnd },
        status: { in: [...ACTIVE, "COMPLETED"] },
      },
    }),
    prisma.order.count({ where: { status: "PAID", assignedNurseId: null } }),
    prisma.payment.count({ where: { failureCode: { in: RECONCILIATION } } }),
    prisma.payment.count({
      where: { status: "PENDING", expiresAt: { gt: now } },
    }),
    prisma.payment.groupBy({
      by: ["mode"],
      where: { status: "PAID", paidAt: { gte: dayStart, lt: dayEnd } },
      _sum: { amountMnt: true },
      _count: { _all: true },
    }),
    prisma.payment.groupBy({
      by: ["mode"],
      where: { status: "PAID", paidAt: { gte: monthStart } },
      _sum: { amountMnt: true },
      _count: { _all: true },
    }),
    prisma.user.groupBy({
      by: ["role"],
      where: { deletedAt: null },
      _count: { _all: true },
    }),
    prisma.user.count({
      where: { deletedAt: { not: null }, role: { not: "CHILD" } },
    }),
    prisma.parent.count(),
    // paid but no nurse yet, earliest visit first
    prisma.order.findMany({
      where: { status: "PAID", assignedNurseId: null },
      orderBy: { scheduledFor: "asc" },
      take: 10,
      select: {
        id: true,
        scheduledFor: true,
        parent: { select: { name: true } },
        items: { select: { service: { select: { name: true } } }, take: 1 },
      },
    }),
    prisma.payment.findMany({
      where: { failureCode: { in: RECONCILIATION } },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: {
        orderId: true,
        failureCode: true,
        amountMnt: true,
        mode: true,
        updatedAt: true,
      },
    }),
    prisma.order.findMany({
      where: { status: { not: "DRAFT" } },
      orderBy: { updatedAt: "desc" },
      take: 8,
      select: {
        id: true,
        status: true,
        scheduledFor: true,
        updatedAt: true,
        parent: { select: { name: true } },
        assignedNurse: { select: { name: true } },
        items: { select: { service: { select: { name: true } } }, take: 1 },
      },
    }),
    // nurse applications waiting for a decision (admin web: Баталгаажуулалт)
    prisma.nurseProfile.count({
      where: { status: "PENDING", submittedAt: { not: null }, user: { role: "NURSE" } },
    }),
  ]);

  // Mock payments are development money: never mixed into revenue
  const money = (rows: typeof paidToday) => {
    const real = rows.filter((r) => r.mode !== "mock");
    const mock = rows.filter((r) => r.mode === "mock");
    const sum = (list: typeof rows) =>
      list.reduce((s, r) => s + (r._sum.amountMnt ?? 0), 0);
    const count = (list: typeof rows) =>
      list.reduce((s, r) => s + r._count._all, 0);
    return {
      amountMnt: sum(real),
      count: count(real),
      mockAmountMnt: sum(mock),
      mockCount: count(mock),
    };
  };
  const role = (name: string) =>
    roles.find((r) => r.role === name)?._count._all ?? 0;

  return ok(
    res,
    {
      generatedAt: now.toISOString(),
      orders: {
        byStatus: Object.fromEntries(
          byStatus.map((r) => [r.status, r._count._all]),
        ),
        today,
        unassignedPaid: unassigned,
      },
      nurseApplications: pendingNurses,
      payments: {
        today: money(paidToday),
        month: money(paidMonth),
        pending: pendingPayments,
        needsReconciliation: reconciliation,
      },
      users: {
        customers: role("CHILD"),
        nurses: role("NURSE"),
        admins: role("ADMIN"),
        deactivatedStaff,
        patients,
      },
      attention: [
        ...attentionUnassigned.map((o) => ({
          kind: "UNASSIGNED" as const,
          orderId: o.id,
          patientName: o.parent.name,
          service: o.items[0]?.service.name ?? null,
          at: o.scheduledFor?.toISOString() ?? null,
          urgent: !!o.scheduledFor && o.scheduledFor <= soon,
        })),
        ...attentionPayments.map((p) => ({
          kind: "RECONCILIATION" as const,
          orderId: p.orderId,
          code: p.failureCode,
          amountMnt: p.amountMnt,
          isMock: p.mode === "mock",
          at: p.updatedAt.toISOString(),
          urgent: true,
        })),
      ],
      recentOrders: recent.map((o) => ({
        id: o.id,
        status: o.status,
        patientName: o.parent.name,
        service: o.items[0]?.service.name ?? null,
        nurse: o.assignedNurse?.name ?? null,
        scheduledFor: o.scheduledFor?.toISOString() ?? null,
        updatedAt: o.updatedAt.toISOString(),
      })),
    },
    "Админ самбар",
  );
});

// ---------------------------------------------------------------------------
// Live order board (admin web home, spec slide 84 wireframe A-04).

/** A paid order nobody took for this long is shown in red. */
export const UNASSIGNED_ALERT_MS = 5 * 60000;
const BOARD_STATUSES = ["PAID", "ASSIGNED", "EN_ROUTE", "IN_PROGRESS", "INCIDENT"] as const;

adminRoutes.get("/board", allow("orders.view"), async (_req: StaffRequest, res) => {
  const now = new Date();
  const dayStart = ulaanbaatarDayStart(now);

  const [rows, completedToday, assignedToday, nursesOnline] = await Promise.all([
    prisma.order.findMany({
      where: { status: { in: [...BOARD_STATUSES] } },
      orderBy: [{ scheduledFor: "asc" }, { createdAt: "asc" }],
      take: 200,
      select: {
        id: true,
        status: true,
        scheduledFor: true,
        timeSlot: true,
        lat: true,
        lng: true,
        parent: { select: { name: true } },
        assignedNurse: { select: { name: true } },
        items: { select: { service: { select: { name: true } } } },
        payments: {
          where: { status: "PAID" },
          select: { paidAt: true, createdAt: true, mode: true },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    }),
    prisma.orderEvent.findMany({
      where: { toStatus: "COMPLETED", createdAt: { gte: dayStart } },
      distinct: ["orderId"],
      select: { orderId: true },
    }),
    prisma.orderEvent.findMany({
      where: { toStatus: "ASSIGNED", createdAt: { gte: dayStart } },
      select: {
        orderId: true,
        createdAt: true,
        order: {
          select: {
            payments: {
              where: { status: "PAID" },
              select: { paidAt: true },
              orderBy: { createdAt: "desc" },
              take: 1,
            },
          },
        },
      },
    }),
    prisma.nurseProfile.count({
      where: {
        status: "VERIFIED",
        isActive: true,
        licenseExpiresAt: { gt: now },
        user: { deletedAt: null, role: "NURSE" },
      },
    }),
  ]);

  const paidAt = (r: (typeof rows)[number]) => {
    const p = r.payments[0];
    return p ? (p.paidAt ?? p.createdAt) : null;
  };
  const orders = rows.map((r) => {
    const paid = paidAt(r);
    const unassigned = r.status === "PAID";
    const waitingMs = unassigned && paid ? Math.max(0, now.getTime() - paid.getTime()) : null;
    return {
      id: r.id,
      // PAID and nobody assigned yet = dispatch is looking for a nurse
      stage: unassigned ? "DISPATCHING" : r.status,
      status: r.status,
      scheduledFor: r.scheduledFor?.toISOString() ?? null,
      timeSlot: r.timeSlot,
      service: r.items.map((i) => i.service.name).join(", ") || null,
      patientName: r.parent.name,
      nurse: r.assignedNurse?.name ?? null,
      waitingMinutes: waitingMs === null ? null : Math.floor(waitingMs / 60000),
      overdue: waitingMs !== null && waitingMs >= UNASSIGNED_ALERT_MS,
      isMock: r.payments[0]?.mode === "mock",
      location: r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null,
    };
  });

  // Time from payment to a nurse taking it, for orders assigned today
  const waits = assignedToday.flatMap((e) => {
    const p = e.order.payments[0]?.paidAt;
    return p && e.createdAt >= p ? [e.createdAt.getTime() - p.getTime()] : [];
  });
  const avgAssignMinutes =
    waits.length > 0
      ? Math.round((waits.reduce((s, w) => s + w, 0) / waits.length / 60000) * 10) / 10
      : null;

  return ok(
    res,
    {
      generatedAt: now.toISOString(),
      kpis: {
        active: rows.length,
        unassignedOverdue: orders.filter((o) => o.overdue).length,
        completedToday: completedToday.length,
        avgAssignMinutes,
        assignedToday: waits.length,
        nursesOnline,
      },
      orders,
    },
    "Захиалгын самбар",
  );
});

// ---------------------------------------------------------------------------
// Users and staff. Customers (CHILD) are listed read-only: their accounts are
// closed through the account deletion flow, not here.

// Roles that can be given: a nurse (OTOCH Nurse app) or a back-office admin
// (with an adminRole).
const STAFF_ROLES = ["NURSE", "ADMIN"] as const;
// Listed as staff too, so leftover MEDICAL_ADMIN accounts (no rights any
// more) can be changed or deactivated.
const LISTED_STAFF = ["NURSE", "MEDICAL_ADMIN", "ADMIN"] as const;
const passwordSchema = z
  .string()
  .min(10, "Нууц үг хамгийн багадаа 10 тэмдэгт")
  .max(128, "Нууц үг хэт урт");
const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+976\d{8}$/, "Утас +976XXXXXXXX хэлбэртэй байна");

const listQuery = z.object({
  group: z.enum(["staff", "customers", "inactive"]).default("staff"),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(100).optional(),
});
const userSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  adminRole: true,
  createdAt: true,
  deletedAt: true,
  _count: { select: { orders: true } },
} as const;

adminRoutes.get("/users", async (req: StaffRequest, res) => {
  const p = listQuery.safeParse(req.query);
  if (!p.success) throw validationError(p.error);
  const { group, q, cursor } = p.data;
  // customers: support and ops look people up; staff accounts: super-admin only
  if (!can(req.user!.adminRole, group === "customers" ? "customers.view" : "staff.manage"))
    throw new ApiError(403, "FORBIDDEN", "Танд энэ үйлдлийн эрх байхгүй");
  const rows = await prisma.user.findMany({
    where: {
      ...(group === "staff" && {
        role: { in: [...LISTED_STAFF] },
        deletedAt: null,
      }),
      ...(group === "customers" && { role: "CHILD" as const, deletedAt: null }),
      ...(group === "inactive" && { deletedAt: { not: null } }),
      ...(q && {
        OR: [
          { name: { contains: q, mode: "insensitive" as const } },
          { email: { contains: q, mode: "insensitive" as const } },
          { phone: { contains: q } },
        ],
      }),
    },
    select: userSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 51,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, 50);
  // nurses: how many visits they currently carry
  const nurseIds = page.filter((u) => u.role === "NURSE").map((u) => u.id);
  const busy = nurseIds.length
    ? await prisma.order.groupBy({
        by: ["assignedNurseId"],
        where: {
          assignedNurseId: { in: nurseIds },
          status: { in: [...NURSE_BUSY] },
        },
        _count: { _all: true },
      })
    : [];
  return ok(
    res,
    {
      users: page.map(({ _count, deletedAt, createdAt, ...u }) => ({
        ...u,
        createdAt: createdAt.toISOString(),
        active: deletedAt === null,
        deactivatedAt: deletedAt?.toISOString() ?? null,
        orders: u.role === "CHILD" ? _count.orders : null,
        activeVisits:
          u.role === "NURSE"
            ? (busy.find((b) => b.assignedNurseId === u.id)?._count._all ?? 0)
            : null,
      })),
      nextCursor: rows.length > 50 ? page[49].id : null,
    },
    "Хэрэглэгчид",
  );
});

const createStaff = z.object({
  name: z.string().trim().min(2, "Нэр хамгийн багадаа 2 тэмдэгт").max(100),
  email: z.string().trim().email("Имэйл хаяг буруу байна").max(200),
  phone: phoneSchema.optional(),
  role: z.enum(STAFF_ROLES),
  // required for role ADMIN, refused otherwise
  adminRole: z.enum(ADMIN_ROLES).optional(),
  password: passwordSchema,
}).refine((v) => (v.role === "ADMIN") === (v.adminRole !== undefined), {
  message: "Админы эрхийн түвшинг сонгоно уу",
  path: ["adminRole"],
});

// POST /api/admin/staff: the only way to create a nurse / admin account
// (public signup creates customers only). The password is never returned.
adminRoutes.post("/staff", allow("staff.manage"), async (req: StaffRequest, res) => {
  const p = createStaff.safeParse(req.body ?? {});
  if (!p.success) throw validationError(p.error);
  const { name, email, phone, role, adminRole, password } = p.data;
  if (
    await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
    })
  )
    throw new ApiError(409, "EMAIL_TAKEN", "Энэ имэйлээр бүртгэл байна", {
      email: "Бүртгэлтэй имэйл",
    });
  if (phone && (await prisma.user.findUnique({ where: { phone } })))
    throw new ApiError(409, "PHONE_TAKEN", "Энэ утсаар бүртгэл байна", {
      phone: "Бүртгэлтэй утас",
    });
  const user = await prisma.user.create({
    data: {
      name,
      email: email.toLowerCase(),
      phone: phone ?? null,
      role,
      adminRole: role === "ADMIN" ? adminRole! : null,
      password: await bcrypt.hash(password, 10),
      // a nurse starts with an unsent application; they fill it in the nurse app
      ...(role === "NURSE" && { nurseProfile: { create: { skillTags: [], zoneIds: [] } } }),
    },
    select: { id: true, name: true, email: true, phone: true, role: true, adminRole: true },
  });
  await audit(prisma, {
    actorId: req.user!.userId,
    action: "STAFF_CREATED",
    entity: "user",
    entityId: user.id,
    after: { name: user.name, email: user.email, role: user.role, adminRole: user.adminRole },
  });
  return ok(res, { user }, "Ажилтан нэмэгдлээ", 201);
});

const updateUser = z
  .object({
    role: z.enum(STAFF_ROLES).optional(),
    adminRole: z.enum(ADMIN_ROLES).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.role !== undefined || v.adminRole !== undefined || v.active !== undefined, {
    message: "Өөрчлөх зүйл алга",
  });

// PATCH /api/admin/users/:id: change a staff role, deactivate / reactivate.
adminRoutes.patch("/users/:id", allow("staff.manage"), async (req: StaffRequest, res) => {
  const p = updateUser.safeParse(req.body ?? {});
  if (!p.success) throw validationError(p.error);
  const id = String(req.params.id);
  if (id === req.user!.userId)
    throw new ApiError(
      409,
      "SELF_CHANGE",
      "Өөрийн эрх, төлөвийг өөрчлөх боломжгүй",
    );
  const target = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, adminRole: true, deletedAt: true },
  });
  if (!target) throw new ApiError(404, "USER_NOT_FOUND", "Хэрэглэгч олдсонгүй");
  if (target.role === "CHILD")
    throw new ApiError(
      409,
      "CUSTOMER_NOT_MANAGED",
      "Захиалагчийн бүртгэлийг энд өөрчлөхгүй",
    );
  const { role, active } = p.data;
  const finalRole = role ?? target.role;
  // an admin always has a back-office role; anyone else has none
  const finalAdminRole = finalRole === "ADMIN" ? (p.data.adminRole ?? target.adminRole) : null;
  if (finalRole === "ADMIN" && !finalAdminRole)
    throw new ApiError(400, "VALIDATION_ERROR", "Админы эрхийн түвшинг сонгоно уу", {
      adminRole: "Сонгоно уу",
    });
  if (finalRole !== "ADMIN" && p.data.adminRole !== undefined)
    throw new ApiError(400, "VALIDATION_ERROR", "Эрхийн түвшин зөвхөн админд хамаарна", {
      adminRole: "Зөвхөн админд",
    });
  // a leftover MEDICAL_ADMIN can be changed or deactivated, never reactivated as such
  if (active === true && target.role === "MEDICAL_ADMIN" && role === undefined)
    throw new ApiError(
      409,
      "CONFLICT",
      "Эмнэлгийн админ эрх хэрэглэгдэхээ больсон. Сувилагч эсвэл супер админ эрх сонгоно уу",
    );
  // the last active super-admin cannot lose that role (nobody could manage staff)
  const losesAdmin =
    target.adminRole === "SUPER_ADMIN" &&
    target.deletedAt === null &&
    (finalAdminRole !== "SUPER_ADMIN" || active === false);
  const deactivating = active === false && target.deletedAt === null;
  const leavesNursing =
    target.role === "NURSE" &&
    (deactivating || (role !== undefined && role !== "NURSE"));

  await prisma.$transaction(async (tx) => {
    if (losesAdmin) {
      const admins = await tx.user.count({
        where: { role: "ADMIN", adminRole: "SUPER_ADMIN", deletedAt: null },
      });
      if (admins <= 1)
        throw new ApiError(
          409,
          "LAST_ADMIN",
          "Сүүлийн идэвхтэй супер админыг өөрчлөх боломжгүй",
        );
    }
    if (leavesNursing) {
      const visits = await tx.order.count({
        where: {
          assignedNurseId: id,
          status: { in: [...NURSE_BUSY] },
        },
      });
      if (visits > 0)
        throw new ApiError(
          409,
          "NURSE_HAS_ACTIVE_ORDERS",
          `Сувилагчид ${visits} идэвхтэй үзлэг байна. Эхлээд өөр сувилагч томилно уу`,
          { activeVisits: String(visits) },
        );
    }
    await tx.user.update({
      where: { id },
      data: {
        ...(role !== undefined && { role }),
        adminRole: finalAdminRole,
        ...(active !== undefined && {
          deletedAt: active ? null : (target.deletedAt ?? new Date()),
        }),
      },
    });
    if (role === "NURSE")
      await tx.nurseProfile.upsert({
        where: { userId: id },
        create: { userId: id, skillTags: [], zoneIds: [] },
        update: {},
      });
    // a deactivated account loses its sessions at once
    if (deactivating)
      await tx.refreshSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    await audit(tx, {
      actorId: req.user!.userId,
      action: "STAFF_UPDATED",
      entity: "user",
      entityId: id,
      before: { role: target.role, adminRole: target.adminRole, active: target.deletedAt === null },
      after: {
        role: finalRole,
        adminRole: finalAdminRole,
        active: active ?? target.deletedAt === null,
      },
    });
  });
  const user = await prisma.user.findUniqueOrThrow({
    where: { id },
    select: { id: true, name: true, role: true, deletedAt: true },
  });
  return ok(
    res,
    {
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        active: user.deletedAt === null,
      },
    },
    "Хадгалагдлаа",
  );
});

// POST /api/admin/users/:id/password: set a new password for a staff member
adminRoutes.post("/users/:id/password", allow("staff.manage"), async (req: StaffRequest, res) => {
  const p = z
    .object({ password: passwordSchema })
    .strict()
    .safeParse(req.body ?? {});
  if (!p.success) throw validationError(p.error);
  const id = String(req.params.id);
  const target = await prisma.user.findUnique({
    where: { id },
    select: { role: true },
  });
  if (!target) throw new ApiError(404, "USER_NOT_FOUND", "Хэрэглэгч олдсонгүй");
  if (target.role === "CHILD")
    throw new ApiError(
      409,
      "CUSTOMER_NOT_MANAGED",
      "Захиалагчийн нууц үгийг энд өөрчлөхгүй",
    );
  await prisma.$transaction([
    prisma.user.update({
      where: { id },
      data: { password: await bcrypt.hash(p.data.password, 10) },
    }),
    // the password itself is never logged
    audit(prisma, { actorId: req.user!.userId, action: "STAFF_PASSWORD_SET", entity: "user", entityId: id }),
  ]);
  return ok(res, { updated: true }, "Нууц үг шинэчлэгдлээ");
});
