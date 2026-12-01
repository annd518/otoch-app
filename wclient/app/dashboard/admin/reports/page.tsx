"use client";

import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import api from "@/lib/api/client";
import { useRoleProtection } from "@/lib/hooks/useRoleProtection";
import type { UserRole } from "@/lib/auth/session-core";
import { formatMnt } from "@/lib/orderLabels";

// Reports (admin web "Тайлан"). API: server/src/routes/adminReports.ts.
// One period of Ulaanbaatar days; mock (development) money is shown apart.

const ROLES: UserRole[] = ["ADMIN"];

type Money = { amountMnt: number; count: number };
type Day = { date: string; paidMnt: number; mockPaidMnt: number; visits: number };
type Report = {
  period: { from: string; to: string; days: number };
  money: {
    paid: Money;
    mockPaid: Money;
    refunded: Money;
    refundWaiting: Money;
    mockRefunds: Money;
    netMnt: number;
    paidOutToNurses: Money;
  };
  visits: { count: number; mockCount: number; grossMnt: number; commissionMnt: number; netMnt: number; travelFeeMnt: number };
  orders: {
    paid: number;
    cancelled: { total: number; byClient: number; byAdmin: number; bySystem: number };
    noShows: number;
    incidents: number;
    nurseWithdrawals: number;
    nurseRefusals: number;
  };
  ratings: { count: number; average: number | null; distribution: number[] };
  disputes: { opened: number; stillOpen: number; byKind: Record<string, number> };
  daily: Day[];
  services: { code: string; name: string; visits: number }[];
  nurses: {
    nurseId: string;
    name: string;
    visits: number;
    grossMnt: number;
    netMnt: number;
    ratings: number;
    averageRating: number | null;
    lowRatings: number;
  }[];
};

const DISPUTE_KIND_LABELS: Record<string, string> = {
  NO_SHOW: "Ирээгүй / байгаагүй",
  QUALITY: "Үйлчилгээний чанар",
  NURSE_CONDUCT: "Сувилагчийн харилцаа",
  PAYMENT: "Төлбөр, буцаалт",
  INCIDENT: "Осол, зөрчил",
  OTHER: "Бусад",
};

const errorMessage = (e: unknown, fallback: string) => {
  const v = e as { response?: { data?: { message?: string } } };
  return v.response?.data?.message || fallback;
};

/** Today's date in Ulaanbaatar, YYYY-MM-DD. */
const ubToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ulaanbaatar" });
const shiftDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const monthStart = (date: string) => `${date.slice(0, 8)}01`;

type Preset = { key: string; label: string; range: () => [string, string] };
const PRESETS: Preset[] = [
  { key: "7", label: "7 хоног", range: () => [shiftDays(ubToday(), -6), ubToday()] },
  { key: "30", label: "30 хоног", range: () => [shiftDays(ubToday(), -29), ubToday()] },
  { key: "month", label: "Энэ сар", range: () => [monthStart(ubToday()), ubToday()] },
  {
    key: "last-month",
    label: "Өмнөх сар",
    range: () => {
      const end = shiftDays(monthStart(ubToday()), -1);
      return [monthStart(end), end];
    },
  },
  { key: "90", label: "90 хоног", range: () => [shiftDays(ubToday(), -89), ubToday()] },
];

const shortDate = (d: string) => `${d.slice(5, 7)}.${d.slice(8, 10)}`;
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warn" }) {
  return (
    <div className="min-w-0 rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-sm text-slate-600">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone === "warn" ? "text-amber-800" : "text-[#0F2A4A]"}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/** One series of daily bars, one axis, hover shows the day's value. */
