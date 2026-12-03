"use client";

import { ChevronLeft, ChevronRight, Loader2, Plus, Search, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { AdminModal } from "@/components/AdminModal";
import { useAdmin, useAdminSubject } from "@/components/AdminShell";
import { apiGet, apiPost } from "@/lib/api";
import type { AdminClassList } from "@/lib/types";

const LIMIT = 50;

export default function ClassesPage() {
  const admin = useAdmin();
  const { subjectId } = useAdminSubject();
  const canEdit = Boolean(admin?.can_edit_content);
  const [data, setData] = useState<AdminClassList | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({
      subject: subjectId,
      status: "all",
      limit: String(LIMIT),
      offset: String(offset),
    });
    if (search) params.set("q", search);
    apiGet<AdminClassList>(`/classes?${params.toString()}`)
      .then((value) => {
        if (!alive) return;
        setData(value);
        setError(null);
      })
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [subjectId, search, offset]);

  async function createClass(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiPost("/classes", { subject_id: subjectId, name, note });
      setCreateOpen(false);
      setName("");
      setNote("");
      setOffset(0);
      const params = new URLSearchParams({
        subject: subjectId,
        status: "all",
        limit: String(LIMIT),
        offset: "0",
      });
      setData(await apiGet<AdminClassList>(`/classes?${params.toString()}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "创建班级失败");
    } finally {
      setSaving(false);
    }
  }

  const page = Math.floor(offset / LIMIT) + 1;
  const pages = Math.max(1, Math.ceil((data?.total || 0) / LIMIT));

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-[0.14em] text-[var(--faint)]">
            Classes
          </div>
          <h1 className="mt-1 text-[27px] font-semibold tracking-[-0.03em]">班级</h1>
          <p className="mt-1 text-[12.5px] text-[var(--muted)]">
            班级是学习计划的分配单位。学生加入班级后自动获得班级计划，移出后立即不可见。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="a-badge">
            <Users size={13} /> {data?.total || 0} 个班级
          </span>
          {canEdit && (
            <button className="a-btn a-btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={14} /> 新建班级
            </button>
          )}
        </div>
      </div>

      <form
        className="mb-4 flex max-w-xl gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
          setSearch(query.trim());
        }}
      >
        <div className="relative flex-1">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--faint)]"
          />
          <input
            className="a-input pl-9"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索班级名称"
          />
        </div>
        <button className="a-btn">搜索</button>
      </form>

      {error && (
        <div className="mb-3 rounded-xl border border-[#f6d5d2] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
          {error}
        </div>
      )}

      <div className="a-card overflow-hidden">
        {loading ? (
          <div className="grid place-items-center py-20">
            <Loader2 size={22} className="animate-spin text-[var(--primary)]" />
          </div>
        ) : data && data.classes.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="a-table min-w-[880px]">
              <thead>
                <tr>
                  <th>班级</th>
                  <th>学生</th>
                  <th>有效计划</th>
                  <th>状态</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.classes.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link
                        href={`/classes/${item.id}`}
                        className="font-medium text-[var(--ink)] hover:text-[var(--primary)]"
                      >
                        {item.name}
                      </Link>
                      {item.note && (
                        <div className="mt-0.5 max-w-[360px] truncate text-[11px] text-[var(--faint)]">
                          {item.note}
                        </div>
                      )}
                    </td>
                    <td>{item.student_count}</td>
                    <td>{item.plan_count}</td>
                    <td>
                      <span className="a-badge">
                        {item.status === "active" ? "使用中" : "已归档"}
                      </span>
                    </td>
                    <td className="text-right">
                      <Link href={`/classes/${item.id}`} className="a-btn a-btn-sm">
                        管理
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-16 text-center text-[12px] text-[var(--faint)]">
            还没有班级，点击右上角新建。
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] px-5 py-3 text-[11.5px] text-[var(--muted)]">
          <span>
            共 {data?.total || 0} 个 · 第 {page} / {pages} 页
          </span>
          <div className="flex gap-2">
            <button
              className="a-btn a-btn-sm"
              disabled={loading || offset === 0}
              onClick={() => setOffset(Math.max(0, offset - LIMIT))}
            >
              <ChevronLeft size={14} /> 上一页
            </button>
            <button
              className="a-btn a-btn-sm"
              disabled={loading || offset + LIMIT >= (data?.total || 0)}
              onClick={() => setOffset(offset + LIMIT)}
            >
              下一页 <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      <AdminModal open={createOpen} onClose={() => setCreateOpen(false)} title="新建班级">
        <form className="space-y-4" onSubmit={createClass}>
          <label className="block text-[12px] font-medium">
            班级名称
            <input
              className="a-input mt-1.5"
              value={name}
              maxLength={200}
              required
              placeholder="例如：2027 春季 AP 心理学 A 班"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="block text-[12px] font-medium">
            备注
            <textarea
              className="a-input mt-1.5 min-h-[90px]"
              value={note}
              maxLength={5000}
              placeholder="仅管理员可见"
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="a-btn"
              onClick={() => setCreateOpen(false)}
              disabled={saving}
            >
              取消
            </button>
            <button className="a-btn a-btn-primary" disabled={saving}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              {saving ? "创建中…" : "创建班级"}
            </button>
          </div>
        </form>
      </AdminModal>
    </div>
  );
}
