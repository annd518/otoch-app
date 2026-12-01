// Disputes page of the admin web ("Маргаан"). Mounted under /api/admin, behind
// the admin guard. Staff open a dispute on one order (from a customer's call, an
// incident, a no-show or a low rating), keep notes while looking into it, and
// close it with a written decision. Money goes back only through the order's
// cancellation and refund (POST /api/admin/orders/:id/cancel, orders.manage);
// this page links there, it never moves money itself.
import { Router, Request } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import prisma from "../db/db.config";
import { ApiError, ok, validationError } from "../utils/http";
import { audit } from "../services/audit";
import { allow } from "../services/permissions";

interface StaffRequest extends Request {
  user?: { userId: string; role: string; adminRole?: string | null };
}

export const adminDisputes = Router();

export const DISPUTE_KINDS = {
  NO_SHOW: "Ирээгүй / байгаагүй",
  QUALITY: "Үйлчилгээний чанар",
  NURSE_CONDUCT: "Сувилагчийн харилцаа, ёс зүй",
  PAYMENT: "Төлбөр, буцаалт",
  INCIDENT: "Осол, зөрчил",
  OTHER: "Бусад",
} as const;
export const DISPUTE_PARTIES = {
  CLIENT: "Үйлчлүүлэгч",
  NURSE: "Сувилагч",
  STAFF: "Ажилтан",
} as const;
export const DISPUTE_STATUSES = {
  OPEN: "Нээлттэй",
  RESOLVED: "Шийдвэрлэсэн",
  REJECTED: "Үндэслэлгүй",
} as const;
type Kind = keyof typeof DISPUTE_KINDS;
type Status = keyof typeof DISPUTE_STATUSES;
const keys = <T extends string>(o: Record<T, string>) => Object.keys(o) as [T, ...T[]];

/** How far back the "to look at" list goes for no-shows and low ratings. */
export const CANDIDATE_DAYS = 30;
const PAGE = 50;

const orderSummary = {
  id: true,
  status: true,
  scheduledFor: true,
  parent: { select: { name: true } },
  child: { select: { name: true, phone: true } },
  assignedNurse: { select: { id: true, name: true } },
  items: { select: { service: { select: { name: true } } } },
} satisfies Prisma.OrderSelect;
type OrderSummary = Prisma.OrderGetPayload<{ select: typeof orderSummary }>;

const viewOrder = (o: OrderSummary) => ({
  id: o.id,
  status: o.status,
  scheduledFor: o.scheduledFor?.toISOString() ?? null,
  patientName: o.parent.name,
  customerName: o.child.name,
  customerPhone: o.child.phone,
  nurse: o.assignedNurse ? { id: o.assignedNurse.id, name: o.assignedNurse.name } : null,
  services: o.items.map((i) => i.service.name),
});

/** Names of staff accounts, for "who opened / decided / wrote". */
async function names(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((v): v is string => !!v))];
  if (unique.length === 0) return new Map<string, string>();
  const rows = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

const notFound = () => new ApiError(404, "DISPUTE_NOT_FOUND", "Маргаан олдсонгүй");
const alreadyOpen = () =>
  new ApiError(409, "DISPUTE_ALREADY_OPEN", "Энэ захиалга дээр нээлттэй маргаан байна");
const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

// GET /api/admin/disputes/counts: open disputes and orders to look at (menu badge)
adminDisputes.get("/disputes/counts", allow("disputes.view"), async (_req, res) => {
  const [open, candidates] = await Promise.all([
    prisma.dispute.count({ where: { status: "OPEN" } }),
    candidateOrders().then((rows) => rows.length),
  ]);
  return ok(res, { open, candidates }, "Маргааны тоо");
});

const listQuery = z.object({
  status: z.enum([...keys(DISPUTE_STATUSES), "ALL"]).default("OPEN"),
  kind: z.enum(keys(DISPUTE_KINDS)).optional(),
  // order № (its last characters) or the full order id
  orderId: z.string().trim().min(3).max(100).optional(),
  cursor: z.string().max(100).optional(),
});