function DailyBars({
  title,
  days,
  value,
  format,
}: {
  title: string;
  days: Day[];
  value: (d: Day) => number;
  format: (n: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...days.map(value));
  const total = days.reduce((s, d) => s + value(d), 0);
  // label every Nth day so the dates never collide
  const every = Math.max(1, Math.ceil(days.length / 8));
  const shown = hover !== null ? days[hover] : null;
  return (
    <section className="min-w-0 rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-gray-900">{title}</h3>
        <p className="text-sm text-slate-600" aria-live="polite">
          {shown ? (
            <>
              {shown.date}: <span className="font-semibold text-slate-900">{format(value(shown))}</span>
            </>
          ) : (
            <>
              Нийт: <span className="font-semibold text-slate-900">{format(total)}</span>
            </>
          )}
        </p>
      </div>
      {max === 0 ? (
        <p className="flex h-40 items-center justify-center text-sm text-slate-500">Энэ хугацаанд алга</p>
      ) : (
        <div className="flex h-40 items-end gap-[2px] border-b border-slate-300" onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => {
            const v = value(d);
            return (
              <button
                type="button"
                key={d.date}
                aria-label={`${d.date}: ${format(v)}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className="group flex h-full min-w-0 flex-1 items-end focus:outline-none"
              >
                <span
                  className={`block w-full rounded-t-[4px] ${
                    hover === i ? "bg-[#2D5F99]" : "bg-[#0F2A4A]"
                  } group-focus-visible:ring-2 group-focus-visible:ring-[#2D5F99]`}
                  style={{ height: v > 0 ? `max(2px, ${(v / max) * 100}%)` : 0 }}
                />
              </button>
            );
          })}
        </div>
      )}
      {max > 0 && (
        <div className="mt-1 flex gap-[2px] text-[10px] text-slate-500">
          {days.map((d, i) => (
            <span key={d.date} className="min-w-0 flex-1 overflow-visible whitespace-nowrap">
              {i % every === 0 ? shortDate(d.date) : ""}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function csvCell(v: string | number | null) {
  const s = v === null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(r: Report) {
  const rows: (string | number | null)[][] = [
    ["Тайлан", `${r.period.from} – ${r.period.to}`],
    [],
    ["Үзүүлэлт", "Дүн (₮)", "Тоо"],
    ["Орсон төлбөр", r.money.paid.amountMnt, r.money.paid.count],
    ["Буцаасан", r.money.refunded.amountMnt, r.money.refunded.count],
    ["Буцаалт хүлээгдэж буй", r.money.refundWaiting.amountMnt, r.money.refundWaiting.count],
    ["Цэвэр орлого (буцаалтын дараа)", r.money.netMnt, null],
    ["Дууссан эргэлтийн үнэ", r.visits.grossMnt, r.visits.count - r.visits.mockCount],
    ["Компанийн хувь (комисс)", r.visits.commissionMnt, null],
    ["Сувилагчийн хувь", r.visits.netMnt, null],
    ["Сувилагчид шилжүүлсэн", r.money.paidOutToNurses.amountMnt, r.money.paidOutToNurses.count],
    ["Туршилтын төлбөр (тооцоонд ороогүй)", r.money.mockPaid.amountMnt, r.money.mockPaid.count],
    [],
    ["Өдөр", "Орсон төлбөр (₮)", "Туршилтын төлбөр (₮)", "Дууссан эргэлт"],
    ...r.daily.map((d) => [d.date, d.paidMnt, d.mockPaidMnt, d.visits]),
    [],
    ["Сувилагч", "Эргэлт", "Үнэ (₮)", "Сувилагчийн хувь (₮)", "Үнэлгээ", "Дундаж", "1-2 од"],
    ...r.nurses.map((n) => [n.name, n.visits, n.grossMnt, n.netMnt, n.ratings, n.averageRating, n.lowRatings]),
    [],
    ["Үйлчилгээ", "Эргэлт"],
    ...r.services.map((s) => [s.name, s.visits]),
  ];
  // BOM so Excel reads the Cyrillic as UTF-8
  const text = "﻿" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `otoch-tailan-${r.period.from}-${r.period.to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  useRoleProtection(ROLES);
  const [preset, setPreset] = useState("30");
  const [range, setRange] = useState<[string, string]>(() => PRESETS[1].range());
  const [draft, setDraft] = useState<[string, string]>(range);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  // the range the shown report (or error) belongs to; another one means loading
  const [settled, setSettled] = useState("");
  const [withMock, setWithMock] = useState(false);
  const loading = settled !== range.join();

  useEffect(() => {
    let alive = true;
    api
      .get("/admin/reports", { params: { from: range[0], to: range[1] } })
      .then((r) => {
        if (!alive) return;
        setReport(r.data.data);
        setError("");
      })
      .catch((e) => alive && setError(errorMessage(e, "Тайлан ачаалж чадсангүй")))
      .finally(() => alive && setSettled(range.join()));
    return () => {
      alive = false;
    };
  }, [range]);

  const r = report;
  const onlyMock = !!r && r.money.paid.count === 0 && r.money.mockPaid.count > 0;
  const paidValue = useMemo(
    () => (withMock ? (d: Day) => d.paidMnt + d.mockPaidMnt : (d: Day) => d.paidMnt),
    [withMock],
  );

  return (
    <div className="p-4 sm:p-6">
      <h1 className="mb-1 text-2xl font-bold text-[#0F2A4A]">Тайлан</h1>
      <p className="mb-5 max-w-3xl text-sm text-slate-600">
        Сонгосон хугацааны орлого, буцаалт, дууссан эргэлт, сувилагчийн хувь, үнэлгээ. Өдрийг
        Улаанбаатарын цагаар тоолно. Туршилтын (mock) төлбөрийг орлогод нэмэхгүй, тусад нь харуулна.
      </p>

      <div className="mb-5 flex flex-wrap items-end gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Хугацаа">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={preset === p.key}
              onClick={() => {
                const next = p.range();
                setPreset(p.key);
                setRange(next);
                setDraft(next);
              }}
              className={`rounded-lg border px-3 py-2 text-sm ${
                preset === p.key
                  ? "border-[#0F2A4A] bg-[#0F2A4A] font-semibold text-white"
                  : "border-gray-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setPreset("");
            setRange(draft);
          }}
        >
          <label className="text-xs text-slate-600">
            Эхлэх
            <input
              type="date"
              value={draft[0]}
              max={draft[1]}
              onChange={(e) => setDraft([e.target.value, draft[1]])}
              className="mt-0.5 block rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs text-slate-600">
            Дуусах
            <input
              type="date"
              value={draft[1]}
              min={draft[0]}
              onChange={(e) => setDraft([draft[0], e.target.value])}
              className="mt-0.5 block rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
            />
          </label>
          <button type="submit" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">
            Харах
          </button>
        </form>
        {r && (
          <button
            type="button"
            onClick={() => downloadCsv(r)}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#0F2A4A] px-3 py-2 text-sm font-semibold text-white"
          >
            <Download className="h-4 w-4" /> CSV татах
          </button>
        )}
      </div>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {!r ? (
        <p className="text-sm text-slate-500">Ачаалж байна…</p>
      ) : (
        <div className={`space-y-6 ${loading ? "opacity-60" : ""}`}>
          <p className="text-sm text-slate-600">
            {r.period.from} – {r.period.to} · {r.period.days} хоног
          </p>

          {r.money.mockPaid.count > 0 && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Туршилтын төлбөр: {r.money.mockPaid.count} удаа, {formatMnt(r.money.mockPaid.amountMnt)}. Бодит
              QPay биш тул доорх орлогод ороогүй.
              {onlyMock && " Энэ хугацаанд бодит төлбөр алга."}
            </p>
          )}

          <section>
            <h2 className="mb-3 text-lg font-semibold text-gray-900">Мөнгө</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Орсон төлбөр" value={formatMnt(r.money.paid.amountMnt)} hint={`${r.money.paid.count} төлбөр`} />
              <Tile
                label="Буцаасан"
                value={formatMnt(r.money.refunded.amountMnt)}
                hint={
                  r.money.refundWaiting.count > 0
                    ? `${r.money.refunded.count} буцаалт · ${r.money.refundWaiting.count} хүлээгдэж буй (${formatMnt(r.money.refundWaiting.amountMnt)})`
                    : `${r.money.refunded.count} буцаалт`
                }
                tone={r.money.refundWaiting.count > 0 ? "warn" : undefined}
              />
              <Tile label="Цэвэр орлого" value={formatMnt(r.money.netMnt)} hint="Орсон төлбөр − буцаасан" />
              <Tile
                label="Сувилагчид шилжүүлсэн"
                value={formatMnt(r.money.paidOutToNurses.amountMnt)}
                hint={`${r.money.paidOutToNurses.count} шилжүүлэг`}
              />
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-lg font-semibold text-gray-900">Дууссан эргэлт</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile
                label="Эргэлт"
                value={String(r.visits.count)}
                hint={r.visits.mockCount > 0 ? `${r.visits.mockCount} нь туршилтын төлбөртэй` : undefined}
              />
              <Tile label="Эргэлтийн үнэ" value={formatMnt(r.visits.grossMnt)} hint="Бодит төлбөртэй эргэлтүүд" />
              <Tile
                label="Компанийн хувь"
                value={formatMnt(r.visits.commissionMnt)}
                hint={`Үнийн ${pct(r.visits.commissionMnt, r.visits.grossMnt)}`}
              />
              <Tile
                label="Сувилагчийн хувь"
                value={formatMnt(r.visits.netMnt)}
                hint={r.visits.travelFeeMnt > 0 ? `Унааны хураамж ${formatMnt(r.visits.travelFeeMnt)} орсон` : undefined}
              />
            </div>
          </section>

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <div className="min-w-0">
              <DailyBars title="Өдрийн орсон төлбөр" days={r.daily} value={paidValue} format={formatMnt} />
              {r.money.mockPaid.count > 0 && (
                <label className="mt-2 flex items-center gap-2 text-sm text-slate-600">
                  <input type="checkbox" checked={withMock} onChange={(e) => setWithMock(e.target.checked)} />
                  Туршилтын төлбөрийг графикт нэмэх
                </label>
              )}
            </div>
            <DailyBars title="Өдрийн дууссан эргэлт" days={r.daily} value={(d) => d.visits} format={(n) => `${n} эргэлт`} />
          </div>

          <section className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="mb-2 font-semibold text-gray-900">Захиалга</h3>
              <dl className="space-y-1.5 text-sm">
                {[
                  ["Төлбөр төлсөн захиалга", r.orders.paid],
                  ["Цуцалсан: үйлчлүүлэгч", r.orders.cancelled.byClient],
                  ["Цуцалсан: админ", r.orders.cancelled.byAdmin],
                  ["Цуцалсан: систем (хугацаа)", r.orders.cancelled.bySystem],
                  ["Үйлчлүүлэгч байгаагүй", r.orders.noShows],
                  ["Осол, зөрчил", r.orders.incidents],
                  ["Сувилагч буцсан", r.orders.nurseWithdrawals],
                  ["Сувилагч татгалзсан", r.orders.nurseRefusals],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <dt className="text-slate-600">{k}</dt>
                    <dd className="font-semibold tabular-nums text-slate-900">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="mb-1 font-semibold text-gray-900">Үнэлгээ</h3>
              <p className="mb-3 text-sm text-slate-600">
                {r.ratings.count === 0
                  ? "Энэ хугацаанд үнэлгээ алга"
                  : `Дундаж ${r.ratings.average} · ${r.ratings.count} үнэлгээ`}
              </p>
              {r.ratings.count > 0 && (
                <ul className="space-y-1.5">
                  {[5, 4, 3, 2, 1].map((stars) => {
                    const n = r.ratings.distribution[stars - 1];
                    const top = Math.max(...r.ratings.distribution);
                    return (
                      <li key={stars} className="flex items-center gap-2 text-sm" title={`${stars} од: ${n}`}>
                        <span className="w-8 shrink-0 text-slate-600">{stars}★</span>
                        <span className="h-3 min-w-0 flex-1 rounded-r bg-slate-100">
                          <span
                            className={`block h-3 rounded-r-[4px] ${stars <= 2 ? "bg-[#B91C1C]" : "bg-[#0F2A4A]"}`}
                            style={{ width: top ? `${(n / top) * 100}%` : 0 }}
                          />
                        </span>
                        <span className="w-8 shrink-0 text-right tabular-nums text-slate-900">{n}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <h3 className="mb-1 font-semibold text-gray-900">Маргаан</h3>
              <p className="mb-3 text-sm text-slate-600">
                {r.disputes.opened} нээгдсэн · {r.disputes.stillOpen} шийдэгдээгүй
              </p>
              <dl className="space-y-1.5 text-sm">
                {Object.entries(r.disputes.byKind).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <dt className="text-slate-600">{DISPUTE_KIND_LABELS[k] ?? k}</dt>
                    <dd className="font-semibold tabular-nums text-slate-900">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <section className="grid grid-cols-1 gap-3 xl:grid-cols-[2fr_1fr]">
            <div className="min-w-0">
              <h2 className="mb-3 text-lg font-semibold text-gray-900">Сувилагч</h2>
              {r.nurses.length === 0 ? (
                <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-slate-600">Энэ хугацаанд алга.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
                  <table className="w-full min-w-[560px] text-left text-sm">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Нэр</th>
                        <th className="px-3 py-2 text-right">Эргэлт</th>
                        <th className="px-3 py-2 text-right">Үнэ</th>
                        <th className="px-3 py-2 text-right">Сувилагчийн хувь</th>
                        <th className="px-3 py-2 text-right">Үнэлгээ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.nurses.map((n) => (
                        <tr key={n.nurseId} className="border-t border-gray-100">
                          <td className="px-3 py-2">{n.name}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{n.visits}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatMnt(n.grossMnt)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{formatMnt(n.netMnt)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {n.averageRating ?? "—"}
                            {n.ratings > 0 && <span className="text-slate-500"> ({n.ratings})</span>}
                            {n.lowRatings > 0 && (
                              <span className="ml-1 rounded bg-red-50 px-1.5 py-0.5 text-xs text-red-800">
                                {n.lowRatings} муу
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="min-w-0">
              <h2 className="mb-3 text-lg font-semibold text-gray-900">Үйлчилгээ</h2>
              {r.services.length === 0 ? (
                <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-slate-600">Энэ хугацаанд алга.</p>
              ) : (
                <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
                  {r.services.map((s) => (
                    <li key={s.code} className="flex justify-between gap-2 px-3 py-2 text-sm">
                      <span className="min-w-0 break-words">{s.name}</span>
                      <span className="shrink-0 font-semibold tabular-nums">{s.visits}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <details className="rounded-xl border border-gray-200 bg-white">
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-900">Өдөр бүрээр (хүснэгт)</summary>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Өдөр</th>
                    <th className="px-3 py-2 text-right">Орсон төлбөр</th>
                    <th className="px-3 py-2 text-right">Туршилтын</th>
                    <th className="px-3 py-2 text-right">Эргэлт</th>
                  </tr>
                </thead>
                <tbody>
                  {r.daily.map((d) => (
                    <tr key={d.date} className="border-t border-gray-100">
                      <td className="px-3 py-1.5">{d.date}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatMnt(d.paidMnt)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">{formatMnt(d.mockPaidMnt)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{d.visits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
