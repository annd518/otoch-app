import { before, after, it } from "node:test";
import assert from "node:assert/strict";
import { prisma, api, createUser, errorCode, loginAs, startServer, type TestServer } from "./helpers";
import { ubDate, ubDateStart } from "../src/routes/adminReports";

// Admin web "Тайлан" and "Маргаан" (routes/adminReports.ts, routes/adminDisputes.ts).
// The report checks a period in March 2020 that no other test writes into.
let srv: TestServer;
let superAdmin: string, finance: string, support: string;
let childId: string, parentId: string, nurseId: string, serviceId: string;

const at = (date: string, hour = 12) => new Date(ubDateStart(date).getTime() + hour * 3600000);

before(async () => {
  srv = await startServer();
  const s = await createUser("ADMIN", "rd-super"),
    f = await createUser("ADMIN", "rd-fin", "FINANCE"),
    su = await createUser("ADMIN", "rd-sup", "SUPPORT"),
    c = await createUser("CHILD", "rd-child"),
    n = await createUser("NURSE", "rd-nurse");
  [superAdmin, finance, support] = await Promise.all([s, f, su].map((u) => loginAs(srv.baseUrl, u.email)));
  childId = c.id;
  nurseId = n.id;
  parentId = (
    await prisma.parent.create({
      data: {
        name: "Тайлан өвчтөн",
        age: 70,
        gender: "Other",
        address: "Тест",
        emergencyContact: "99112233",
        children: { connect: { id: c.id } },
      },
    })
  ).id;
  serviceId = (
    await prisma.serviceCatalogItem.upsert({
      where: { code: "REPORT-T" },
      update: {},
      create: { code: "REPORT-T", name: "Тайлангийн тарилга", category: "TEST", priceMnt: 1, durationMin: 30, isFixture: true, isActive: false },
    })
  ).id;
});
after(async () => {
  await srv.close();
  await prisma.$disconnect();
});

/** An order in `status`, paid `amountMnt` at `paidAt` in `mode`. */
async function order(status: "COMPLETED" | "CANCELLED" | "NO_SHOW" | "INCIDENT", amountMnt: number, mode: string, paidAt: Date) {
  const o = await prisma.order.create({
    data: {
      childId,
      parentId,
      catalogVersion: "T",
      status,
      redFlagStatus: "CLEAR",
      scheduledFor: paidAt,
      assignedNurseId: nurseId,
      createdAt: paidAt,
      items: { create: [{ serviceId, serviceCode: "REPORT-T" }] },
    },
  });
  const q = await prisma.quote.create({
    data: {
      orderId: o.id,
      orderVersion: 1,
      catalogVersion: "T",
      pricingVersion: "T",
      lines: [],
      subtotalMnt: amountMnt,
      totalMnt: amountMnt,
      isFixture: true,
      expiresAt: new Date(Date.now() + 600000),
    },
  });
  const p = await prisma.payment.create({
    data: {
      orderId: o.id,
      quoteId: q.id,
      userId: childId,
      mode,
      idempotencyKey: `rd-${o.id}`,
      amountMnt,
      status: "PAID",
      paidAt,
      expiresAt: new Date(Date.now() + 600000),
    },
  });
  return { order: o, payment: p };
}

