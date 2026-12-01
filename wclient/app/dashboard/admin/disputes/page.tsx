"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import api from "@/lib/api/client";
import { useRoleProtection } from "@/lib/hooks/useRoleProtection";
import type { UserRole } from "@/lib/auth/session-core";
import { ORDER_STATUS_LABELS, formatMnt, formatUb } from "@/lib/orderLabels";
import { allowed, useMyAdminAccess } from "@/lib/hooks/useAdminAccess";

// Disputes (admin web "Маргаан"). API: server/src/routes/adminDisputes.ts.
// A dispute is about one order: staff open it, keep notes, and close it with a
// written decision. Money goes back only by cancelling the order with a refund
// on the order page; this page never moves money.

const ROLES: UserRole[] = ["ADMIN"];

type Labels = { kinds: Record<string, string>; parties: Record<string, string>; statuses: Record<string, string> };
type OrderView = {
  id: string;
  status: string;
  scheduledFor: string | null;
  patientName: string;
  customerName: string;
  customerPhone: string | null;
  nurse: { id: string; name: string } | null;
  services: string[];
};
type Row = {
  id: string;
  kind: string;
  raisedBy: string;
  status: string;
  description: string;
  resolution: string | null;
  openedBy: string | null;
  resolvedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
  notes: number;
  order: OrderView;
};
type Detail = Omit<Row, "notes" | "order"> & {
  notes: { id: string; author: string | null; text: string; at: string }[];
  order: OrderView & {
    cancelledAt: string | null;
    cancelReason: string | null;
    rating: { stars: number; tags: string[]; comment: string | null } | null;
    paidMnt: number;
    mockPaidMnt: number;
    refunds: { id: string; amountMnt: number; percent: number; status: string; createdAt: string }[];
    events: { type: string; metadata: Record<string, unknown> | null; at: string }[];
    otherDisputes: { id: string; status: string; kind: string; createdAt: string }[];
  };
};
type Candidate = OrderView & {
  reason: string;
  at: string;
  incident: string | null;
  rating: { stars: number; comment: string | null } | null;
};

const TABS = ["OPEN", "RESOLVED", "REJECTED", "ALL"] as const;
const STATUS_CHIP: Record<string, string> = {
  OPEN: "bg-amber-100 text-amber-900",
  RESOLVED: "bg-emerald-100 text-emerald-900",
  REJECTED: "bg-slate-200 text-slate-700",
};
const REFUND_LABELS: Record<string, string> = {
  PENDING: "QPay руу илгээж байна",
  REFUNDED: "Буцаасан",
  MANUAL_REQUIRED: "Гараар буцаах шаардлагатай",
};
const EVENT_LABELS: Record<string, string> = {
  INCIDENT: "Сувилагч осол, зөрчил бүртгэсэн",
  NO_SHOW: "Сувилагч: үйлчлүүлэгч байгаагүй",
  REJECT: "Сувилагч татгалзсан",
  NURSE_RELEASE: "Сувилагч буцсан",
};
const FALLBACK_LABELS: Labels = { kinds: {}, parties: {}, statuses: {} };

const shortNo = (id: string) => id.slice(-6).toUpperCase();
const errorMessage = (e: unknown, fallback: string) => {
  const v = e as { response?: { data?: { message?: string; error?: { fields?: Record<string, string> } } } };
  const fields = v.response?.data?.error?.fields;
  const first = fields ? Object.values(fields)[0] : "";
  return [v.response?.data?.message, first].filter(Boolean).join(": ") || fallback;
};
const inputCls = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

