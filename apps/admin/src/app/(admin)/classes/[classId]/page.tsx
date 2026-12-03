"use client";

import { ArrowLeft, Loader2, Pencil, Plus, Search, Trash2, UserPlus } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { AdminModal } from "@/components/AdminModal";
import { ClassPlanAssignModal } from "@/components/ClassPlanAssignModal";
import { useAdmin, useAdminSubject } from "@/components/AdminShell";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api";
import type {
  AdminClassDetail,
  AdminClassMember,
  StudentList,
  StudentListItem,
} from "@/lib/types";

export default function ClassDetailPage() {
  const params = useParams<{ classId: string }>();
  const admin = useAdmin();
  const { subjectId } = useAdminSubject();
  const canEdit = Boolean(admin?.can_edit_content);
  const [detail, setDetail] = useState<AdminClassDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [studentQuery, setStudentQuery] = useState("");
  const [studentResults, setStudentResults] = useState<StudentListItem[]>([]);
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);

  useEffect(() => {
    void load();
  }, [params.classId, subjectId]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const value = await apiGet<AdminClassDetail>(
        `/classes/${encodeURIComponent(params.classId)}?subject=${encodeURIComponent(subjectId)}`,
      );
      setDetail(value);
      setName(value.name);
      setNote(value.note || "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "班级加载失败");
    } finally {
      setLoading(false);
    }
  }

  async function saveClass(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiPatch(
        `/classes/${encodeURIComponent(detail.id)}?subject=${encodeURIComponent(subjectId)}`,
        { name, note },
      );
      setEditOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function searchStudents(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setSearching(true);
    setError(null);
    try {
      const value = await apiGet<StudentList>(
        `/students?q=${encodeURIComponent(studentQuery.trim())}&limit=30&offset=0`,
      );
      setStudentResults(value.students);
    } catch (e) {
      setError(e instanceof Error ? e.message : "学生搜索失败");
    } finally {
      setSearching(false);
    }
  }

  async function addStudents() {
    if (!detail || selectedStudents.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const result = await apiPost<{ added: string[]; skipped: Array<{ user_id: string; reason: string }> }>(
        `/classes/${encodeURIComponent(detail.id)}/students?subject=${encodeURIComponent(subjectId)}`,
        { student_ids: selectedStudents },
      );
      setAddOpen(false);
      setSelectedStudents([]);
      setStudentQuery("");
      setStudentResults([]);
      setNotice(`已加入 ${result.added.length} 名学生${result.skipped.length ? `，跳过 ${result.skipped.length} 名` : ""}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "加入学生失败");
    } finally {
      setSaving(false);
    }
  }

  async function removeStudent(member: AdminClassMember) {
    if (!detail) return;
    if (!window.confirm(`将 ${member.nickname || member.email_masked || member.id} 移出班级？移出后该学生立即看不到班级计划，进度会保留。`)) {
      return;
    }
    setError(null);
    try {
      await apiDelete(
        `/classes/${encodeURIComponent(detail.id)}/students/${encodeURIComponent(member.id)}?subject=${encodeURIComponent(subjectId)}`,
      );
      setNotice("已移出班级");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "移出失败");
    }
  }

  async function cancelPlan(assignmentId: string) {
    if (!detail) return;
    if (!window.confirm("取消这个班级计划？所有学生将立即看不到该计划，进度保留在历史中。")) return;
    setError(null);
    try {
      await apiPost(
        `/classes/${encodeURIComponent(detail.id)}/plan-assignments/${encodeURIComponent(assignmentId)}/cancel?subject=${encodeURIComponent(subjectId)}`,
      );
      setNotice("班级计划已取消");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "取消失败");
    }
  }

  if (loading) {
    return (
      <div className="grid place-items-center py-24">
        <Loader2 size={24} className="animate-spin text-[var(--primary)]" />
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="rounded-xl border border-[#f6d5d2] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
        {error || "班级不存在"}
      </div>
    );
  }

  const existingIds = new Set(detail.students.map((item) => item.id));

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link href="/classes" className="a-btn a-btn-sm">
          <ArrowLeft size={14} /> 返回班级列表
        </Link>
        {canEdit && (
          <button className="a-btn a-btn-sm" onClick={() => setEditOpen(true)}>
            <Pencil size={13} /> 编辑班级
          </button>
        )}
      </div>

      <div className="a-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-semibold">{detail.name}</h1>
            <div className="mt-1 text-[12px] text-[var(--muted)]">
              {detail.students.length} 名学生 · {detail.plan_assignments.filter((item) => item.status === "active").length} 个有效计划
              {detail.note ? ` · ${detail.note}` : ""}
            </div>
          </div>
          <span className="a-badge">{detail.status === "active" ? "使用中" : "已归档"}</span>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-xl border border-[#f6d5d2] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="mt-3 rounded-xl border border-[#cfe8d8] bg-[#effaf3] px-3 py-2 text-[12px] text-[#247a4a]">
          {notice}
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.3fr]">
        <div className="a-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
            <div className="text-[13px] font-semibold">学生</div>
            {canEdit && detail.status === "active" && (
              <button
                className="a-btn a-btn-sm a-btn-primary"
                onClick={() => {
                  setAddOpen(true);
                  setStudentQuery("");
                  setStudentResults([]);
                  setSelectedStudents([]);
                }}
              >
                <UserPlus size={13} /> 加入学生
              </button>
            )}
          </div>
          {detail.students.length === 0 ? (
            <div className="py-12 text-center text-[12px] text-[var(--faint)]">
              还没有学生
            </div>
          ) : (
            <div className="divide-y divide-[var(--line)]">
              {detail.students.map((student) => (
                <div key={student.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px]">
                      {student.nickname || student.email_masked || student.phone_masked || student.id}
                    </div>
                    <div className="text-[10.5px] text-[var(--faint)]">
                      {student.email_masked || student.phone_masked || "未绑定邮箱"}
                    </div>
                  </div>
                  {canEdit && (
                    <button
                      className="a-btn a-btn-sm"
                      title="移出班级"
                      onClick={() => void removeStudent(student)}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="a-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
            <div className="text-[13px] font-semibold">班级学习计划</div>
            {canEdit && detail.status === "active" && (
              <button className="a-btn a-btn-sm a-btn-primary" onClick={() => setAssignOpen(true)}>
                <Plus size={13} /> 分配计划
              </button>
            )}
          </div>
          {detail.plan_assignments.length === 0 ? (
            <div className="py-12 text-center text-[12px] text-[var(--faint)]">
              还没有分配学习计划
            </div>
          ) : (
            <div className="divide-y divide-[var(--line)]">
              {detail.plan_assignments.map((item) => {
                const progress = item.total_items
                  ? Math.round((item.completed_items / item.total_items) * 100)
                  : 0;
                return (
                  <div key={item.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full color-${item.plan_color} bg-[var(--primary)]`} />
                        <Link
                          href={`/study-plans/${item.plan_id}`}
                          className="text-[12.5px] font-medium hover:text-[var(--primary)]"
                        >
                          {item.plan_title}
                        </Link>
                        <span className="a-badge">{item.status === "active" ? "进行中" : "已取消"}</span>
                      </div>
                      {canEdit && item.status === "active" && (
                        <button className="a-btn a-btn-sm" onClick={() => void cancelPlan(item.id)}>
                          取消
                        </button>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--muted)]">
                      {item.start_date} 至 {item.end_date} · 选中 {item.study_dates.length} 天 · {item.student_count} 名学生
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--line)]">
                      <div className="h-full rounded-full bg-[var(--primary)]" style={{ width: `${progress}%` }} />
                    </div>
                    <div className="mt-1 text-[10.5px] text-[var(--faint)]">
                      完成 {item.completed_items}/{item.total_items} 项 · {item.completed_students}/{item.student_count} 名学生完成
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <AdminModal open={editOpen} onClose={() => setEditOpen(false)} title="编辑班级">
        <form className="space-y-4" onSubmit={saveClass}>
          <label className="block text-[12px] font-medium">
            班级名称
            <input
              className="a-input mt-1.5"
              value={name}
              maxLength={200}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="block text-[12px] font-medium">
            备注
            <textarea
              className="a-input mt-1.5 min-h-[90px]"
              value={note}
              maxLength={5000}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="a-btn" onClick={() => setEditOpen(false)} disabled={saving}>
              取消
            </button>
            <button className="a-btn a-btn-primary" disabled={saving}>
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </AdminModal>

      <AdminModal open={addOpen} onClose={() => setAddOpen(false)} title="加入学生" wide>
        <div className="space-y-3">
          <form className="flex gap-2" onSubmit={(event) => void searchStudents(event)}>
            <div className="relative flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--faint)]" />
              <input
                className="a-input pl-9"
                value={studentQuery}
                onChange={(event) => setStudentQuery(event.target.value)}
                placeholder="搜索邮箱、手机号或昵称"
              />
            </div>
            <button className="a-btn" disabled={searching}>
              {searching ? <Loader2 size={14} className="animate-spin" /> : "搜索"}
            </button>
          </form>
          <div className="max-h-[320px] overflow-y-auto rounded-xl border border-[var(--line)]">
            {studentResults.length === 0 ? (
              <div className="py-10 text-center text-[12px] text-[var(--faint)]">
                {searching ? "搜索中…" : "输入关键词搜索学生"}
              </div>
            ) : (
              studentResults.map((student) => {
                const already = existingIds.has(student.id);
                const checked = selectedStudents.includes(student.id);
                return (
                  <label
                    key={student.id}
                    className={`flex items-center gap-3 border-b border-[var(--line)] px-3 py-2.5 text-[12px] last:border-b-0 ${
                      already ? "opacity-50" : "cursor-pointer"
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={already}
                      checked={checked}
                      onChange={() =>
                        setSelectedStudents((prev) =>
                          checked ? prev.filter((id) => id !== student.id) : [...prev, student.id],
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {student.nickname || student.email_masked || student.phone_masked || student.id}
                    </span>
                    <span className="text-[10.5px] text-[var(--faint)]">
                      {already ? "已在班级" : student.email_masked || ""}
                    </span>
                  </label>
                );
              })
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] text-[var(--muted)]">
              已选 {selectedStudents.length} 人
            </span>
            <div className="flex gap-2">
              <button type="button" className="a-btn" onClick={() => setAddOpen(false)} disabled={saving}>
                取消
              </button>
              <button
                type="button"
                className="a-btn a-btn-primary"
                disabled={saving || selectedStudents.length === 0}
                onClick={() => void addStudents()}
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : null}
                {saving ? "加入中…" : "加入班级"}
              </button>
            </div>
          </div>
        </div>
      </AdminModal>

      <ClassPlanAssignModal
        open={assignOpen}
        classId={detail.id}
        subjectId={subjectId}
        onClose={() => setAssignOpen(false)}
        onAssigned={() => void load()}
      />
    </div>
  );
}