it("report: money, visits, cancellations and ratings of one period, mock money apart", async () => {
  const real = await order("COMPLETED", 30000, "sandbox", at("2020-03-05"));
  const mock = await order("COMPLETED", 10000, "mock", at("2020-03-05", 20));
  const cancelled = await order("CANCELLED", 20000, "sandbox", at("2020-03-06"));
  await prisma.order.update({
    where: { id: cancelled.order.id },
    data: { cancelledAt: at("2020-03-07"), cancelledBy: "CLIENT", cancelReason: "Тест" },
  });
  // a payment just before the period: 23:30 on 29 February, Ulaanbaatar time
  await order("COMPLETED", 99000, "sandbox", new Date(ubDateStart("2020-03-01").getTime() - 30 * 60000));
  for (const [o, gross] of [
    [real.order, 30000],
    [mock.order, 10000],
  ] as const)
    await prisma.payoutEntry.create({
      data: {
        nurseId,
        orderId: o.id,
        grossMnt: gross,
        commissionPct: 30,
        commissionMnt: gross * 0.3,
        netMnt: gross * 0.7,
        earnedAt: at("2020-03-05", 14),
      },
    });
  await prisma.refund.create({
    data: {
      orderId: cancelled.order.id,
      paymentId: cancelled.payment.id,
      percent: 100,
      amountMnt: 20000,
      status: "REFUNDED",
      requestedById: childId,
      createdAt: at("2020-03-07"),
    },
  });
  await prisma.nurseRating.create({
    data: { orderId: real.order.id, nurseId, clientId: childId, stars: 2, createdAt: at("2020-03-06") },
  });

  const r = await api(srv.baseUrl, "GET", "/api/admin/reports?from=2020-03-01&to=2020-03-31", { token: finance });
  assert.equal(r.status, 200);
  const d = r.json.data;
  assert.deepEqual(d.period, { from: "2020-03-01", to: "2020-03-31", days: 31 });
  assert.deepEqual(d.money.paid, { amountMnt: 50000, count: 2 });
  assert.deepEqual(d.money.mockPaid, { amountMnt: 10000, count: 1 });
  assert.deepEqual(d.money.refunded, { amountMnt: 20000, count: 1 });
  assert.equal(d.money.netMnt, 30000);
  assert.equal(d.visits.count, 2);
  assert.equal(d.visits.mockCount, 1);
  assert.equal(d.visits.grossMnt, 30000);
  assert.equal(d.visits.commissionMnt, 9000);
  assert.equal(d.visits.netMnt, 21000);
  assert.equal(d.orders.cancelled.total, 1);
  assert.equal(d.orders.cancelled.byClient, 1);
  assert.deepEqual(d.ratings.distribution, [0, 1, 0, 0, 0]);
  assert.equal(d.ratings.average, 2);
  assert.equal(d.daily.length, 31);
  const day5 = d.daily.find((x: { date: string }) => x.date === "2020-03-05");
  assert.deepEqual(day5, { date: "2020-03-05", paidMnt: 30000, mockPaidMnt: 10000, visits: 2 });
  assert.deepEqual(d.services, [{ code: "REPORT-T", name: "Тайлангийн тарилга", visits: 2 }]);
  assert.equal(d.nurses.length, 1);
  assert.equal(d.nurses[0].visits, 2);
  assert.equal(d.nurses[0].netMnt, 21000);
  assert.equal(d.nurses[0].lowRatings, 1);
});

it("report: period checks and who may see it", async () => {
  const bad = (qs: string) => api(srv.baseUrl, "GET", `/api/admin/reports?${qs}`, { token: superAdmin });
  assert.equal(errorCode(await bad("from=2020-03-10&to=2020-03-01")), "VALIDATION_ERROR");
  assert.equal(errorCode(await bad("from=2019-01-01&to=2020-03-01")), "VALIDATION_ERROR");
  assert.equal(errorCode(await bad("from=2020-02-30")), "VALIDATION_ERROR");
  const def = await bad("");
  assert.equal(def.status, 200);
  assert.equal(def.json.data.period.days, 30);
  assert.equal(def.json.data.period.to, ubDate(new Date()));
  const r = await api(srv.baseUrl, "GET", "/api/admin/reports", { token: support });
  assert.equal(r.status, 403);
});

