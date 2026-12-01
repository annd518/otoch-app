// Reports page of the admin web ("Тайлан"). Mounted under /api/admin, behind
// the admin guard; reports.view (super-admin, Ops, Finance). Read only.
//
// One period of Ulaanbaatar calendar days (from..to, both included):
//  - money in: payments confirmed in the period, money back: refunds asked in it
//  - visits finished in the period and what they earned (PayoutEntry: price,
//    commission, the nurse's share), transfers to nurses recorded in it
//  - orders cancelled, no-shows and incidents in the period; ratings; disputes
// Mock (development) payments are counted apart and never mixed into revenue.
import { Router } from "express";
import { z } from "zod";
import prisma from "../db/db.config";
import { ApiError, ok, validationError } from "../utils/http";
import { allow } from "../services/permissions";

export const adminReports = Router();

const UB_OFFSET_MS = 8 * 3600000;
const DAY_MS = 86400000;
/** The longest period one report covers. */
export const MAX_REPORT_DAYS = 366;

/** "2026-11-30" (an Ulaanbaatar date) -> the UTC instant that day starts. */
export function ubDateStart(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - UB_OFFSET_MS);
}
/** The Ulaanbaatar date ("YYYY-MM-DD") of an instant. */
export function ubDate(at: Date): string {
  return new Date(at.getTime() + UB_OFFSET_MS).toISOString().slice(0, 10);
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Огноо YYYY-MM-DD хэлбэртэй байна")
  .refine((v) => ubDate(ubDateStart(v)) === v, "Огноо буруу");
const query = z.object({ from: isoDate.optional(), to: isoDate.optional() });

type Money = { amountMnt: number; count: number };
const add = (m: Money, amount: number) => {
  m.amountMnt += amount;
  m.count += 1;
};
const money = (): Money => ({ amountMnt: 0, count: 0 });

// GET /api/admin/reports?from=YYYY-MM-DD&to=YYYY-MM-DD (default: the last 30 days)
adminReports.get("/reports", allow("reports.view"), async (req, res) => {
  const q = query.safeParse(req.query);
  if (!q.success) throw validationError(q.error);
  const today = ubDate(new Date());
  const to = q.data.to ?? today;
  const from = q.data.from ?? ubDate(new Date(ubDateStart(to).getTime() - 29 * DAY_MS));
  const start = ubDateStart(from);
  const end = new Date(ubDateStart(to).getTime() + DAY_MS); // exclusive
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS);
  if (days < 1)
    throw new ApiError(400, "VALIDATION_ERROR", "Эхлэх огноо дуусах огнооноос хойш байна", { from: "Эхлэх огноо" });
  if (days > MAX_REPORT_DAYS)
    throw new ApiError(400, "VALIDATION_ERROR", `Нэг тайлан ${MAX_REPORT_DAYS} хоногоос урт байж болохгүй`, {
      from: "Хугацааг богиносгоно уу",
    });
  const inPeriod = { gte: start, lt: end };

  const [payments, refunds, entries, payouts, cancelled, events, ratings, disputes, created] = await Promise.all([
    prisma.payment.findMany({
      where: { status: "PAID", paidAt: inPeriod },
      select: { amountMnt: true, mode: true, paidAt: true },
    }),
    prisma.refund.findMany({
      where: { createdAt: inPeriod },
      select: { amountMnt: true, status: true, payment: { select: { mode: true } } },
    }),
    // finished visits: one ledger row per visit, written when it completes
    prisma.payoutEntry.findMany({
      where: { earnedAt: inPeriod },
      select: {
        nurseId: true,
        grossMnt: true,
        commissionMnt: true,
        netMnt: true,
        travelFeeMnt: true,
        earnedAt: true,
        nurse: { select: { name: true } },
        order: {
          select: {
            items: { select: { service: { select: { code: true, name: true } } } },
            payments: { where: { status: "PAID" }, select: { mode: true }, take: 1 },
          },
        },
      },
    }),
    prisma.payout.aggregate({ where: { paidAt: inPeriod }, _sum: { totalMnt: true }, _count: { _all: true } }),
    prisma.order.groupBy({
      by: ["cancelledBy"],
      where: { status: "CANCELLED", cancelledAt: inPeriod },
      _count: { _all: true },
    }),
    prisma.orderEvent.groupBy({
      by: ["type"],
      where: { type: { in: ["NO_SHOW", "INCIDENT", "NURSE_RELEASE", "REJECT"] }, createdAt: inPeriod },
      _count: { _all: true },
    }),
    prisma.nurseRating.findMany({ where: { createdAt: inPeriod }, select: { stars: true, nurseId: true } }),
    prisma.dispute.groupBy({ by: ["kind", "status"], where: { createdAt: inPeriod }, _count: { _all: true } }),
    // orders that reached payment (drafts and abandoned carts are not orders yet)
    prisma.order.count({ where: { createdAt: inPeriod, payments: { some: { status: "PAID" } } } }),
  ]);

  // ---- money
  const paid = { real: money(), mock: money() };
  const daily = new Map<string, { date: string; paidMnt: number; mockPaidMnt: number; visits: number }>();
  for (let t = start.getTime(); t < end.getTime(); t += DAY_MS) {
    const date = ubDate(new Date(t));
    daily.set(date, { date, paidMnt: 0, mockPaidMnt: 0, visits: 0 });
  }
  for (const p of payments) {
    const mock = p.mode === "mock";
    add(mock ? paid.mock : paid.real, p.amountMnt);
    const day = daily.get(ubDate(p.paidAt!));
    if (day) day[mock ? "mockPaidMnt" : "paidMnt"] += p.amountMnt;
  }
  const refundTotals = { refunded: money(), waiting: money(), mock: money() };
  for (const r of refunds) {
    if (r.payment.mode === "mock") add(refundTotals.mock, r.amountMnt);
    else add(r.status === "REFUNDED" ? refundTotals.refunded : refundTotals.waiting, r.amountMnt);
  }

  // ---- finished visits
  const visits = { count: 0, mockCount: 0, grossMnt: 0, commissionMnt: 0, netMnt: 0, travelFeeMnt: 0 };
  const services = new Map<string, { code: string; name: string; visits: number }>();
  const nurses = new Map<
    string,
    { nurseId: string; name: string; visits: number; grossMnt: number; netMnt: number; stars: number[] }
  >();
  for (const e of entries) {
    const day = daily.get(ubDate(e.earnedAt));
    if (day) day.visits += 1;
    // a mock-paid visit is counted, but its money is development money
    if (e.order.payments[0]?.mode === "mock") visits.mockCount += 1;
    else {
      visits.grossMnt += e.grossMnt;
      visits.commissionMnt += e.commissionMnt;
      visits.netMnt += e.netMnt;
      visits.travelFeeMnt += e.travelFeeMnt;
    }
    visits.count += 1;
    for (const i of e.order.items) {
      const s = services.get(i.service.code) ?? { code: i.service.code, name: i.service.name, visits: 0 };
      s.visits += 1;
      services.set(i.service.code, s);
    }
    const n = nurses.get(e.nurseId) ?? {
      nurseId: e.nurseId,
      name: e.nurse.name,
      visits: 0,
      grossMnt: 0,
      netMnt: 0,
      stars: [],
    };
    n.visits += 1;
    if (e.order.payments[0]?.mode !== "mock") {
      n.grossMnt += e.grossMnt;
      n.netMnt += e.netMnt;
    }
    nurses.set(e.nurseId, n);
  }

  // ---- ratings
  const distribution = [0, 0, 0, 0, 0];
  for (const r of ratings) {
    distribution[r.stars - 1] += 1;
    nurses.get(r.nurseId)?.stars.push(r.stars);
  }
  const avg = (list: number[]) =>
    list.length ? Math.round((list.reduce((s, v) => s + v, 0) / list.length) * 10) / 10 : null;
  const missingNurses = [...new Set(ratings.map((r) => r.nurseId))].filter((id) => !nurses.has(id));
  if (missingNurses.length) {
    // rated in the period for a visit finished before it
    const rows = await prisma.user.findMany({ where: { id: { in: missingNurses } }, select: { id: true, name: true } });
    for (const u of rows)
      nurses.set(u.id, {
        nurseId: u.id,
        name: u.name,
        visits: 0,
        grossMnt: 0,
        netMnt: 0,
        stars: ratings.filter((r) => r.nurseId === u.id).map((r) => r.stars),
      });
  }

  const eventCount = (type: string) => events.find((e) => e.type === type)?._count._all ?? 0;
  const cancelledBy = (by: string) => cancelled.find((c) => c.cancelledBy === by)?._count._all ?? 0;

  return ok(
    res,
    {
      period: { from, to, days },
      money: {
        paid: paid.real,
        mockPaid: paid.mock,
        refunded: refundTotals.refunded,
        refundWaiting: refundTotals.waiting,
        mockRefunds: refundTotals.mock,
        // what stayed with the company after refunds, before nurse shares
        netMnt: paid.real.amountMnt - refundTotals.refunded.amountMnt,
        paidOutToNurses: { amountMnt: payouts._sum.totalMnt ?? 0, count: payouts._count._all },
      },
      visits,
      orders: {
        paid: created,
        cancelled: {
          total: cancelled.reduce((s, c) => s + c._count._all, 0),
          byClient: cancelledBy("CLIENT"),
          byAdmin: cancelledBy("ADMIN"),
          bySystem: cancelledBy("SYSTEM"),
        },
        noShows: eventCount("NO_SHOW"),
        incidents: eventCount("INCIDENT"),
        nurseWithdrawals: eventCount("NURSE_RELEASE"),
        nurseRefusals: eventCount("REJECT"),
      },
      ratings: { count: ratings.length, average: avg(ratings.map((r) => r.stars)), distribution },
      disputes: {
        opened: disputes.reduce((s, d) => s + d._count._all, 0),
        stillOpen: disputes.filter((d) => d.status === "OPEN").reduce((s, d) => s + d._count._all, 0),
        byKind: Object.fromEntries(
          [...new Set(disputes.map((d) => d.kind))].map((k) => [
            k,
            disputes.filter((d) => d.kind === k).reduce((s, d) => s + d._count._all, 0),
          ]),
        ),
      },
      daily: [...daily.values()],
      services: [...services.values()].sort((a, b) => b.visits - a.visits),
      nurses: [...nurses.values()]
        .map(({ stars, ...n }) => ({
          ...n,
          ratings: stars.length,
          averageRating: avg(stars),
          lowRatings: stars.filter((s) => s <= 2).length,
        }))
        .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name)),
    },
    "Тайлан",
  );
});