// GET /api/admin/disputes?status=OPEN|RESOLVED|REJECTED|ALL&kind=&orderId=&cursor=
adminDisputes.get("/disputes", allow("disputes.view"), async (req, res) => {
  const q = listQuery.safeParse(req.query);
  if (!q.success) throw validationError(q.error);
  const { status, kind, orderId, cursor } = q.data;
  const rows = await prisma.dispute.findMany({
    where: {
      ...(status !== "ALL" && { status }),
      ...(kind && { kind }),
      ...(orderId && { orderId: { endsWith: orderId.toLowerCase() } }),
    },
    // open ones oldest first (longest waiting on top), closed ones newest first
    orderBy: status === "OPEN" ? [{ createdAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { order: { select: orderSummary }, _count: { select: { notes: true } } },
  });
  const page = rows.slice(0, PAGE);
  const [who, byStatus] = await Promise.all([
    names(page.flatMap((d) => [d.openedById, d.resolvedById])),
    prisma.dispute.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  return ok(
    res,
    {
      disputes: page.map((d) => ({
        id: d.id,
        kind: d.kind,
        raisedBy: d.raisedBy,
        status: d.status,
        description: d.description,
        resolution: d.resolution,
        openedBy: who.get(d.openedById) ?? null,
        resolvedBy: d.resolvedById ? (who.get(d.resolvedById) ?? null) : null,
        createdAt: d.createdAt.toISOString(),
        resolvedAt: d.resolvedAt?.toISOString() ?? null,
        notes: d._count.notes,
        order: viewOrder(d.order),
      })),
      nextCursor: rows.length > PAGE ? page[PAGE - 1].id : null,
      counts: Object.fromEntries(keys(DISPUTE_STATUSES).map((s) => [s, byStatus.find((r) => r.status === s)?._count._all ?? 0])),
      labels: { kinds: DISPUTE_KINDS, parties: DISPUTE_PARTIES, statuses: DISPUTE_STATUSES },
    },
    "Маргаан",
  );
});

/**
 * Orders that may need a dispute and have never had one: an incident still
 * open, and recent no-shows and ratings of 1-2 stars.
 */
async function candidateOrders() {
  const since = new Date(Date.now() - CANDIDATE_DAYS * 86400000);
  return prisma.order.findMany({
    where: {
      disputes: { none: {} },
      OR: [
        { status: "INCIDENT" },
        { status: "NO_SHOW", updatedAt: { gte: since } },
        { rating: { stars: { lte: 2 }, createdAt: { gte: since } } },
      ],
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
    select: {
      ...orderSummary,
      updatedAt: true,
      rating: { select: { stars: true, comment: true } },
      events: {
        where: { type: { in: ["INCIDENT", "NO_SHOW"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { type: true, metadata: true, createdAt: true },
      },
    },
  });
}

// GET /api/admin/disputes/candidates: orders to look at
adminDisputes.get("/disputes/candidates", allow("disputes.view"), async (_req, res) => {
  const rows = await candidateOrders();
  return ok(
    res,
    {
      days: CANDIDATE_DAYS,
      orders: rows.map((o) => {
        const ev = o.events[0];
        const meta = (ev?.metadata ?? {}) as { description?: unknown };
        const reason: Kind =
          o.status === "INCIDENT" ? "INCIDENT" : o.status === "NO_SHOW" ? "NO_SHOW" : "QUALITY";
        return {
          ...viewOrder(o),
          reason,
          at: (ev?.createdAt ?? o.updatedAt).toISOString(),
          incident: typeof meta.description === "string" ? meta.description : null,
          rating: o.rating ? { stars: o.rating.stars, comment: o.rating.comment } : null,
        };
      }),
    },
    "Шалгах захиалга",
  );
});

// GET /api/admin/disputes/:id: the dispute, its notes and the order's money
adminDisputes.get("/disputes/:id", allow("disputes.view"), async (req, res) => {
  const d = await prisma.dispute.findUnique({
    where: { id: String(req.params.id) },
    include: {
      notes: { orderBy: { createdAt: "asc" } },
      order: {
        select: {
          ...orderSummary,
          cancelledAt: true,
          cancelReason: true,
          rating: { select: { stars: true, tags: true, comment: true } },
          payments: {
            where: { status: "PAID" },
            select: { amountMnt: true, mode: true, paidAt: true },
          },
          refunds: {
            orderBy: { createdAt: "asc" },
            select: { id: true, amountMnt: true, percent: true, status: true, createdAt: true },
          },
          events: {
            where: { type: { in: ["INCIDENT", "NO_SHOW", "REJECT", "NURSE_RELEASE"] } },
            orderBy: { createdAt: "asc" },
            select: { type: true, metadata: true, createdAt: true },
          },
          disputes: {
            select: { id: true, status: true, kind: true, createdAt: true },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });
  if (!d) throw notFound();
  const who = await names([d.openedById, d.resolvedById, ...d.notes.map((n) => n.authorId)]);
  const o = d.order;
  return ok(
    res,
    {
      dispute: {
        id: d.id,
        kind: d.kind,
        raisedBy: d.raisedBy,
        status: d.status,
        description: d.description,
        resolution: d.resolution,
        openedBy: who.get(d.openedById) ?? null,
        resolvedBy: d.resolvedById ? (who.get(d.resolvedById) ?? null) : null,
        createdAt: d.createdAt.toISOString(),
        resolvedAt: d.resolvedAt?.toISOString() ?? null,
        notes: d.notes.map((n) => ({
          id: n.id,
          author: who.get(n.authorId) ?? null,
          text: n.text,
          at: n.createdAt.toISOString(),
        })),
        order: {
          ...viewOrder(o),
          cancelledAt: o.cancelledAt?.toISOString() ?? null,
          cancelReason: o.cancelReason,
          rating: o.rating,
          paidMnt: o.payments.filter((p) => p.mode !== "mock").reduce((s, p) => s + p.amountMnt, 0),
          mockPaidMnt: o.payments.filter((p) => p.mode === "mock").reduce((s, p) => s + p.amountMnt, 0),
          refunds: o.refunds.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
          events: o.events.map((e) => ({ type: e.type, metadata: e.metadata, at: e.createdAt.toISOString() })),
          otherDisputes: o.disputes
            .filter((x) => x.id !== d.id)
            .map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
        },
      },
      labels: { kinds: DISPUTE_KINDS, parties: DISPUTE_PARTIES, statuses: DISPUTE_STATUSES },
    },
    "Маргаан",
  );
});

const openSchema = z
  .object({
    // the full order id, or the order № shown in the admin web (its last 6 characters)
    orderId: z.string().trim().min(6).max(100),
    kind: z.enum(keys(DISPUTE_KINDS)),
    raisedBy: z.enum(keys(DISPUTE_PARTIES)),
    description: z.string().trim().min(10, "Юу болсныг тодорхой бичнэ үү").max(2000),
  })
  .strict();

// POST /api/admin/disputes
adminDisputes.post("/disputes", allow("disputes.manage"), async (req: StaffRequest, res) => {
  const p = openSchema.safeParse(req.body ?? {});
  if (!p.success) throw validationError(p.error);
  const ref = p.data.orderId.toLowerCase();
  const matches = await prisma.order.findMany({
    where: { OR: [{ id: ref }, { id: { endsWith: ref } }], status: { not: "DRAFT" } },
    select: { id: true },
    take: 2,
  });
  const exact = matches.find((m) => m.id === ref);
  if (!exact && matches.length !== 1)
    throw new ApiError(
      matches.length === 0 ? 404 : 409,
      matches.length === 0 ? "ORDER_NOT_FOUND" : "CONFLICT",
      matches.length === 0
        ? "Захиалга олдсонгүй"
        : "Энэ дугаартай хэд хэдэн захиалга байна. Бүтэн дугаарыг оруулна уу",
      { orderId: "Захиалгын дугаар" },
    );
  const orderId = (exact ?? matches[0]).id;
  const actorId = req.user!.userId;
  // the usual case; the unique index below still settles two people at once
  if (await prisma.dispute.findFirst({ where: { orderId, status: "OPEN" }, select: { id: true } }))
    throw alreadyOpen();
  try {
    const dispute = await prisma.$transaction(async (tx) => {
      const created = await tx.dispute.create({
        data: {
          orderId,
          kind: p.data.kind,
          raisedBy: p.data.raisedBy,
          description: p.data.description,
          openedById: actorId,
        },
      });
      await audit(tx, {
        actorId,
        action: "DISPUTE_OPENED",
        entity: "dispute",
        entityId: created.id,
        after: { orderId, kind: created.kind, raisedBy: created.raisedBy },
      });
      return created;
    });
    return ok(res, { dispute: { id: dispute.id, orderId } }, "Маргаан нээгдлээ", 201);
  } catch (e) {
    if (isUniqueViolation(e)) throw alreadyOpen();
    throw e;
  }
});

const noteSchema = z.object({ text: z.string().trim().min(2).max(2000) }).strict();

// POST /api/admin/disputes/:id/notes
adminDisputes.post("/disputes/:id/notes", allow("disputes.manage"), async (req: StaffRequest, res) => {
  const p = noteSchema.safeParse(req.body ?? {});
  if (!p.success) throw validationError(p.error);
  const d = await prisma.dispute.findUnique({ where: { id: String(req.params.id) }, select: { id: true, status: true } });
  if (!d) throw notFound();
  if (d.status !== "OPEN")
    throw new ApiError(409, "INVALID_STATUS", "Хаагдсан маргаанд тэмдэглэл нэмэхгүй. Эхлээд дахин нээнэ үү");
  const note = await prisma.disputeNote.create({
    data: { disputeId: d.id, authorId: req.user!.userId, text: p.data.text },
  });
  return ok(res, { note: { id: note.id, at: note.createdAt.toISOString() } }, "Тэмдэглэл нэмэгдлээ", 201);
});

const closeSchema = z
  .object({
    status: z.enum(["RESOLVED", "REJECTED"]),
    resolution: z.string().trim().min(10, "Шийдвэрээ тодорхой бичнэ үү").max(2000),
  })
  .strict();

// POST /api/admin/disputes/:id/close
adminDisputes.post("/disputes/:id/close", allow("disputes.manage"), async (req: StaffRequest, res) => {
  const p = closeSchema.safeParse(req.body ?? {});
  if (!p.success) throw validationError(p.error);
  const id = String(req.params.id);
  const actorId = req.user!.userId;
  const status: Status = p.data.status;
  await prisma.$transaction(async (tx) => {
    // only an open dispute closes; two people deciding at once: the second one gets 409
    const r = await tx.dispute.updateMany({
      where: { id, status: "OPEN" },
      data: { status, resolution: p.data.resolution, resolvedById: actorId, resolvedAt: new Date() },
    });
    if (r.count === 0) {
      const exists = await tx.dispute.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw notFound();
      throw new ApiError(409, "INVALID_STATUS", "Маргаан аль хэдийн хаагдсан");
    }
    await audit(tx, {
      actorId,
      action: status === "RESOLVED" ? "DISPUTE_RESOLVED" : "DISPUTE_REJECTED",
      entity: "dispute",
      entityId: id,
      before: { status: "OPEN" },
      after: { status, resolution: p.data.resolution },
    });
  });
  return ok(res, { dispute: { id, status } }, "Маргаан хаагдлаа");
});

const reopenSchema = z.object({ reason: z.string().trim().min(5).max(500) }).strict();

// POST /api/admin/disputes/:id/reopen: new facts after a decision
adminDisputes.post("/disputes/:id/reopen", allow("disputes.manage"), async (req: StaffRequest, res) => {
  const p = reopenSchema.safeParse(req.body ?? {});
  if (!p.success) throw validationError(p.error);
  const id = String(req.params.id);
  const actorId = req.user!.userId;
  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.dispute.findUnique({
        where: { id },
        select: { status: true, resolution: true, orderId: true },
      });
      if (!before) throw notFound();
      if (
        before.status !== "OPEN" &&
        (await tx.dispute.findFirst({ where: { orderId: before.orderId, status: "OPEN" }, select: { id: true } }))
      )
        throw alreadyOpen();
      const r = await tx.dispute.updateMany({
        where: { id, status: { in: ["RESOLVED", "REJECTED"] } },
        data: { status: "OPEN", resolution: null, resolvedById: null, resolvedAt: null },
      });
      if (r.count === 0) throw new ApiError(409, "INVALID_STATUS", "Маргаан нээлттэй байна");
      await tx.disputeNote.create({
        data: { disputeId: id, authorId: actorId, text: `Дахин нээсэн: ${p.data.reason}` },
      });
      await audit(tx, {
        actorId,
        action: "DISPUTE_REOPENED",
        entity: "dispute",
        entityId: id,
        before: { status: before.status, resolution: before.resolution },
        after: { status: "OPEN", reason: p.data.reason },
      });
    });
  } catch (e) {
    // another dispute on the same order was opened in the meantime
    if (isUniqueViolation(e)) throw alreadyOpen();
    throw e;
  }
  return ok(res, { dispute: { id, status: "OPEN" } }, "Маргаан дахин нээгдлээ");
});