it("disputes: open from the to-look-at list, one open per order, note, decide, reopen", async () => {
  const { order: o } = await order("NO_SHOW", 25000, "sandbox", new Date());
  const cands = await api(srv.baseUrl, "GET", "/api/admin/disputes/candidates", { token: support });
  assert.equal(cands.status, 200);
  const cand = cands.json.data.orders.find((x: { id: string }) => x.id === o.id);
  assert.ok(cand, "a recent no-show is on the list");
  assert.equal(cand.reason, "NO_SHOW");

  // Finance sees disputes but does not open them
  const body = { orderId: o.id.slice(-6).toUpperCase(), kind: "NO_SHOW", raisedBy: "CLIENT", description: "Үйлчлүүлэгч гэртээ байсан гэж ярьсан" };
  assert.equal((await api(srv.baseUrl, "POST", "/api/admin/disputes", { token: finance, body })).status, 403);

  const opened = await api(srv.baseUrl, "POST", "/api/admin/disputes", { token: support, body });
  assert.equal(opened.status, 201);
  assert.equal(opened.json.data.dispute.orderId, o.id);
  const id = opened.json.data.dispute.id;
  const again = await api(srv.baseUrl, "POST", "/api/admin/disputes", { token: superAdmin, body: { ...body, orderId: o.id } });
  assert.equal(errorCode(again), "DISPUTE_ALREADY_OPEN");
  const missing = await api(srv.baseUrl, "POST", "/api/admin/disputes", { token: support, body: { ...body, orderId: "zzzzzzzz" } });
  assert.equal(errorCode(missing), "ORDER_NOT_FOUND");

  const after = await api(srv.baseUrl, "GET", "/api/admin/disputes/candidates", { token: support });
  assert.ok(!after.json.data.orders.some((x: { id: string }) => x.id === o.id), "no longer on the list");

  const list = await api(srv.baseUrl, "GET", "/api/admin/disputes?status=OPEN", { token: finance });
  assert.equal(list.status, 200);
  assert.ok(list.json.data.disputes.some((x: { id: string }) => x.id === id));
  assert.ok(list.json.data.counts.OPEN >= 1);

  const note = await api(srv.baseUrl, "POST", `/api/admin/disputes/${id}/notes`, { token: support, body: { text: "Сувилагчтай ярьсан" } });
  assert.equal(note.status, 201);

  const noReason = await api(srv.baseUrl, "POST", `/api/admin/disputes/${id}/close`, { token: support, body: { status: "RESOLVED", resolution: "" } });
  assert.equal(errorCode(noReason), "VALIDATION_ERROR");
  const close = { status: "RESOLVED", resolution: "Сувилагчийн GPS хаягаас хол байсан тул буцаалт хийнэ" };
  assert.equal((await api(srv.baseUrl, "POST", `/api/admin/disputes/${id}/close`, { token: support, body: close })).status, 200);
  assert.equal(errorCode(await api(srv.baseUrl, "POST", `/api/admin/disputes/${id}/close`, { token: support, body: close })), "INVALID_STATUS");
  assert.equal(
    errorCode(await api(srv.baseUrl, "POST", `/api/admin/disputes/${id}/notes`, { token: support, body: { text: "Хожуу" } })),
    "INVALID_STATUS",
  );

  const detail = await api(srv.baseUrl, "GET", `/api/admin/disputes/${id}`, { token: finance });
  assert.equal(detail.status, 200);
  const dd = detail.json.data.dispute;
  assert.equal(dd.status, "RESOLVED");
  assert.equal(dd.resolution, close.resolution);
  assert.equal(dd.notes.length, 1);
  assert.equal(dd.order.paidMnt, 25000);
  assert.equal(dd.order.id, o.id);

  const reopen = await api(srv.baseUrl, "POST", `/api/admin/disputes/${id}/reopen`, { token: support, body: { reason: "Шинэ гэрч гарсан" } });
  assert.equal(reopen.status, 200);
  const reopened = await prisma.dispute.findUniqueOrThrow({ where: { id } });
  assert.equal(reopened.status, "OPEN");
  assert.equal(reopened.resolution, null);

  const actions = (await prisma.auditLog.findMany({ where: { entity: "dispute", entityId: id }, orderBy: { createdAt: "asc" } })).map(
    (a) => a.action,
  );
  assert.deepEqual(actions, ["DISPUTE_OPENED", "DISPUTE_RESOLVED", "DISPUTE_REOPENED"]);

  const counts = await api(srv.baseUrl, "GET", "/api/admin/disputes/counts", { token: support });
  assert.equal(counts.status, 200);
  assert.ok(counts.json.data.open >= 1);
});

it("disputes: a closed dispute cannot be reopened while another one is open on the order", async () => {
  const { order: o } = await order("INCIDENT", 15000, "sandbox", new Date());
  const body = { orderId: o.id, kind: "INCIDENT", raisedBy: "NURSE", description: "Сувилагч осол бүртгэсэн, шалгана" };
  const first = (await api(srv.baseUrl, "POST", "/api/admin/disputes", { token: superAdmin, body })).json.data.dispute.id;
  await api(srv.baseUrl, "POST", `/api/admin/disputes/${first}/close`, {
    token: superAdmin,
    body: { status: "REJECTED", resolution: "Сувилагчийн буруугүй гэж тогтоосон" },
  });
  const second = await api(srv.baseUrl, "POST", "/api/admin/disputes", { token: superAdmin, body: { ...body, kind: "QUALITY", raisedBy: "CLIENT" } });
  assert.equal(second.status, 201);
  const reopen = await api(srv.baseUrl, "POST", `/api/admin/disputes/${first}/reopen`, { token: superAdmin, body: { reason: "Дахин шалгах" } });
  assert.equal(errorCode(reopen), "DISPUTE_ALREADY_OPEN");
  assert.equal((await prisma.dispute.findUniqueOrThrow({ where: { id: first } })).status, "REJECTED");
});