function Chip({ status, labels }: { status: string; labels: Labels }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_CHIP[status] ?? "bg-slate-100"}`}>
      {labels.statuses[status] ?? status}
    </span>
  );
}

function OpenForm({
  labels,
  initial,
  onClose,
  onOpened,
}: {
  labels: Labels;
  initial: { orderId: string; kind: string };
  onClose: () => void;
  onOpened: (id: string) => void;
}) {
  const [orderId, setOrderId] = useState(initial.orderId);
  const [kind, setKind] = useState(initial.kind);
  const [raisedBy, setRaisedBy] = useState("CLIENT");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="mb-6 rounded-xl border border-[#0F2A4A]/30 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await api.post("/admin/disputes", { orderId: orderId.trim(), kind, raisedBy, description });
          toast.success("Маргаан нээгдлээ");
          onOpened(r.data.data.dispute.id);
        } catch (err) {
          setError(errorMessage(err, "Нээж чадсангүй"));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="mb-3 text-lg font-semibold text-gray-900">Маргаан нээх</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-sm text-slate-700">
          Захиалгын №
          <input
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            placeholder="Жишээ: 4F2K9Q"
            required
            minLength={6}
            className={`${inputCls} mt-1 font-mono uppercase`}
          />
        </label>
        <label className="text-sm text-slate-700">
          Төрөл
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={`${inputCls} mt-1`}>
            {Object.entries(labels.kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-slate-700">
          Гомдол гаргасан
          <select value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} className={`${inputCls} mt-1`}>
            {Object.entries(labels.parties).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="mt-3 block text-sm text-slate-700">
        Юу болсон бэ
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
          minLength={10}
          maxLength={2000}
          rows={3}
          placeholder="Хэн, хэзээ, юу гэж хэлсэн. Эрүүл мэндийн дэлгэрэнгүй мэдээлэл бичихгүй."
          className={`${inputCls} mt-1`}
        />
      </label>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={busy} className="rounded-lg bg-[#0F2A4A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          Нээх
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
          Болих
        </button>
      </div>
    </form>
  );
}

function DisputeDetail({
  id,
  labels,
  canManage,
  canRefund,
  onChanged,
  onClose,
}: {
  id: string;
  labels: Labels;
  canManage: boolean;
  canRefund: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState<"RESOLVED" | "REJECTED">("RESOLVED");
  const [resolution, setResolution] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    api
      .get(`/admin/disputes/${encodeURIComponent(id)}`)
      .then((r) => {
        if (!alive) return;
        setD(r.data.data.dispute);
        setError("");
      })
      .catch((e) => alive && setError(errorMessage(e, "Ачаалж чадсангүй")));
    return () => {
      alive = false;
    };
  }, [id, version]);

  const act = async (path: string, body: object, done: string) => {
    setBusy(true);
    try {
      await api.post(`/admin/disputes/${encodeURIComponent(id)}/${path}`, body);
      toast.success(done);
      setVersion((v) => v + 1);
      onChanged();
      return true;
    } catch (e) {
      toast.error(errorMessage(e, "Амжилтгүй"));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>;
  if (!d) return <p className="text-sm text-slate-500">Ачаалж байна…</p>;
  const o = d.order;
  return (
    <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-gray-900">
            {labels.kinds[d.kind] ?? d.kind} <Chip status={d.status} labels={labels} />
          </p>
          <p className="text-sm text-slate-600">
            {labels.parties[d.raisedBy] ?? d.raisedBy} гомдол гаргасан · {d.openedBy ?? "—"} {formatUb(d.createdAt)}-д нээсэн
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:text-slate-900">
          Хаах ✕
        </button>
      </div>
      <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{d.description}</p>

      <section className="text-sm">
        <h3 className="mb-1 font-semibold text-gray-900">
          Захиалга №{shortNo(o.id)}{" "}
          <Link href={`/dashboard/orders?order=${encodeURIComponent(o.id)}`} className="text-sm font-normal text-[#2D5F99] underline">
            захиалга руу
          </Link>
        </h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-slate-700">
          <dt className="text-slate-500">Төлөв</dt>
          <dd>{ORDER_STATUS_LABELS[o.status] ?? o.status}</dd>
          <dt className="text-slate-500">Цаг</dt>
          <dd>{formatUb(o.scheduledFor)}</dd>
          <dt className="text-slate-500">Үйлчилгээ</dt>
          <dd>{o.services.join(", ") || "—"}</dd>
          <dt className="text-slate-500">Өвчтөн</dt>
          <dd>{o.patientName}</dd>
          <dt className="text-slate-500">Захиалагч</dt>
          <dd>
            {o.customerName}
            {o.customerPhone ? ` · ${o.customerPhone}` : ""}
          </dd>
          <dt className="text-slate-500">Сувилагч</dt>
          <dd>{o.nurse?.name ?? "Томилогдоогүй"}</dd>
          <dt className="text-slate-500">Төлсөн</dt>
          <dd>
            {formatMnt(o.paidMnt)}
            {o.mockPaidMnt > 0 && <span className="text-slate-500"> · туршилтын {formatMnt(o.mockPaidMnt)}</span>}
          </dd>
          {o.rating && (
            <>
              <dt className="text-slate-500">Үнэлгээ</dt>
              <dd className={o.rating.stars <= 2 ? "text-red-700" : undefined}>
                {"★".repeat(o.rating.stars)}
                {o.rating.comment ? ` · “${o.rating.comment}”` : ""}
              </dd>
            </>
          )}
          {o.cancelledAt && (
            <>
              <dt className="text-slate-500">Цуцалсан</dt>
              <dd>
                {formatUb(o.cancelledAt)}
                {o.cancelReason ? ` · ${o.cancelReason}` : ""}
              </dd>
            </>
          )}
        </dl>
        {o.events.length > 0 && (
          <ul className="mt-2 space-y-1">
            {o.events.map((e, i) => {
              const text = [e.metadata?.description, e.metadata?.reason, e.metadata?.comment].find(
                (v): v is string => typeof v === "string" && v.length > 0,
              );
              return (
                <li key={i} className="rounded bg-amber-50 px-2 py-1 text-amber-900">
                  {formatUb(e.at)} · {EVENT_LABELS[e.type] ?? e.type}
                  {text ? `: ${text}` : ""}
                </li>
              );
            })}
          </ul>
        )}
        {o.refunds.length > 0 && (
          <ul className="mt-2 space-y-1">
            {o.refunds.map((r) => (
              <li key={r.id} className="text-slate-700">
                Буцаалт {formatMnt(r.amountMnt)} ({r.percent}%) · {REFUND_LABELS[r.status] ?? r.status} · {formatUb(r.createdAt)}
              </li>
            ))}
          </ul>
        )}
        {o.otherDisputes.length > 0 && (
          <p className="mt-2 text-slate-600">
            Энэ захиалгын өөр маргаан:{" "}
            {o.otherDisputes.map((x) => `${labels.kinds[x.kind] ?? x.kind} (${labels.statuses[x.status] ?? x.status})`).join(", ")}
          </p>
        )}
        {d.status === "OPEN" && (
          <p className="mt-2 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600">
            Мөнгө буцаах бол захиалгыг буцаалттайгаар цуцална
            {canRefund ? " (захиалга руу орж «Цуцлах»)." : ": энэ эрх Ops, супер админд бий."} Энэ хуудас мөнгө шилжүүлэхгүй.
          </p>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-gray-900">Тэмдэглэл</h3>
        {d.notes.length === 0 ? (
          <p className="text-sm text-slate-500">Тэмдэглэл алга.</p>
        ) : (
          <ol className="space-y-2">
            {d.notes.map((n) => (
              <li key={n.id} className="rounded-lg border border-gray-100 p-2 text-sm">
                <p className="text-xs text-slate-500">
                  {n.author ?? "—"} · {formatUb(n.at)}
                </p>
                <p className="whitespace-pre-wrap break-words text-slate-800">{n.text}</p>
              </li>
            ))}
          </ol>
        )}
        {canManage && d.status === "OPEN" && (
          <form
            className="mt-2 flex flex-col gap-2 sm:flex-row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act("notes", { text: note }, "Тэмдэглэл нэмэгдлээ")) setNote("");
            }}
          >
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Юу шалгасан, хэнтэй ярьсан"
              minLength={2}
              maxLength={2000}
              required
              className={inputCls}
            />
            <button type="submit" disabled={busy} className="shrink-0 rounded-lg border border-gray-300 px-4 py-2 text-sm disabled:opacity-50">
              Нэмэх
            </button>
          </form>
        )}
      </section>

      {d.status !== "OPEN" && (
        <section className="rounded-lg bg-slate-50 p-3 text-sm">
          <p className="font-semibold text-gray-900">
            Шийдвэр: {labels.statuses[d.status] ?? d.status}
            <span className="font-normal text-slate-500">
              {" "}
              · {d.resolvedBy ?? "—"} · {formatUb(d.resolvedAt)}
            </span>
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-slate-800">{d.resolution}</p>
        </section>
      )}

      {canManage && d.status === "OPEN" && (
        <form
          className="rounded-lg border border-gray-200 p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act("close", { status: decision, resolution }, "Маргаан хаагдлаа")) setResolution("");
          }}
        >
          <h3 className="mb-2 text-sm font-semibold text-gray-900">Шийдвэрлэх</h3>
          <div className="mb-2 flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={decision === "RESOLVED"} onChange={() => setDecision("RESOLVED")} />
              Шийдвэрлэсэн (гомдол үндэслэлтэй, арга хэмжээ авсан)
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={decision === "REJECTED"} onChange={() => setDecision("REJECTED")} />
              Үндэслэлгүй
            </label>
          </div>
          <textarea
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
            required
            minLength={10}
            maxLength={2000}
            rows={3}
            placeholder="Шийдвэр ба шалтгаан: жишээ нь буцаалт хийсэн, сувилагчид сануулсан, ..."
            className={inputCls}
          />
          <button type="submit" disabled={busy} className="mt-2 rounded-lg bg-[#0F2A4A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            Хаах
          </button>
        </form>
      )}

      {canManage && d.status !== "OPEN" && (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act("reopen", { reason: reopenReason }, "Дахин нээгдлээ")) setReopenReason("");
          }}
        >
          <input
            value={reopenReason}
            onChange={(e) => setReopenReason(e.target.value)}
            placeholder="Дахин нээх шалтгаан (шинэ мэдээлэл)"
            minLength={5}
            maxLength={500}
            required
            className={inputCls}
          />
          <button type="submit" disabled={busy} className="shrink-0 rounded-lg border border-gray-300 px-4 py-2 text-sm disabled:opacity-50">
            Дахин нээх
          </button>
        </form>
      )}
    </div>
  );
}

export default function DisputesPage() {
  useRoleProtection(ROLES);
  const access = useMyAdminAccess();
  const canManage = allowed(access, "disputes.manage");
  const canRefund = allowed(access, "orders.manage");
  const [tab, setTab] = useState<(typeof TABS)[number]>("OPEN");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [labels, setLabels] = useState<Labels>(FALLBACK_LABELS);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candidateDays, setCandidateDays] = useState(30);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ orderId: string; kind: string } | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const orderParamUsed = useRef(false);

  useEffect(() => {
    let alive = true;
    Promise.all([api.get("/admin/disputes", { params: { status: tab } }), api.get("/admin/disputes/candidates")])
      .then(([l, c]) => {
        if (!alive) return;
        setRows(l.data.data.disputes);
        setNext(l.data.data.nextCursor);
        setCounts(l.data.data.counts);
        setLabels(l.data.data.labels);
        setCandidates(c.data.data.orders);
        setCandidateDays(c.data.data.days);
        setError("");
        // /dashboard/admin/disputes?order=<id> (from the order page) opens the form once
        if (!orderParamUsed.current) {
          orderParamUsed.current = true;
          const id = new URLSearchParams(window.location.search).get("order");
          if (id) setOpening({ orderId: shortNo(id), kind: "QUALITY" });
        }
      })
      .catch((e) => alive && setError(errorMessage(e, "Маргааныг ачаалж чадсангүй")));
    return () => {
      alive = false;
    };
  }, [tab, version]);

  const loadMore = async () => {
    if (!next) return;
    try {
      const r = await api.get("/admin/disputes", { params: { status: tab, cursor: next } });
      setRows((cur) => [...(cur ?? []), ...r.data.data.disputes]);
      setNext(r.data.data.nextCursor);
    } catch (e) {
      setError(errorMessage(e, "Ачаалж чадсангүй"));
    }
  };

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-[#0F2A4A]">Маргаан</h1>
        {canManage && !opening && (
          <button
            type="button"
            onClick={() => setOpening({ orderId: "", kind: "QUALITY" })}
            className="rounded-lg bg-[#0F2A4A] px-4 py-2 text-sm font-semibold text-white"
          >
            Маргаан нээх
          </button>
        )}
      </div>
      <p className="mb-5 max-w-3xl text-sm text-slate-600">
        Захиалгатай холбоотой гомдлыг энд бүртгэж, шалгасан зүйлээ тэмдэглээд, шийдвэрээ бичиж хаана.
        Мөнгө буцаахдаа захиалгыг буцаалттайгаар цуцална. Үйлдэл бүр аудит логт бичигдэнэ.
      </p>
      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {opening && labels !== FALLBACK_LABELS && (
        <OpenForm
          key={`${opening.orderId}-${opening.kind}`}
          labels={labels}
          initial={opening}
          onClose={() => setOpening(null)}
          onOpened={(id) => {
            setOpening(null);
            setTab("OPEN");
            setSelected(id);
            reload();
          }}
        />
      )}

      {candidates.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-1 text-lg font-semibold text-gray-900">Шалгах шаардлагатай</h2>
          <p className="mb-3 text-sm text-slate-600">
            Шийдэгдээгүй осол, сүүлийн {candidateDays} хоногийн «үйлчлүүлэгч байгаагүй», 1–2 одтой үнэлгээ. Маргаан нээгээгүй.
          </p>
          <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {candidates.map((c) => (
              <li key={c.id} className="flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/50 p-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">
                    №{shortNo(c.id)} · {labels.kinds[c.reason] ?? c.reason}
                  </p>
                  <p className="text-slate-600">
                    {c.patientName} · {c.nurse?.name ?? "сувилагчгүй"} · {formatUb(c.at)}
                  </p>
                  {c.incident && <p className="mt-1 break-words text-amber-900">{c.incident}</p>}
                  {c.rating && (
                    <p className="mt-1 break-words text-red-700">
                      {"★".repeat(c.rating.stars)}
                      {c.rating.comment ? ` · “${c.rating.comment}”` : ""}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 gap-2">
                  <Link href={`/dashboard/orders?order=${encodeURIComponent(c.id)}`} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5">
                    Захиалга
                  </Link>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpening({ orderId: shortNo(c.id), kind: c.reason });
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="rounded-lg bg-[#0F2A4A] px-3 py-1.5 font-semibold text-white"
                    >
                      Маргаан нээх
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mb-3 flex flex-wrap gap-1" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => {
              setTab(t);
              setSelected(null);
              setRows(null);
            }}
            className={`rounded-lg border px-3 py-1.5 text-sm ${
              tab === t ? "border-[#0F2A4A] bg-[#0F2A4A] font-semibold text-white" : "border-gray-300 bg-white text-slate-700"
            }`}
          >
            {t === "ALL" ? "Бүгд" : (labels.statuses[t] ?? t)}
            {t !== "ALL" && counts[t] !== undefined ? ` · ${counts[t]}` : ""}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          {!rows ? (
            <p className="text-sm text-slate-500">Ачаалж байна…</p>
          ) : rows.length === 0 ? (
            <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-slate-600">Маргаан алга.</p>
          ) : (
            <ul className="space-y-2">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(r.id)}
                    className={`w-full rounded-xl border bg-white p-3 text-left text-sm hover:border-[#0F2A4A]/40 ${
                      selected === r.id ? "border-[#0F2A4A] ring-1 ring-[#0F2A4A]" : "border-gray-200"
                    }`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-gray-900">
                        №{shortNo(r.order.id)} · {labels.kinds[r.kind] ?? r.kind}
                      </span>
                      <Chip status={r.status} labels={labels} />
                    </span>
                    <span className="mt-0.5 block text-slate-600">
                      {labels.parties[r.raisedBy] ?? r.raisedBy} · {r.order.patientName} · {r.order.nurse?.name ?? "сувилагчгүй"}
                    </span>
                    <span className="mt-1 line-clamp-2 block break-words text-slate-800">{r.description}</span>
                    <span className="mt-1 block text-xs text-slate-500">
                      {formatUb(r.createdAt)} · {r.openedBy ?? "—"}
                      {r.notes > 0 ? ` · ${r.notes} тэмдэглэл` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {next && (
            <button type="button" onClick={() => void loadMore()} className="mt-3 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm">
              Цааш харах
            </button>
          )}
        </div>
        <div className="min-w-0">
          {selected ? (
            <DisputeDetail
              key={selected}
              id={selected}
              labels={labels}
              canManage={canManage}
              canRefund={canRefund}
              onChanged={reload}
              onClose={() => setSelected(null)}
            />
          ) : (
            rows &&
            rows.length > 0 && (
              <p className="hidden rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-slate-500 xl:block">
                Дэлгэрэнгүйг харахын тулд маргаан сонгоно уу
              </p>
            )
          )}
        </div>
      </div>
    </div>
  );
}
