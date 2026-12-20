"use client";

/**
 * studio-pages.tsx
 * Admin Studio — New page implementations using StudioLayout + live API data.
 * All 15 pages: Overview, Catalog, New Game, Edit Game, Preview, Revisions,
 *   Import, Upload/Redirect, Categories, Tags, Collections, Media, Analytics,
 *   Audit Log, Settings.
 */

import type React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BarChart2,
  CheckCircle2,
  ChevronRight,
  Edit3,
  Eye,
  FileCode2,
  FolderPlus,
  Gamepad2,
  Globe2,
  HardDrive,
  Heart,
  Image as ImageIcon,
  Info,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  Video,
  XCircle,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { adminRoutes } from "@/lib/admin-routes";
import { adminMutationHeaders, ApiError, apiRequest } from "@/lib/api";
import { getGameCoverPath } from "@/lib/game-media";
import { formatDisplayDate } from "@/lib/localization";
import type { AdminIdentity, Locale } from "@/lib/types";
import { useLocale } from "./locale-provider";
import { EmptyState } from "./ui-primitives";
import {
  formatBytes,
  GamePreview,
  LoadingSkeleton,
  ErrorState,
  PageHeader,
  StatCard,
  StatusBadge,
  StudioLayout,
  ToastNotification,
  UploadDropzone,
  useToastState,
  ValidationSummary,
} from "./studio-ui";

type ValidationReport = {
  valid: boolean;
  errors: string[];
  warnings: string[];
};

// ─────────────────────────────────────────────
// Shared types
// ─────────────────────────────────────────────

type AdminSession = { admin: AdminIdentity };

type AdminGame = {
  id: string;
  slug: string;
  title: Partial<Record<Locale, string>>;
  shortDescription?: Partial<Record<Locale, string>>;
  description?: Partial<Record<Locale, string>>;
  instructions?: Partial<Record<Locale, string>>;
  status: "draft" | "published" | "unpublished" | "archived";
  categoryId: string;
  categorySlug?: string;
  categoryName?: Partial<Record<Locale, string>>;
  packageType?: "single_html" | "zip_bundle";
  entryPath?: string;
  thumbnailPath?: string;
  previewVideoPath?: string | null;
  featured?: boolean;
  tags?: string[];
  updatedAt: string;
  validatedAt: string | null;
};

type AdminCategory = {
  id: string;
  slug: string;
  name: Partial<Record<Locale, string>>;
  isActive?: boolean;
  gameCount?: number;
};

type AdminTag = {
  id: string;
  slug: string;
  label: Partial<Record<Locale, string>>;
  gameCount?: number;
};

type AdminCollection = {
  id: string;
  slug: string;
  title: Partial<Record<Locale, string>>;
  type: "manual" | "rule";
  ruleTagSlug?: string | null;
  isActive: boolean;
  manualMemberCount: number;
};

type AuditEvent = {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  adminEmail: string | null;
  adminDisplayName: string | null;
};

// ─────────────────────────────────────────────
// StudioGuard — session check that renders StudioLayout
// ─────────────────────────────────────────────

export function StudioGuard({ children }: { children: (identity: AdminIdentity) => React.ReactNode }) {
  const router = useRouter();
  const { t } = useLocale();
  const [identity, setIdentity] = useState<AdminIdentity | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<AdminSession>("/admin/session")
      .then((res) => { if (active) setIdentity(res.admin); })
      .catch(() => {
        if (active) {
          setError(true);
          router.replace(adminRoutes.login());
        }
      });
    return () => { active = false; };
  }, [router]);

  if (!identity) {
    return (
      <StudioLayout>
        <div className="flex min-h-[60vh] items-center justify-center">
          <EmptyState role={error ? "alert" : "status"} message={error ? t("unauthorized") : t("loading")} />
        </div>
      </StudioLayout>
    );
  }
  return <StudioLayout admin={identity}>{children(identity)}</StudioLayout>;
}

// ─────────────────────────────────────────────
// OVERVIEW PAGE
// ─────────────────────────────────────────────

type OverviewData = {
  counts: {
    total: number;
    published: number;
    draft: number;
    unpublished: number;
    archived: number;
  };
  storage: {
    assetCount: number;
    totalCompressedBytes: number;
    totalExpandedBytes: number;
  };
  recentUploads: Array<{
    id: string;
    gameId: string;
    gameSlug: string;
    gameTitle: Partial<Record<Locale, string>>;
    createdAt: string;
    packageType: string;
  }>;
  recentlyModifiedGames: Array<{
    id: string;
    slug: string;
    title: Partial<Record<Locale, string>>;
    updatedAt: string;
    status: string;
  }>;
  latestAuditEvents: AuditEvent[];
  categoryDistribution: Array<{ slug: string; name: Partial<Record<Locale, string>>; count: number }>;
};

export function AdminOverviewPage() {
  return <StudioGuard>{() => <OverviewContent />}</StudioGuard>;
}

function OverviewContent() {
  const { locale, t } = useLocale();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<OverviewData>("/admin/overview")
      .then((d) => { if (active) { setData(d); setLoading(false); } })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, []);

  if (loading) return <LoadingSkeleton />;
  if (error || !data) return <ErrorState message={t("loadError")} onRetry={() => { setError(false); setLoading(true); apiRequest<OverviewData>("/admin/overview").then(setData).catch(() => setError(true)).finally(() => setLoading(false)); }} />;

  const storageBytes = data.storage?.totalExpandedBytes ?? 0;
  const recentUploads = data.recentUploads ?? [];
  const recentlyModifiedGames = data.recentlyModifiedGames ?? [];
  const latestAuditEvents = data.latestAuditEvents ?? [];
  const categoryDistribution = data.categoryDistribution ?? [];

  return (
    <div className="space-y-8">
      <PageHeader
        title={t("navOverview")}
        breadcrumbs={[{ label: t("brand"), href: "/" }, { label: t("navOverview") }]}
        actions={
          <div className="flex items-center gap-2">
            <Link href={adminRoutes.newGame()} className="inline-flex items-center gap-2 rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25">
              <Plus size={14} /> {t("navAddNewGame")}
            </Link>
            <Link href={adminRoutes.bulkImport()} className="inline-flex items-center gap-2 rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm font-semibold text-slate-200 hover:border-violet-400">
              <Upload size={14} /> {t("navBulkImport")}
            </Link>
          </div>
        }
      />

      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Total Games" value={data.counts.total} accent="slate" icon={<Gamepad2 size={18} />} />
        <StatCard label="Published" value={data.counts.published} accent="emerald" icon={<CheckCircle2 size={18} />} />
        <StatCard label="Draft" value={data.counts.draft} accent="violet" icon={<Edit3 size={18} />} />
        <StatCard label="Unpublished" value={data.counts.unpublished} accent="amber" icon={<XCircle size={18} />} />
        <StatCard label="Archived" value={data.counts.archived} accent="slate" icon={<Archive size={18} />} />
        <StatCard label={t("totalStorageUsage")} value={formatBytes(storageBytes)} accent="sky" icon={<HardDrive size={18} />} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Recent Uploads */}
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Upload size={15} className="text-violet-400" /> {t("recentUploads")}
          </h2>
          {recentUploads.length === 0 ? (
            <p className="text-sm text-slate-500">{t("noRecordedData")}</p>
          ) : (
            <ul className="space-y-2">
              {recentUploads.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-[#1a1e30]">
                  <div>
                    <p className="text-sm font-medium text-white">{g.gameTitle?.[locale] ?? g.gameTitle?.en ?? g.gameSlug}</p>
                    <p className="text-xs text-slate-500">{g.gameSlug} · {g.packageType}</p>
                  </div>
                  <span className="text-xs text-slate-500">{formatDisplayDate(g.createdAt, locale)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Recently Modified */}
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
            <RefreshCw size={15} className="text-sky-400" /> {t("recentlyModified")}
          </h2>
          {recentlyModifiedGames.length === 0 ? (
            <p className="text-sm text-slate-500">{t("noRecordedData")}</p>
          ) : (
            <ul className="space-y-2">
              {recentlyModifiedGames.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 hover:bg-[#1a1e30]">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={g.status as AdminGame["status"]} />
                    <p className="text-sm font-medium text-white">{g.title?.[locale] ?? g.title?.en ?? g.slug}</p>
                  </div>
                  <Link href={adminRoutes.editGame(g.id)} className="rounded-lg p-1.5 text-slate-400 hover:text-violet-300"><Edit3 size={13} /></Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Latest Audit Events */}
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Shield size={15} className="text-amber-400" /> {t("latestAdminActivity")}
          </h2>
          {latestAuditEvents.length === 0 ? (
            <p className="text-sm text-slate-500">{t("noRecordedData")}</p>
          ) : (
            <ul className="space-y-1.5">
              {latestAuditEvents.slice(0, 8).map((ev) => (
                <li key={ev.id} className="flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs hover:bg-[#1a1e30]">
                  <code className="text-violet-300">{ev.action}</code>
                  <span className="text-slate-400">on {ev.targetType}</span>
                  <span className="ml-auto text-slate-500">{ev.adminDisplayName ?? ev.adminEmail ?? "—"}</span>
                </li>
              ))}
            </ul>
          )}
          <Link href={adminRoutes.auditLog()} className="mt-3 flex items-center gap-1 text-xs text-slate-500 hover:text-violet-300">
            {t("navAuditLog")} <ChevronRight size={12} />
          </Link>
        </div>

        {/* Category Distribution */}
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Layers size={15} className="text-emerald-400" /> Category Distribution
          </h2>
          {categoryDistribution.length === 0 ? (
            <p className="text-sm text-slate-500">{t("noRecordedData")}</p>
          ) : (
            <ul className="space-y-2">
              {categoryDistribution.map((cat) => (
                <li key={cat.slug} className="flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 hover:bg-[#1a1e30]">
                  <span className="text-sm text-slate-200">{cat.name?.[locale] ?? cat.name?.en ?? cat.slug}</span>
                  <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-semibold text-violet-300">{cat.count}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// CATALOG PAGE
// ─────────────────────────────────────────────

type AdminGamesResponse = { games: AdminGame[]; total: number };

export function AdminCatalogPage() {
  return <StudioGuard>{() => <CatalogContent />}</StudioGuard>;
}

function CatalogContent() {
  const { locale, t } = useLocale();
  const [games, setGames] = useState<AdminGame[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const { toasts, pushToast, dismissToast } = useToastState();
  const pageSize = 25;

  function load() {
    setLoading(true);
    const params = new URLSearchParams({ limit: String(pageSize), page: String(page) });
    if (q) params.set("q", q);
    if (statusFilter) params.set("status", statusFilter);
    apiRequest<AdminGamesResponse>(`/admin/games?${params}`)
      .then((r) => { setGames(r.games); setTotal(r.total ?? r.games.length); setLoading(false); })
      .catch(() => { setError(true); setLoading(false); });
  }

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ limit: String(pageSize), page: String(page) });
    if (q) params.set("q", q);
    if (statusFilter) params.set("status", statusFilter);
    apiRequest<AdminGamesResponse>(`/admin/games?${params}`)
      .then((r) => { if (active) { setGames(r.games); setTotal(r.total ?? r.games.length); setLoading(false); } })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, [q, statusFilter, page]);

  async function changeStatus(id: string, action: "validate" | "publish" | "unpublish" | "archive") {
    try {
      if (action === "archive") {
        await apiRequest(`/admin/games/${id}/status`, {
          method: "PATCH",
          headers: adminMutationHeaders(),
          body: JSON.stringify({ status: "archived" }),
        });
        pushToast("success", "Game archived.");
      } else {
        await apiRequest(`/admin/games/${id}/${action}`, {
          method: "POST",
          headers: adminMutationHeaders(),
        });
        pushToast("success", action === "validate" ? "Game validated." : `Game ${action}ed.`);
      }
      load();
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Action failed.");
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader
        title={t("navCatalog")}
        breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navCatalog") }]}
        actions={
          <Link href={adminRoutes.newGame()} className="inline-flex items-center gap-2 rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25">
            <Plus size={14} /> {t("navAddNewGame")}
          </Link>
        }
      />

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            className="rounded-xl border border-[#2d324d] bg-[#171a2b] pl-9 pr-4 py-2 text-sm text-slate-200 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            placeholder="Search games…"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
          />
        </div>
        <select
          className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-2 text-sm text-slate-200 focus:border-violet-400 focus:outline-none"
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
        >
          <option value="">All statuses</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
          <option value="unpublished">Unpublished</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      {loading ? <LoadingSkeleton /> : error ? <ErrorState message={t("loadError")} onRetry={load} /> : (
        <>
          <div className="overflow-hidden rounded-2xl border border-[#262a42]">
            <table className="w-full text-sm">
              <thead className="bg-[#131627] text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">Title / Slug</th>
                  <th className="px-4 py-3 text-left font-semibold">Status</th>
                  <th className="px-4 py-3 text-left font-semibold hidden sm:table-cell">Type</th>
                  <th className="px-4 py-3 text-left font-semibold hidden md:table-cell">Updated</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2238]">
                {games.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">{t("noRecordedData")}</td></tr>
                )}
                {games.map((g) => (
                  <tr key={g.id} className="bg-[#10121f] hover:bg-[#131627]">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{g.title?.[locale] ?? g.title?.en ?? g.slug}</div>
                      <div className="text-xs text-slate-500">{g.slug}</div>
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={g.status} /></td>
                    <td className="px-4 py-3 hidden sm:table-cell text-slate-400">{g.packageType ?? "—"}</td>
                    <td className="px-4 py-3 hidden md:table-cell text-slate-400 text-xs">{formatDisplayDate(g.updatedAt, locale)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Link href={adminRoutes.previewGame(g.id)} className="rounded-lg p-1.5 text-slate-400 hover:text-violet-300" title="Preview"><Eye size={14} /></Link>
                        <Link href={adminRoutes.editGame(g.id)} className="rounded-lg p-1.5 text-slate-400 hover:text-violet-300" title="Edit"><Edit3 size={14} /></Link>
                        {(g.status === "draft" || g.status === "unpublished") && !g.validatedAt && (
                          <button type="button" onClick={() => void changeStatus(g.id, "validate")} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-sky-300 border border-sky-500/30 hover:bg-sky-500/15" title="Validate">Validate</button>
                        )}
                        {(g.status === "draft" || g.status === "unpublished") && (
                          <button
                            type="button"
                            disabled={!g.validatedAt}
                            onClick={() => void changeStatus(g.id, "publish")}
                            className="rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/15 disabled:opacity-40"
                            title={g.validatedAt ? "Publish" : "Validate before publishing"}
                          >
                            Publish
                          </button>
                        )}
                        {g.status === "published" && (
                          <button type="button" onClick={() => void changeStatus(g.id, "unpublish")} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-amber-300 border border-amber-500/30 hover:bg-amber-500/15" title="Unpublish">Unpublish</button>
                        )}
                        {(g.status === "draft" || g.status === "unpublished") && (
                          <button type="button" onClick={() => void changeStatus(g.id, "archive")} className="rounded-lg p-1.5 text-slate-500 hover:text-rose-400" title="Archive"><Archive size={14} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Pagination */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-slate-500">{total} games total</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40 hover:border-violet-400">Previous</button>
              <span className="text-sm text-slate-400">{page} / {totalPages}</span>
              <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40 hover:border-violet-400">Next</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// NEW GAME / UPLOAD WIZARD PAGE
// ─────────────────────────────────────────────

type UploadMethod = "single_html" | "zip_package" | "game_files";

type ZipCandidate = {
  rootPath: string;
  entryHtml: string;
  fileCount: number;
  suggestedSlug?: string;
  suggestedTitle?: string;
  hasThumbnail?: boolean;
  hasManifest?: boolean;
};

type ZipInspection = {
  candidates: ZipCandidate[];
  totalEntries: number;
};

export function AdminNewGamePage() {
  return <StudioGuard>{() => <NewGameContent />}</StudioGuard>;
}

function NewGameContent() {
  const { t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();

  const [method, setMethod] = useState<UploadMethod | null>(null);
  const [step, setStep] = useState<"method" | "upload" | "meta" | "done">("method");
  const [file, setFile] = useState<File | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [zipInspection, setZipInspection] = useState<ZipInspection | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<ZipCandidate | null>(null);
  const [inspecting, setInspecting] = useState(false);

  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [titleEn, setTitleEn] = useState("");
  const [titleBn, setTitleBn] = useState("");
  const [slug, setSlug] = useState("");
  const [shortEn, setShortEn] = useState("");
  const [shortBn, setShortBn] = useState("");
  const [descEn, setDescEn] = useState("");
  const [descBn, setDescBn] = useState("");
  const [instrEn, setInstrEn] = useState("");
  const [instrBn, setInstrBn] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [tags, setTags] = useState("");
  const [validationReport, setValidationReport] = useState<ValidationReport | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [slugError, setSlugError] = useState("");
  const [busy, setBusy] = useState(false);
  const [gameId, setGameId] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ categories: AdminCategory[] }>("/admin/categories")
      .then((r) => { setCategories(r.categories); if (r.categories[0]) setCategoryId(r.categories[0].id); })
      .catch(() => {});
  }, []);

  function slugify(v: string) {
    return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  }

  function applySuggestedMetadata(titleCandidate: string, slugCandidate?: string) {
    const cleanTitle = titleCandidate.trim() || "Untitled Game";
    const cleanSlug = slugCandidate ? slugify(slugCandidate) : slugify(cleanTitle);
    setTitleEn(cleanTitle);
    setSlug(cleanSlug || "untitled-game");
    setShortEn((prev) => prev || `${cleanTitle} HTML5 browser game.`);
    setDescEn((prev) => prev || `Play ${cleanTitle} directly in your browser.`);
  }

  async function handleFileSelect(files: FileList) {
    const f = files[0];
    if (!f) return;
    setFile(f);
    setSelectedFiles(Array.from(files));
    setValidationReport(null);
    setUploadError("");

    if (method === "zip_package") {
      setInspecting(true);
      try {
        const buf = await f.arrayBuffer();
        const res = await apiRequest<ZipInspection>("/admin/uploads/inspect", {
          method: "POST",
          headers: { ...adminMutationHeaders(), "content-type": "application/octet-stream" },
          body: buf,
        });
        setZipInspection(res);
        if (res.candidates[0]) {
          const c = res.candidates[0];
          setSelectedCandidate(c);
          applySuggestedMetadata(c.suggestedTitle || f.name.replace(/\.zip$/i, ""), c.suggestedSlug);
        } else {
          setSelectedCandidate(null);
          applySuggestedMetadata(f.name.replace(/\.zip$/i, "").replace(/[-_]+/g, " "));
        }
        if (res.candidates.length > 1) {
          return;
        }
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : "ZIP inspection failed — check the file format.";
        setFile(null);
        setZipInspection(null);
        setSelectedCandidate(null);
        setUploadError(msg);
        pushToast("error", msg);
        return;
      } finally {
        setInspecting(false);
      }
    } else if (method === "game_files") {
      const firstRel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      const folderName = firstRel.includes("/") ? firstRel.split("/")[0]! : f.name.replace(/\.[^.]+$/, "");
      if (folderName) {
        applySuggestedMetadata(folderName.replace(/[-_]+/g, " "), folderName);
      }
    } else if (method === "single_html") {
      const base = f.name.replace(/\.html?$/i, "").replace(/[-_]+/g, " ");
      const formatted = base.replace(/\b\w/g, (ch) => ch.toUpperCase());
      applySuggestedMetadata(formatted, base);
    }
    setStep("meta");
  }

  function toBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file || !method || !categoryId) return;
    setBusy(true);
    setValidationReport(null);
    setUploadError("");
    setSlugError("");
    const parsedTags = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    const packageType = method === "single_html" ? "single_html" : "zip_bundle";
    const metadataPayload = {
      slug: slug.trim(),
      title: { en: titleEn.trim(), bn: titleBn.trim() || undefined },
      shortDescription: { en: shortEn.trim(), bn: shortBn.trim() || undefined },
      description: { en: descEn.trim(), bn: descBn.trim() || undefined },
      instructions: { en: instrEn.trim() || undefined, bn: instrBn.trim() || undefined },
      categoryId,
      tags: parsedTags,
      packageType,
    };

    try {
      // Step 1: Create draft record (or reuse/update if retrying after an asset error)
      let id = gameId;
      if (!id) {
        const createRes = await apiRequest<{ id: string; status: string }>("/admin/games", {
          method: "POST",
          headers: adminMutationHeaders(),
          body: JSON.stringify({
            ...metadataPayload,
            entryPath: "/games/meteor-dash/index.html",
          }),
        });
        id = createRes.id;
        setGameId(id);
      } else {
        await apiRequest(`/admin/games/${id}`, {
          method: "PATCH",
          headers: adminMutationHeaders(),
          body: JSON.stringify({
            ...metadataPayload,
            entryPath: "/games/meteor-dash/index.html",
          }),
        });
      }

      // Step 2: Upload & validate staged asset
      let stagedEntryPath = "";
      if (method === "single_html") {
        const buf = await file.arrayBuffer();
        const headers = new Headers(adminMutationHeaders());
        headers.set("content-type", "text/html");
        const uploadRes = await fetch(`/api/v1/admin/games/${id}/assets/single`, {
          method: "POST",
          headers,
          credentials: "same-origin",
          body: buf,
        });
        const uploadBody = (await uploadRes.json().catch(() => ({}))) as {
          entryPath?: string;
          message?: string;
          validationReport?: ValidationReport;
        };
        if (uploadBody.validationReport) setValidationReport(uploadBody.validationReport);
        if (!uploadRes.ok || !uploadBody.entryPath) {
          throw new ApiError(uploadBody.message ?? "Single HTML validation failed.", uploadRes.status);
        }
        stagedEntryPath = uploadBody.entryPath;
      } else if (method === "game_files") {
        const rawPaths = selectedFiles.map((item) => (item as File & { webkitRelativePath?: string }).webkitRelativePath || item.name);
        const firstSegments = new Set(rawPaths.map((p) => (p.includes("/") ? p.split("/")[0] : "")));
        const commonPrefix = firstSegments.size === 1 && !firstSegments.has("") ? `${Array.from(firstSegments)[0]}/` : "";
        const payloadFiles = await Promise.all(
          selectedFiles.map(async (item, idx) => ({
            path: commonPrefix && rawPaths[idx]!.startsWith(commonPrefix) ? rawPaths[idx]!.slice(commonPrefix.length) : rawPaths[idx]!,
            dataBase64: toBase64(await item.arrayBuffer()),
          })),
        );
        const stagedRes = await apiRequest<{ entryPath: string }>(`/admin/games/${id}/assets/files`, {
          method: "POST",
          headers: adminMutationHeaders(),
          body: JSON.stringify({ files: payloadFiles }),
        });
        stagedEntryPath = stagedRes.entryPath;
      } else if (method === "zip_package" && selectedCandidate) {
        const buf = await file.arrayBuffer();
        const params = new URLSearchParams({
          rootPath: selectedCandidate.rootPath,
          allowMissingManifest: selectedCandidate.hasManifest ? "0" : "1",
        });
        const stagedRes = await apiRequest<{ entryPath: string }>(`/admin/games/${id}/assets/zip-root?${params}`, {
          method: "POST",
          headers: { ...adminMutationHeaders(), "content-type": "application/octet-stream" },
          body: buf,
        });
        stagedEntryPath = stagedRes.entryPath;
      } else {
        const buf = await file.arrayBuffer();
        const stagedRes = await apiRequest<{ entryPath: string }>(`/admin/games/${id}/assets`, {
          method: "POST",
          headers: { ...adminMutationHeaders(), "content-type": "application/zip" },
          body: buf,
        });
        stagedEntryPath = stagedRes.entryPath;
      }

      // Step 3: Associate staged asset entryPath onto the draft record
      await apiRequest(`/admin/games/${id}`, {
        method: "PATCH",
        headers: adminMutationHeaders(),
        body: JSON.stringify({
          ...metadataPayload,
          entryPath: stagedEntryPath,
        }),
      });

      setStep("done");
      pushToast("success", "Game created as draft.");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Upload failed.";
      if (err instanceof ApiError && (err.code === "DUPLICATE_SLUG" || err.status === 409)) {
        setSlugError(msg);
      }
      setUploadError(msg);
      pushToast("error", msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader
        title={t("navAddNewGame")}
        breadcrumbs={[{ label: t("navCatalog"), href: adminRoutes.games() }, { label: t("navAddNewGame") }]}
      />

      {step === "method" && (
        <div className="space-y-4">
          <p className="text-sm text-slate-400">Choose an upload method to get started.</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {(["single_html", "zip_package", "game_files"] as UploadMethod[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => { setMethod(m); setStep("upload"); }}
                className="rounded-2xl border border-[#262a42] bg-[#131627] p-6 text-left hover:border-violet-500/50 hover:bg-[#1a1e30] transition-colors"
              >
                <div className="mb-2 text-violet-400">
                  {m === "single_html" ? <FileCode2 size={24} /> : m === "zip_package" ? <FolderPlus size={24} /> : <Upload size={24} />}
                </div>
                <div className="font-semibold text-white">
                  {m === "single_html" ? "Single HTML" : m === "zip_package" ? "ZIP Package" : "Game Folder / Files"}
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  {m === "single_html" ? "Upload a self-contained .html file (max 1 MiB)."
                    : m === "zip_package" ? "Upload a ZIP with game files and optional playworks.json manifest."
                    : "Upload multiple files together."}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {step === "upload" && method && (
        <div className="space-y-4">
          <button type="button" onClick={() => { setStep("method"); setFile(null); setZipInspection(null); }} className="text-sm text-slate-400 hover:text-violet-300">← Back</button>
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-6 space-y-4">
            {method === "game_files" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <UploadDropzone
                  multiple
                  onFilesSelected={handleFileSelect}
                  title="Select or drop multiple files"
                  subtitle="Include index.html plus JS, CSS, audio, and image files"
                />
                <UploadDropzone
                  directory
                  onFilesSelected={handleFileSelect}
                  title="Select a game folder"
                  subtitle="Automatically preserves folder structure and strips common root"
                />
              </div>
            ) : (
              <UploadDropzone
                accept={method === "single_html" ? ".html,text/html" : ".zip,application/zip"}
                onFilesSelected={handleFileSelect}
                title={method === "single_html" ? "Drop .html file here" : "Drop ZIP file here"}
                subtitle={method === "single_html" ? "Max 1 MiB self-contained HTML5 game" : "Max 15 MiB ZIP archive"}
              />
            )}
            {inspecting && <p className="mt-3 text-sm text-slate-400">Inspecting ZIP…</p>}
            {uploadError && (
              <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                {uploadError}
              </div>
            )}
          </div>
          {zipInspection && zipInspection.candidates.length > 1 && (
            <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
              <h3 className="mb-3 text-sm font-semibold text-white">Detected game roots — select one:</h3>
              <div className="space-y-2">
                {zipInspection.candidates.map((c) => (
                  <label key={c.rootPath} className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors hover:bg-[#1a1e30]" style={{ borderColor: selectedCandidate?.rootPath === c.rootPath ? "rgb(139 92 246 / 0.5)" : "rgb(38 42 66)" }}>
                    <input type="radio" name="candidate" checked={selectedCandidate?.rootPath === c.rootPath} onChange={() => { setSelectedCandidate(c); if (c.suggestedTitle) { setTitleEn(c.suggestedTitle); setSlug(slugify(c.suggestedTitle)); } if (c.suggestedSlug) setSlug(c.suggestedSlug); }} className="mt-0.5" />
                    <div>
                      <p className="font-medium text-white">{c.rootPath || "/"}</p>
                      <p className="text-xs text-slate-400">{c.entryHtml} · {c.fileCount} files{c.hasManifest ? " · has manifest" : ""}</p>
                    </div>
                  </label>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <Link href={adminRoutes.bulkImport()} className="text-xs text-violet-300 hover:underline">
                  Want to import all {zipInspection.candidates.length} games at once? Use Bulk Import →
                </Link>
                <button
                  type="button"
                  onClick={() => setStep("meta")}
                  className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-500/25"
                >
                  Continue with Selected Root →
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {step === "meta" && (
        <form onSubmit={(e) => void submit(e)} className="space-y-6">
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-6">
            <h3 className="mb-4 text-sm font-semibold text-white">Game Details</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs text-slate-400">Title (English) *</span>
                <input required value={titleEn} onChange={(e) => { setTitleEn(e.target.value); setSlug(slugify(e.target.value)); }} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-400">Title (Bangla)</span>
                <input value={titleBn} onChange={(e) => setTitleBn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-400">Slug *</span>
                <input
                  required
                  value={slug}
                  onChange={(e) => {
                    setSlug(e.target.value);
                    if (slugError) setSlugError("");
                    if (uploadError) setUploadError("");
                  }}
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  aria-invalid={Boolean(slugError)}
                  className={`w-full rounded-xl border bg-[#0f1120] px-3 py-2 text-sm text-white font-mono focus:outline-none ${
                    slugError ? "border-rose-500/70 focus:border-rose-400" : "border-[#2d324d] focus:border-violet-400"
                  }`}
                />
                {slugError && (
                  <p role="alert" className="text-xs text-rose-300">{slugError}</p>
                )}
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-400">Category *</span>
                <select required value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none">
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name?.en ?? c.slug}</option>)}
                </select>
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Short Description (English) *</span>
                <input required value={shortEn} onChange={(e) => setShortEn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Short Description (Bangla)</span>
                <input value={shortBn} onChange={(e) => setShortBn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Description (English) *</span>
                <textarea required rows={3} value={descEn} onChange={(e) => setDescEn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Description (Bangla)</span>
                <textarea rows={2} value={descBn} onChange={(e) => setDescBn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Instructions (English)</span>
                <textarea rows={2} value={instrEn} onChange={(e) => setInstrEn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Instructions (Bangla)</span>
                <textarea rows={2} value={instrBn} onChange={(e) => setInstrBn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Tags (comma-separated)</span>
                <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="action, puzzle, multiplayer" className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
              </label>
            </div>
          </div>
          {uploadError && !validationReport && (
            <ErrorState title="Upload Failed" message={uploadError} />
          )}
          {validationReport && (
            <ValidationSummary
              valid={validationReport.valid}
              errors={validationReport.errors}
              warnings={validationReport.warnings}
              title={validationReport.valid ? "Asset Validation Passed" : "Asset Validation Failed"}
            />
          )}
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setStep("upload")} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm text-slate-300 hover:border-violet-400">Back</button>
            <button type="submit" disabled={busy} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-5 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40">
              {busy ? "Creating…" : "Save as Draft"}
            </button>
          </div>
        </form>
      )}

      {step === "done" && gameId && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-8 text-center space-y-4">
          <CheckCircle2 size={40} className="mx-auto text-emerald-400" />
          <h3 className="text-lg font-semibold text-white">Game created as draft!</h3>
          <div className="flex items-center justify-center gap-3">
            <Link href={adminRoutes.editGame(gameId)} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25">Edit Game</Link>
            <Link href={adminRoutes.previewGame(gameId)} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm text-slate-200 hover:border-violet-400">Preview</Link>
            <Link href={adminRoutes.games()} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm text-slate-200 hover:border-violet-400">Back to Catalog</Link>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// EDIT GAME PAGE
// ─────────────────────────────────────────────

type EditGameProps = { params: { id: string } };

export function AdminEditGamePage({ params }: EditGameProps) {
  return <StudioGuard>{() => <EditGameContent gameId={params.id} />}</StudioGuard>;
}

function EditGameContent({ gameId }: { gameId: string }) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();

  const [game, setGame] = useState<AdminGame | null>(null);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [titleEn, setTitleEn] = useState("");
  const [titleBn, setTitleBn] = useState("");
  const [slug, setSlug] = useState("");
  const [shortEn, setShortEn] = useState("");
  const [shortBn, setShortBn] = useState("");
  const [descEn, setDescEn] = useState("");
  const [descBn, setDescBn] = useState("");
  const [instrEn, setInstrEn] = useState("");
  const [instrBn, setInstrBn] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [tags, setTags] = useState("");
  const [entryPath, setEntryPath] = useState("");
  const [featured, setFeatured] = useState(false);
  const [thumbnailPath, setThumbnailPath] = useState<string | null>(null);
  const [previewVideoPath, setPreviewVideoPath] = useState<string | null>(null);
  const [assetReport, setAssetReport] = useState<ValidationReport | null>(null);
  const [busy, setBusy] = useState(false);

  async function reloadGame() {
    const updated = await apiRequest<{ game: AdminGame }>(`/admin/games/${gameId}`);
    const g = updated.game;
    setGame(g);
    setTitleEn(g.title?.en ?? "");
    setTitleBn(g.title?.bn ?? "");
    setSlug(g.slug);
    setShortEn(g.shortDescription?.en ?? "");
    setShortBn(g.shortDescription?.bn ?? "");
    setDescEn(g.description?.en ?? "");
    setDescBn(g.description?.bn ?? "");
    setInstrEn(g.instructions?.en ?? "");
    setInstrBn(g.instructions?.bn ?? "");
    setCategoryId(g.categoryId);
    setTags((g.tags ?? []).join(", "));
    setEntryPath(g.entryPath ?? "");
    setFeatured(g.featured ?? false);
    setThumbnailPath(g.thumbnailPath ?? null);
    setPreviewVideoPath(g.previewVideoPath ?? null);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ game: AdminGame }>(`/admin/games/${gameId}`),
      apiRequest<{ categories: AdminCategory[] }>("/admin/categories"),
    ])
      .then(([gameRes, catRes]) => {
        if (!active) return;
        const g = gameRes.game;
        setGame(g);
        setCategories(catRes.categories);
        setTitleEn(g.title?.en ?? "");
        setTitleBn(g.title?.bn ?? "");
        setSlug(g.slug);
        setShortEn(g.shortDescription?.en ?? "");
        setShortBn(g.shortDescription?.bn ?? "");
        setDescEn(g.description?.en ?? "");
        setDescBn(g.description?.bn ?? "");
        setInstrEn(g.instructions?.en ?? "");
        setInstrBn(g.instructions?.bn ?? "");
        setCategoryId(g.categoryId);
        setTags((g.tags ?? []).join(", "));
        setEntryPath(g.entryPath ?? "");
        setFeatured(g.featured ?? false);
        setThumbnailPath(g.thumbnailPath ?? null);
        setPreviewVideoPath(g.previewVideoPath ?? null);
        setLoading(false);
      })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, [gameId]);

  function metadataBody(overrideEntryPath?: string, overridePackageType?: "single_html" | "zip_bundle") {
    return {
      slug: slug.trim(),
      title: { en: titleEn.trim(), bn: titleBn.trim() || undefined },
      shortDescription: { en: shortEn.trim(), bn: shortBn.trim() || undefined },
      description: { en: descEn.trim(), bn: descBn.trim() || undefined },
      instructions: { en: instrEn.trim() || undefined, bn: instrBn.trim() || undefined },
      categoryId,
      tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      entryPath: overrideEntryPath ?? entryPath,
      packageType: overridePackageType ?? game?.packageType,
      featured,
      thumbnailPath,
      previewVideoPath,
    };
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`/admin/games/${gameId}`, {
        method: "PATCH",
        headers: adminMutationHeaders(),
        body: JSON.stringify(metadataBody()),
      });
      await reloadGame();
      pushToast("success", "Game updated. Re-validate before publishing.");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAssetUpload(file: File) {
    if (!game) return;
    setBusy(true);
    setAssetReport(null);
    try {
      const buf = await file.arrayBuffer();
      let newEntryPath = "";
      let newPackageType: "single_html" | "zip_bundle" = "zip_bundle";

      if (/\.html?$/i.test(file.name)) {
        const headers = new Headers(adminMutationHeaders());
        headers.set("content-type", "text/html");
        const uploadRes = await fetch(`/api/v1/admin/games/${gameId}/assets/single`, {
          method: "POST",
          headers,
          credentials: "same-origin",
          body: buf,
        });
        const uploadBody = (await uploadRes.json().catch(() => ({}))) as {
          entryPath?: string;
          message?: string;
          validationReport?: ValidationReport;
        };
        if (uploadBody.validationReport) setAssetReport(uploadBody.validationReport);
        if (!uploadRes.ok || !uploadBody.entryPath) {
          throw new ApiError(uploadBody.message ?? "HTML asset validation failed.", uploadRes.status);
        }
        newEntryPath = uploadBody.entryPath;
        newPackageType = "single_html";
      } else {
        const stagedRes = await apiRequest<{ entryPath: string }>(
          `/admin/games/${gameId}/assets/zip-root?allowMissingManifest=1`,
          {
            method: "POST",
            headers: { ...adminMutationHeaders(), "content-type": "application/zip" },
            body: buf,
          },
        );
        newEntryPath = stagedRes.entryPath;
        newPackageType = "zip_bundle";
      }

      setEntryPath(newEntryPath);
      await apiRequest(`/admin/games/${gameId}`, {
        method: "PATCH",
        headers: adminMutationHeaders(),
        body: JSON.stringify(metadataBody(newEntryPath, newPackageType)),
      });
      await reloadGame();
      pushToast("success", "Replacement asset staged and linked to draft.");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleThumbnailUpload(file: File) {
    if (!game) return;
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      pushToast("error", "Thumbnail image must be 5 MiB or smaller.");
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const lower = file.name.toLowerCase();
      const mime = file.type || (
        lower.endsWith(".png") ? "image/png"
          : lower.endsWith(".webp") ? "image/webp"
            : lower.endsWith(".avif") ? "image/avif"
              : lower.endsWith(".gif") ? "image/gif"
                : "image/jpeg"
      );
      const res = await apiRequest<{ thumbnailPath: string }>(`/admin/games/${gameId}/thumbnail`, {
        method: "POST",
        headers: { ...adminMutationHeaders(), "content-type": mime },
        body: buf,
      });
      setThumbnailPath(res.thumbnailPath);
      pushToast("success", "Thumbnail uploaded.");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? (err.status === 413 ? "Thumbnail image exceeds 5 MiB maximum limit." : err.message) : "Thumbnail upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewVideoUpload(file: File) {
    if (!game) return;
    const lower = file.name.toLowerCase();
    const isWebm = file.type === "video/webm" || lower.endsWith(".webm");
    const isMp4 = file.type === "video/mp4" || lower.endsWith(".mp4");
    if (!isWebm && !isMp4) {
      pushToast("error", "Choose a valid MP4 or WebM video file (max 15 MiB).");
      return;
    }
    if (file.size === 0 || file.size > 15 * 1024 * 1024) {
      pushToast("error", "Preview video must be 15 MiB or smaller.");
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const mime = isWebm ? "video/webm" : "video/mp4";
      const res = await apiRequest<{ previewVideoPath: string }>(`/admin/games/${gameId}/preview-video`, {
        method: "POST",
        headers: { ...adminMutationHeaders(), "content-type": mime },
        body: buf,
      });
      setPreviewVideoPath(res.previewVideoPath);
      pushToast("success", "Gameplay preview video uploaded.");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? (err.status === 413 ? "Preview video exceeds 15 MiB maximum limit." : err.message) : "Preview video upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(action: "validate" | "publish" | "unpublish" | "archive") {
    if (!game) return;
    setBusy(true);
    try {
      if (action === "archive") {
        await apiRequest(`/admin/games/${gameId}/status`, {
          method: "PATCH",
          headers: adminMutationHeaders(),
          body: JSON.stringify({ status: "archived" }),
        });
        pushToast("success", "Game archived.");
      } else {
        await apiRequest(`/admin/games/${gameId}/${action}`, {
          method: "POST",
          headers: adminMutationHeaders(),
        });
        pushToast("success", action === "validate" ? "Draft validated cleanly." : `Game ${action}ed.`);
      }
      await reloadGame();
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <StudioLayout><LoadingSkeleton /></StudioLayout>;

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader
        title={game ? (game.title?.[locale] ?? game.title?.en ?? game.slug) : "Edit Game"}
        breadcrumbs={[{ label: t("navCatalog"), href: adminRoutes.games() }, { label: "Edit" }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {game && <StatusBadge status={game.status} />}
            {game && (
              <StatusBadge
                status={game.validatedAt ? "valid" : "invalid"}
                label={game.validatedAt ? "Validated" : "Needs Validation"}
              />
            )}
            <Link href={adminRoutes.previewGame(gameId)} className="inline-flex items-center gap-1.5 rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs text-slate-200 hover:border-violet-400">
              <Eye size={12} /> Preview
            </Link>
            <Link href={adminRoutes.revisions(gameId)} className="inline-flex items-center gap-1.5 rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs text-slate-200 hover:border-violet-400">
              Revisions
            </Link>
            {game && game.status !== "archived" && (
              <button type="button" onClick={() => void changeStatus("validate")} disabled={busy} className="inline-flex items-center gap-1 rounded-xl border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-40">
                <ShieldCheck size={12} /> Validate Draft
              </button>
            )}
            {(game?.status === "draft" || game?.status === "unpublished") && (
              <button
                type="button"
                onClick={() => void changeStatus("publish")}
                disabled={busy || !game.validatedAt}
                title={game.validatedAt ? "Publish live" : "Validate before publishing"}
                className="rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                Publish
              </button>
            )}
            {game?.status === "published" && <button type="button" onClick={() => void changeStatus("unpublish")} disabled={busy} className="rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-40">Unpublish</button>}
            {(game?.status === "draft" || game?.status === "unpublished") && (
              <button type="button" onClick={() => void changeStatus("archive")} disabled={busy} className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-40">Archive</button>
            )}
          </div>
        }
      />

      {error && <ErrorState message={t("loadError")} />}

      <form onSubmit={(e) => void submit(e)} className="space-y-6">
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-6">
          <h3 className="mb-4 text-sm font-semibold text-slate-200">Metadata</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Title (English) *</span>
              <input required value={titleEn} onChange={(e) => setTitleEn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Title (Bangla)</span>
              <input value={titleBn} onChange={(e) => setTitleBn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Slug *</span>
              <input required value={slug} onChange={(e) => setSlug(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white font-mono focus:border-violet-400 focus:outline-none" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Category *</span>
              <select required value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none">
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name?.en ?? c.slug}</option>)}
              </select>
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs text-slate-400">Short Description (English) *</span>
              <input required value={shortEn} onChange={(e) => setShortEn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs text-slate-400">Short Description (Bangla)</span>
              <input value={shortBn} onChange={(e) => setShortBn(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs text-slate-400">Description (English) *</span>
              <textarea required value={descEn} onChange={(e) => setDescEn(e.target.value)} rows={3} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs text-slate-400">Description (Bangla)</span>
              <textarea value={descBn} onChange={(e) => setDescBn(e.target.value)} rows={3} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs text-slate-400">Instructions (English)</span>
              <textarea value={instrEn} onChange={(e) => setInstrEn(e.target.value)} rows={2} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs text-slate-400">Instructions (Bangla)</span>
              <textarea value={instrBn} onChange={(e) => setInstrBn(e.target.value)} rows={2} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Entry Path</span>
              <input value={entryPath} onChange={(e) => setEntryPath(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white font-mono focus:border-violet-400 focus:outline-none" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Tags (comma-separated)</span>
              <input value={tags} onChange={(e) => setTags(e.target.value)} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} className="rounded" />
              <span className="text-sm text-slate-300">Featured game</span>
            </label>
          </div>
        </div>

        {/* Thumbnail & Cover Image */}
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-6">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
            <ImageIcon size={15} className="text-violet-400" /> Thumbnail & Cover Image
          </h3>
          <div className="grid gap-5 md:grid-cols-[220px_1fr] items-start">
            <div className="overflow-hidden rounded-xl border border-[#2d324d] bg-[#0f1120] aspect-video flex items-center justify-center">
              {getGameCoverPath(slug, thumbnailPath) ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={getGameCoverPath(slug, thumbnailPath) ?? ""}
                  alt={titleEn || slug}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-xs text-slate-500">No cover image</span>
              )}
            </div>
            <UploadDropzone
              accept=".png,.jpg,.jpeg,.webp,.avif,.gif,image/png,image/jpeg,image/webp,image/avif,image/gif"
              onFilesSelected={(files) => { if (files[0]) void handleThumbnailUpload(files[0]); }}
              title="Drop PNG, JPEG, WebP, AVIF, or GIF thumbnail"
              subtitle={game?.status === "published"
                ? "Max 5 MiB. Live game: uploaded cover updates on the public portal immediately."
                : "Max 5 MiB. Kept private while draft; published with the game."}
            />
          </div>
        </div>

        {/* Gameplay Preview Video */}
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-6">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Video size={15} className="text-violet-400" /> Gameplay Preview Video
          </h3>
          <div className="grid gap-5 md:grid-cols-[220px_1fr] items-start">
            <div className="overflow-hidden rounded-xl border border-[#2d324d] bg-[#0f1120] aspect-video flex items-center justify-center">
              {previewVideoPath ? (
                <video
                  src={previewVideoPath}
                  controls
                  muted
                  playsInline
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-xs text-slate-500">No preview video</span>
              )}
            </div>
            <div className="space-y-2">
              <UploadDropzone
                accept=".mp4,.webm,video/mp4,video/webm"
                onFilesSelected={(files) => { if (files[0]) void handlePreviewVideoUpload(files[0]); }}
                title="Drop MP4 or WebM gameplay preview video"
                subtitle={game?.status === "published"
                  ? "Max 15 MiB (MP4 or WebM). Live game: uploaded video updates on the public portal immediately."
                  : "Max 15 MiB (MP4 or WebM). Kept private while draft; published with the game."}
              />
              {previewVideoPath && (
                <p className="truncate font-mono text-xs text-slate-400">{previewVideoPath}</p>
              )}
            </div>
          </div>
        </div>

        {/* Asset Upload */}
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-6 space-y-4">
          <h3 className="text-sm font-semibold text-slate-200">Replace Game Assets</h3>
          <UploadDropzone
            accept=".html,.zip,text/html,application/zip"
            onFilesSelected={(files) => { if (files[0]) void handleAssetUpload(files[0]); }}
            title="Drop new .html or .zip to replace assets"
            subtitle="Stages a new asset build and links it to this draft"
          />
          {assetReport && (
            <ValidationSummary
              valid={assetReport.valid}
              errors={assetReport.errors}
              warnings={assetReport.warnings}
              title={assetReport.valid ? "Single HTML Validation Passed" : "Single HTML Validation Failed"}
            />
          )}
        </div>

        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-5 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40">
            {busy ? "Saving…" : "Save Changes"}
          </button>
          <button type="button" onClick={() => router.push(adminRoutes.games())} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm text-slate-300 hover:border-violet-400">Cancel</button>
        </div>
      </form>
    </div>
  );
}

// ─────────────────────────────────────────────
// PREVIEW PAGE
// ─────────────────────────────────────────────

export function AdminPreviewPage({ params }: EditGameProps) {
  return <StudioGuard>{() => <PreviewContent gameId={params.id} />}</StudioGuard>;
}

function PreviewContent({ gameId }: { gameId: string }) {
  const { t } = useLocale();
  const [game, setGame] = useState<AdminGame | null>(null);
  const [previewToken, setPreviewToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ game: AdminGame; previewToken?: string }>(`/admin/games/${gameId}/preview`)
      .then((res) => {
        if (!active) return;
        setGame(res.game);
        setPreviewToken(res.previewToken);
        setLoading(false);
      })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, [gameId]);

  if (loading) return <LoadingSkeleton />;
  if (error || !game) return <ErrorState message={t("loadError")} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Preview: ${game.title?.en ?? game.slug}`}
        breadcrumbs={[
          { label: t("navCatalog"), href: adminRoutes.games() },
          { label: game.title?.en ?? game.slug, href: adminRoutes.editGame(gameId) },
          { label: "Preview" },
        ]}
      />
      {(getGameCoverPath(game.slug, game.thumbnailPath) || game.previewVideoPath) && (
        <div className="grid gap-4 sm:grid-cols-2 rounded-2xl border border-[#262a42] bg-[#131627] p-4">
          {getGameCoverPath(game.slug, game.thumbnailPath) && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-400">
                Cover Preview {game.status !== "published" ? "(Private Draft)" : "(Published)"}
              </p>
              <div className="overflow-hidden rounded-xl border border-[#2d324d] bg-[#0f1120] aspect-video">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={getGameCoverPath(game.slug, game.thumbnailPath) ?? ""}
                  alt={game.title?.en ?? game.slug}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>
          )}
          {game.previewVideoPath && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-400">
                Gameplay Video Preview {game.status !== "published" ? "(Private Draft)" : "(Published)"}
              </p>
              <div className="overflow-hidden rounded-xl border border-[#2d324d] bg-[#0f1120] aspect-video">
                <video
                  src={game.previewVideoPath}
                  controls
                  muted
                  playsInline
                  className="h-full w-full object-cover"
                />
              </div>
            </div>
          )}
        </div>
      )}
      {game.entryPath ? (
        <GamePreview
          entryPath={game.entryPath}
          previewToken={previewToken}
          title={game.title?.en ?? game.slug}
        />
      ) : (
        <div className="flex h-64 items-center justify-center rounded-2xl border border-[#262a42] bg-[#131627]">
          <EmptyState role="status" message="No preview available. Upload a game asset first." />
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// REVISIONS PAGE
// ─────────────────────────────────────────────

export function AdminRevisionsPage({ params }: EditGameProps) {
  return <StudioGuard>{() => <RevisionsContent gameId={params.id} />}</StudioGuard>;
}

type Revision = {
  id: string;
  revision_number: number;
  entry_path: string;
  content_hash: string;
  created_at: string;
};

function RevisionsContent({ gameId }: { gameId: string }) {
  const { locale, t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();
  const [game, setGame] = useState<AdminGame | null>(null);
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ game: AdminGame }>(`/admin/games/${gameId}`),
      apiRequest<{ revisions: Revision[] }>(`/admin/games/${gameId}/revisions`),
    ])
      .then(([gameRes, revRes]) => {
        if (!active) return;
        setGame(gameRes.game);
        setRevisions(revRes.revisions ?? []);
        setLoading(false);
      })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, [gameId]);

  async function rollback(revisionId: string) {
    if (!confirm("Roll back the live published build to this revision?")) return;
    setBusyId(revisionId);
    try {
      await apiRequest(`/admin/games/${gameId}/rollback`, {
        method: "POST",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ revisionId }),
      });
      pushToast("success", "Rolled back to selected revision.");
      const [gameRes, revRes] = await Promise.all([
        apiRequest<{ game: AdminGame }>(`/admin/games/${gameId}`),
        apiRequest<{ revisions: Revision[] }>(`/admin/games/${gameId}/revisions`),
      ]);
      setGame(gameRes.game);
      setRevisions(revRes.revisions ?? []);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Rollback failed.");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <LoadingSkeleton />;
  if (error) return <ErrorState message={t("loadError")} />;

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader
        title={`Revisions: ${game?.title?.en ?? gameId}`}
        breadcrumbs={[{ label: t("navCatalog"), href: adminRoutes.games() }, { label: game?.title?.en ?? gameId, href: adminRoutes.editGame(gameId) }, { label: "Revisions" }]}
      />
      <div className="overflow-hidden rounded-2xl border border-[#262a42]">
        <table className="w-full text-sm">
          <thead className="bg-[#131627] text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3 text-left font-semibold">Revision</th>
              <th className="px-4 py-3 text-left font-semibold">Entry Path</th>
              <th className="px-4 py-3 text-left font-semibold">Content Hash</th>
              <th className="px-4 py-3 text-left font-semibold">Created</th>
              <th className="px-4 py-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1e2238]">
            {revisions.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">{t("noRecordedData")}</td></tr>
            )}
            {revisions.map((rev, i) => (
              <tr key={rev.id} className={`bg-[#10121f] hover:bg-[#131627] ${i === 0 ? "ring-1 ring-inset ring-violet-500/20" : ""}`}>
                <td className="px-4 py-3 font-mono text-xs text-slate-300">#{rev.revision_number}{i === 0 && <span className="ml-2 text-violet-400">(latest)</span>}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-400">{rev.entry_path}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-400">{rev.content_hash.slice(0, 12)}…</td>
                <td className="px-4 py-3 text-xs text-slate-500">{formatDisplayDate(rev.created_at, locale)}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void rollback(rev.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#2d324d] bg-[#171a2b] px-2.5 py-1 text-xs text-slate-300 hover:border-violet-400 disabled:opacity-40"
                  >
                    <RotateCcw size={12} /> {busyId === rev.id ? "Rolling back…" : "Rollback"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// BULK IMPORT PAGE
// ─────────────────────────────────────────────

type ImportCandidate = ZipCandidate & {
  selected: boolean;
  titleEn: string;
  titleBn: string;
  shortEn: string;
  descEn: string;
  slug: string;
  categorySlug: string;
  tags: string;
  onDuplicate: "skip" | "update" | "error";
};

type ImportReportRow = {
  slug: string;
  rootPath: string;
  status: "created" | "updated" | "skipped" | "failed";
  gameId?: string;
  assetId?: string;
  entryPath?: string;
  message?: string;
};

type ImportResult = {
  summary: {
    created: number;
    updated: number;
    skipped: number;
    failed: number;
  };
  report: ImportReportRow[];
};

export function AdminBulkImportPage() {
  return <StudioGuard>{() => <BulkImportContent />}</StudioGuard>;
}

function BulkImportContent() {
  const { t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();
  const [file, setFile] = useState<File | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [step, setStep] = useState<"upload" | "review" | "done">("upload");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiRequest<{ categories: AdminCategory[] }>("/admin/categories")
      .then((r) => setCategories(r.categories))
      .catch(() => {});
  }, []);

  function slugify(v: string) {
    return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  }

  async function handleZipSelect(files: FileList) {
    const f = files[0];
    if (!f) return;
    setFile(f);
    setImportError("");
    setInspecting(true);
    try {
      const buf = await f.arrayBuffer();
      const res = await apiRequest<ZipInspection>("/admin/uploads/inspect", {
        method: "POST",
        headers: { ...adminMutationHeaders(), "content-type": "application/octet-stream" },
        body: buf,
      });
      const defaultCatSlug = categories[0]?.slug ?? "arcade";
      setCandidates(res.candidates.map((c) => {
        const title = c.suggestedTitle ?? c.rootPath ?? "Untitled Game";
        return {
          ...c,
          selected: true,
          titleEn: title,
          titleBn: "",
          shortEn: `${title} HTML5 browser game.`,
          descEn: `Play ${title} directly in your browser.`,
          slug: c.suggestedSlug ?? slugify(title),
          categorySlug: defaultCatSlug,
          tags: "",
          onDuplicate: "skip",
        };
      }));
      setStep("review");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "ZIP inspection failed.";
      setImportError(msg);
      pushToast("error", msg);
    } finally {
      setInspecting(false);
    }
  }

  async function runImport() {
    if (!file) return;
    setBusy(true);
    try {
      const manifest = candidates
        .filter((c) => c.selected)
        .map((c) => ({
          rootPath: c.rootPath,
          slug: c.slug.trim(),
          title: { en: c.titleEn.trim(), bn: c.titleBn.trim() || undefined },
          shortDescription: { en: c.shortEn.trim() || `${c.titleEn.trim()} HTML5 game.` },
          description: { en: c.descEn.trim() || `Play ${c.titleEn.trim()} directly in your browser.` },
          categorySlug: c.categorySlug,
          tags: c.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
          onDuplicate: c.onDuplicate,
        }));
      const buf = await file.arrayBuffer();
      const response = await fetch("/api/v1/admin/import/packages", {
        method: "POST",
        headers: {
          ...adminMutationHeaders(),
          "content-type": "application/zip",
          "x-import-manifest": encodeURIComponent(JSON.stringify(manifest)),
        },
        credentials: "same-origin",
        body: buf,
      });
      const data = (await response.json().catch(() => null)) as
        | ImportResult
        | { message?: string }
        | null;
      if (data && "summary" in data && "report" in data) {
        setResult(data);
        setStep("done");
        if (response.ok) {
          pushToast("success", `Imported ${data.summary.created + data.summary.updated} draft game(s).`);
        } else {
          pushToast("error", "No new or updated games imported — review the report.");
        }
      } else {
        throw new ApiError(
          data && "message" in data && data.message ? data.message : "Import failed.",
          response.status,
        );
      }
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader
        title={t("navBulkImport")}
        breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navBulkImport") }]}
      />

      {step === "upload" && (
        <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-8">
          <UploadDropzone
            accept=".zip,application/zip"
            onFilesSelected={handleZipSelect}
            title="Drop a multi-game ZIP archive here"
            subtitle="Each game folder will be inspected for entry HTML, manifest, and thumbnails"
          />
          {inspecting && <p className="mt-4 text-sm text-slate-400">Inspecting ZIP…</p>}
          {importError && (
            <div role="alert" className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              {importError}
            </div>
          )}
        </div>
      )}

      {step === "review" && (
        <div className="space-y-4">
          <p className="text-sm text-slate-400">{candidates.length} game(s) detected. Review and configure each before importing.</p>
          <div className="space-y-3">
            {candidates.map((c, i) => (
              <div key={c.rootPath || i} className={`rounded-2xl border p-5 transition-colors ${c.selected ? "border-violet-500/30 bg-[#131627]" : "border-[#1e2238] bg-[#0f1120] opacity-60"}`}>
                <div className="mb-3 flex items-start gap-3">
                  <input type="checkbox" checked={c.selected} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, selected: e.target.checked } : x))} className="mt-1 rounded" />
                  <div className="flex-1">
                    <p className="font-medium text-white">{c.rootPath || "(root)"}</p>
                    <p className="text-xs text-slate-400">{c.entryHtml} · {c.fileCount} files{c.hasManifest ? " · manifest found" : ""}</p>
                  </div>
                </div>
                {c.selected && (
                  <div className="grid gap-3 sm:grid-cols-2 pl-7">
                    <label className="space-y-1">
                      <span className="text-xs text-slate-400">Title (English) *</span>
                      <input required value={c.titleEn} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, titleEn: e.target.value } : x))} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-1.5 text-sm text-white focus:border-violet-400 focus:outline-none" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-slate-400">Slug *</span>
                      <input required value={c.slug} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, slug: e.target.value } : x))} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-1.5 text-sm text-white font-mono focus:border-violet-400 focus:outline-none" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-slate-400">Category</span>
                      <select value={c.categorySlug} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, categorySlug: e.target.value } : x))} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-1.5 text-sm text-white focus:border-violet-400 focus:outline-none">
                        {categories.map((cat) => <option key={cat.id} value={cat.slug}>{cat.name?.en ?? cat.slug}</option>)}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-slate-400">Duplicate Policy</span>
                      <select value={c.onDuplicate} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, onDuplicate: e.target.value as "skip" | "update" | "error" } : x))} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-1.5 text-sm text-white focus:border-violet-400 focus:outline-none">
                        <option value="skip">Skip existing slug</option>
                        <option value="update">Update existing draft</option>
                        <option value="error">Fail if slug exists</option>
                      </select>
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-xs text-slate-400">Short Description (English) *</span>
                      <input required value={c.shortEn} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, shortEn: e.target.value } : x))} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-1.5 text-sm text-white focus:border-violet-400 focus:outline-none" />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-xs text-slate-400">Description (English) *</span>
                      <input required value={c.descEn} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, descEn: e.target.value } : x))} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-1.5 text-sm text-white focus:border-violet-400 focus:outline-none" />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-xs text-slate-400">Tags</span>
                      <input value={c.tags} onChange={(e) => setCandidates((prev) => prev.map((x, j) => j === i ? { ...x, tags: e.target.value } : x))} className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-1.5 text-sm text-white focus:border-violet-400 focus:outline-none" />
                    </label>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => { setStep("upload"); setCandidates([]); setFile(null); }} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm text-slate-300 hover:border-violet-400">Back</button>
            <button type="button" onClick={() => void runImport()} disabled={busy || candidates.filter((c) => c.selected).length === 0} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-5 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40">
              {busy ? "Importing…" : `Import ${candidates.filter((c) => c.selected).length} game(s)`}
            </button>
          </div>
        </div>
      )}

      {step === "done" && result && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
            <h3 className="text-sm font-semibold text-emerald-300">Import complete</h3>
            <p className="mt-1 text-sm text-slate-300">
              {result.summary.created} created · {result.summary.updated} updated · {result.summary.skipped} skipped · {result.summary.failed} failed
            </p>
          </div>
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-4">
            <h4 className="mb-2 text-xs font-semibold text-slate-400">Import Report</h4>
            <ul className="space-y-1.5">
              {result.report.map((row) => (
                <li key={`${row.slug}:${row.rootPath}`} className="flex items-center justify-between gap-2 text-sm">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={row.status === "failed" ? "invalid" : row.status === "skipped" ? "unpublished" : "valid"} label={row.status} />
                    {row.gameId ? (
                      <Link href={adminRoutes.editGame(row.gameId)} className="text-violet-300 hover:underline">{row.slug}</Link>
                    ) : (
                      <span className="text-slate-300">{row.slug}</span>
                    )}
                  </div>
                  {row.message && <span className="text-xs text-slate-400">{row.message}</span>}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex items-center gap-3">
            <Link href={adminRoutes.games()} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25">Go to Catalog</Link>
            <button type="button" onClick={() => { setStep("upload"); setResult(null); setFile(null); setCandidates([]); }} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm text-slate-300 hover:border-violet-400">Import more</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// CATEGORIES PAGE (migrated to StudioLayout)
// ─────────────────────────────────────────────

export function StudioCategoriesPage() {
  return <StudioGuard>{() => <CategoriesContent />}</StudioGuard>;
}

function CategoriesContent() {
  const { locale, t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [nameEn, setNameEn] = useState("");
  const [nameBn, setNameBn] = useState("");
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState(false);

  function load() {
    setLoading(true);
    apiRequest<{ categories: AdminCategory[] }>("/admin/categories")
      .then((r) => { setCategories(r.categories); setLoading(false); })
      .catch(() => setLoading(false));
  }

  useEffect(() => {
    let active = true;
    apiRequest<{ categories: AdminCategory[] }>("/admin/categories")
      .then((r) => { if (active) { setCategories(r.categories); setLoading(false); } })
      .catch(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function slugify(v: string) {
    return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest("/admin/categories", {
        method: "POST",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ slug, name: { en: nameEn, bn: nameBn || undefined } }),
      });
      pushToast("success", "Category created.");
      setNameEn(""); setNameBn(""); setSlug(""); load();
    } catch (err) { pushToast("error", err instanceof ApiError ? err.message : "Failed."); }
    finally { setBusy(false); }
  }

  async function toggleActive(cat: AdminCategory) {
    const nextActive = !(cat.isActive ?? true);
    try {
      await apiRequest(`/admin/categories/${cat.id}`, {
        method: "PATCH",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ isActive: nextActive }),
      });
      pushToast("success", nextActive ? "Category activated." : "Category deactivated.");
      load();
    } catch (err) { pushToast("error", err instanceof ApiError ? err.message : "Update failed."); }
  }

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader title={t("navCategories")} breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navCategories") }]} />

      <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
        <h3 className="mb-4 text-sm font-semibold text-white">Create Category</h3>
        <form onSubmit={(e) => void create(e)} className="flex flex-wrap gap-3">
          <input required value={nameEn} onChange={(e) => { setNameEn(e.target.value); setSlug(slugify(e.target.value)); }} placeholder="Name (English)" className="flex-1 min-w-36 rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
          <input value={nameBn} onChange={(e) => setNameBn(e.target.value)} placeholder="নাম (বাংলা)" className="flex-1 min-w-36 rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
          <input required value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="slug" className="w-40 rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white font-mono focus:border-violet-400 focus:outline-none" />
          <button type="submit" disabled={busy} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40">
            <Plus size={14} className="inline mr-1" />Add
          </button>
        </form>
      </div>

      {loading ? <LoadingSkeleton /> : (
        <div className="overflow-hidden rounded-2xl border border-[#262a42]">
          <table className="w-full text-sm">
            <thead className="bg-[#131627] text-xs text-slate-400"><tr><th className="px-4 py-3 text-left font-semibold">Name</th><th className="px-4 py-3 text-left font-semibold">Slug</th><th className="px-4 py-3 text-left font-semibold">Games</th><th className="px-4 py-3 text-left font-semibold">Status</th><th className="px-4 py-3 text-right font-semibold">Actions</th></tr></thead>
            <tbody className="divide-y divide-[#1e2238]">
              {categories.map((c) => {
                const active = c.isActive ?? true;
                return (
                  <tr key={c.id} className="bg-[#10121f] hover:bg-[#131627]">
                    <td className="px-4 py-3 text-white">{c.name?.[locale] ?? c.name?.en}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-400">{c.slug}</td>
                    <td className="px-4 py-3 text-slate-400">{c.gameCount ?? 0}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={active ? "valid" : "unpublished"} label={active ? "Active" : "Inactive"} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleActive(c)}
                        className="rounded-lg border border-[#2d324d] bg-[#171a2b] px-2.5 py-1 text-xs text-slate-300 hover:border-violet-400"
                      >
                        {active ? "Deactivate" : "Activate"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// TAGS PAGE
// ─────────────────────────────────────────────

export function StudioTagsPage() {
  return <StudioGuard>{() => <TagsContent />}</StudioGuard>;
}

function TagsContent() {
  const { locale, t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();
  const [tagsList, setTagsList] = useState<AdminTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [labelEn, setLabelEn] = useState("");
  const [labelBn, setLabelBn] = useState("");
  const [slug, setSlug] = useState("");
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editLabelEn, setEditLabelEn] = useState("");
  const [editLabelBn, setEditLabelBn] = useState("");
  const [busy, setBusy] = useState(false);

  function load() {
    setLoading(true);
    apiRequest<{ tags: AdminTag[] }>("/admin/tags?limit=200")
      .then((r) => { setTagsList(r.tags); setLoading(false); })
      .catch(() => setLoading(false));
  }
  useEffect(() => {
    let active = true;
    apiRequest<{ tags: AdminTag[] }>("/admin/tags?limit=200")
      .then((r) => { if (active) { setTagsList(r.tags); setLoading(false); } })
      .catch(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function slugify(v: string) {
    return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest("/admin/tags", {
        method: "POST",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ slug, label: { en: labelEn, bn: labelBn || undefined } }),
      });
      pushToast("success", "Tag created.");
      setLabelEn(""); setLabelBn(""); setSlug(""); load();
    } catch (err) { pushToast("error", err instanceof ApiError ? err.message : "Failed."); }
    finally { setBusy(false); }
  }

  async function saveTagEdit(tagId: string) {
    setBusy(true);
    try {
      await apiRequest(`/admin/tags/${tagId}`, {
        method: "PATCH",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ label: { en: editLabelEn.trim(), bn: editLabelBn.trim() || undefined } }),
      });
      pushToast("success", "Tag updated.");
      setEditingTagId(null);
      load();
    } catch (err) { pushToast("error", err instanceof ApiError ? err.message : "Update failed."); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader title={t("navTags")} breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navTags") }]} />
      <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
        <h3 className="mb-4 text-sm font-semibold text-white">Create Tag</h3>
        <form onSubmit={(e) => void create(e)} className="flex flex-wrap gap-3">
          <input required value={labelEn} onChange={(e) => { setLabelEn(e.target.value); setSlug(slugify(e.target.value)); }} placeholder="Label (English)" className="flex-1 min-w-36 rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none" />
          <input value={labelBn} onChange={(e) => setLabelBn(e.target.value)} placeholder="লেবেল (বাংলা)" className="flex-1 min-w-36 rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]" />
          <input required value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="slug" className="w-40 rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white font-mono focus:border-violet-400 focus:outline-none" />
          <button type="submit" disabled={busy} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"><Plus size={14} className="inline mr-1" />Add</button>
        </form>
      </div>
      {loading ? <LoadingSkeleton /> : (
        <div className="overflow-hidden rounded-2xl border border-[#262a42]">
          <table className="w-full text-sm">
            <thead className="bg-[#131627] text-xs text-slate-400"><tr><th className="px-4 py-3 text-left font-semibold">Label</th><th className="px-4 py-3 text-left font-semibold">Slug</th><th className="px-4 py-3 text-left font-semibold">Games</th><th className="px-4 py-3 text-right font-semibold">Actions</th></tr></thead>
            <tbody className="divide-y divide-[#1e2238]">
              {tagsList.map((tag) => (
                <tr key={tag.id} className="bg-[#10121f] hover:bg-[#131627]">
                  <td className="px-4 py-3 text-white">
                    {editingTagId === tag.id ? (
                      <div className="flex flex-wrap gap-2">
                        <input value={editLabelEn} onChange={(e) => setEditLabelEn(e.target.value)} className="rounded-lg border border-[#2d324d] bg-[#0f1120] px-2.5 py-1 text-xs text-white" />
                        <input value={editLabelBn} onChange={(e) => setEditLabelBn(e.target.value)} placeholder="বাংলা" className="rounded-lg border border-[#2d324d] bg-[#0f1120] px-2.5 py-1 text-xs text-white font-[var(--font-noto-bengali)]" />
                      </div>
                    ) : (
                      tag.label?.[locale] ?? tag.label?.en
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-400">{tag.slug}</td>
                  <td className="px-4 py-3 text-slate-400">{tag.gameCount ?? 0}</td>
                  <td className="px-4 py-3 text-right">
                    {editingTagId === tag.id ? (
                      <div className="inline-flex gap-1.5">
                        <button type="button" disabled={busy} onClick={() => void saveTagEdit(tag.id)} className="rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-xs text-violet-200">Save</button>
                        <button type="button" onClick={() => setEditingTagId(null)} className="rounded-lg border border-[#2d324d] px-2.5 py-1 text-xs text-slate-400">Cancel</button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTagId(tag.id);
                          setEditLabelEn(tag.label?.en ?? "");
                          setEditLabelBn(tag.label?.bn ?? "");
                        }}
                        className="rounded-lg border border-[#2d324d] bg-[#171a2b] px-2.5 py-1 text-xs text-slate-300 hover:border-violet-400"
                      >
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// COLLECTIONS PAGE
// ─────────────────────────────────────────────

export function StudioCollectionsPage() {
  return <StudioGuard>{() => <CollectionsContent />}</StudioGuard>;
}

function CollectionsContent() {
  const { locale, t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();
  const [cols, setCols] = useState<AdminCollection[]>([]);
  const [tags, setTags] = useState<AdminTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [titleEn, setTitleEn] = useState("");
  const [titleBn, setTitleBn] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [colType, setColType] = useState<"manual" | "rule">("manual");
  const [ruleTagSlug, setRuleTagSlug] = useState("");
  const [descEn, setDescEn] = useState("");
  const [descBn, setDescBn] = useState("");
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);

  // Manual Collection Member Picker state
  const [editingCol, setEditingCol] = useState<AdminCollection | null>(null);
  const [members, setMembers] = useState<AdminGame[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersSaving, setMembersSaving] = useState(false);
  const [pickerGames, setPickerGames] = useState<AdminGame[]>([]);
  const [pickerCategories, setPickerCategories] = useState<AdminCategory[]>([]);
  const [pickerQ, setPickerQ] = useState("");
  const [pickerStatus, setPickerStatus] = useState("");
  const [pickerCategoryId, setPickerCategoryId] = useState("");

  function load() {
    setLoading(true);
    Promise.all([
      apiRequest<{ collections: AdminCollection[] }>("/admin/collections"),
      apiRequest<{ tags: AdminTag[] }>("/admin/tags"),
    ])
      .then(([colRes, tagRes]) => {
        setCols(colRes.collections);
        setTags(tagRes.tags);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }
  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ collections: AdminCollection[] }>("/admin/collections"),
      apiRequest<{ tags: AdminTag[] }>("/admin/tags"),
    ])
      .then(([colRes, tagRes]) => {
        if (active) {
          setCols(colRes.collections);
          setTags(tagRes.tags);
          setLoading(false);
        }
      })
      .catch(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function slugify(v: string) {
    return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  }

  async function createCollection(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest("/admin/collections", {
        method: "POST",
        headers: adminMutationHeaders(),
        body: JSON.stringify({
          slug: slug.trim(),
          title: { en: titleEn.trim(), bn: titleBn.trim() || undefined },
          description: descEn.trim() ? { en: descEn.trim(), bn: descBn.trim() || undefined } : undefined,
          type: colType,
          ruleTagSlug: colType === "rule" ? ruleTagSlug.trim() : null,
          sortOrder: Number(sortOrder) || 0,
          isActive,
        }),
      });
      pushToast("success", "Collection created.");
      setShowCreate(false);
      setTitleEn("");
      setTitleBn("");
      setSlug("");
      setSlugEdited(false);
      setColType("manual");
      setRuleTagSlug("");
      setDescEn("");
      setDescBn("");
      setSortOrder(0);
      setIsActive(true);
      load();
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Failed to create collection.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(col: AdminCollection) {
    try {
      await apiRequest(`/admin/collections/${col.id}`, {
        method: "PATCH",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ isActive: !col.isActive }),
      });
      pushToast("success", col.isActive ? "Collection deactivated." : "Collection activated.");
      load();
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Update failed.");
    }
  }

  async function openMemberPicker(col: AdminCollection) {
    if (editingCol?.id === col.id) {
      setEditingCol(null);
      return;
    }
    setEditingCol(col);
    setMembersLoading(true);
    try {
      const [memRes, gamesRes, catRes] = await Promise.all([
        apiRequest<{ games: AdminGame[] }>(`/admin/collections/${col.id}/games`),
        apiRequest<AdminGamesResponse>("/admin/games?limit=100"),
        apiRequest<{ categories: AdminCategory[] }>("/admin/categories"),
      ]);
      setMembers(memRes.games ?? []);
      setPickerGames(gamesRes.games ?? []);
      setPickerCategories(catRes.categories ?? []);
    } catch {
      pushToast("error", "Failed to load collection members.");
    } finally {
      setMembersLoading(false);
    }
  }

  function addMember(game: AdminGame) {
    if (members.some((m) => m.id === game.id)) return;
    if (members.length >= 100) {
      pushToast("error", "Manual collections support up to 100 games.");
      return;
    }
    setMembers((prev) => [...prev, game]);
  }

  function removeMember(gameId: string) {
    setMembers((prev) => prev.filter((m) => m.id !== gameId));
  }

  function moveMember(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= members.length) return;
    setMembers((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  }

  async function saveMembers() {
    if (!editingCol) return;
    setMembersSaving(true);
    try {
      await apiRequest(`/admin/collections/${editingCol.id}/games`, {
        method: "PUT",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ gameIds: members.map((m) => m.id) }),
      });
      pushToast("success", "Collection members saved.");
      load();
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Failed to save collection members.");
    } finally {
      setMembersSaving(false);
    }
  }

  const filteredPickerGames = pickerGames.filter((g) => {
    if (pickerStatus && g.status !== pickerStatus) return false;
    if (pickerCategoryId && g.categoryId !== pickerCategoryId) return false;
    if (pickerQ.trim()) {
      const needle = pickerQ.trim().toLowerCase();
      const titleEn = (g.title?.en ?? "").toLowerCase();
      const titleBn = (g.title?.bn ?? "").toLowerCase();
      if (!g.slug.toLowerCase().includes(needle) && !titleEn.includes(needle) && !titleBn.includes(needle)) {
        return false;
      }
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader
        title={t("navCollections")}
        breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navCollections") }]}
        actions={
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25"
          >
            <Plus size={14} /> {showCreate ? "Close Form" : "New Collection"}
          </button>
        }
      />

      {showCreate && (
        <form onSubmit={(e) => void createCollection(e)} className="rounded-2xl border border-violet-500/30 bg-[#131627] p-6 space-y-4">
          <h3 className="text-sm font-semibold text-white">Create Collection</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Title (English) *</span>
              <input
                required
                value={titleEn}
                onChange={(e) => {
                  setTitleEn(e.target.value);
                  if (!slugEdited) setSlug(slugify(e.target.value));
                }}
                placeholder="Weekend Arcade Hits"
                className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Title (Bangla)</span>
              <input
                value={titleBn}
                onChange={(e) => setTitleBn(e.target.value)}
                placeholder="সপ্তাহান্তের আর্কেড হিট"
                className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Slug *</span>
              <input
                required
                value={slug}
                onChange={(e) => { setSlugEdited(true); setSlug(e.target.value); }}
                placeholder="weekend-arcade-hits"
                className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 font-mono text-sm text-white focus:border-violet-400 focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Type *</span>
              <select
                value={colType}
                onChange={(e) => setColType(e.target.value as "manual" | "rule")}
                className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
              >
                <option value="manual">Manual (curated list)</option>
                <option value="rule">Rule-based (auto by tag)</option>
              </select>
            </label>
            {colType === "rule" && (
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs text-slate-400">Rule Tag Slug *</span>
                <div className="flex gap-2">
                  <input
                    required
                    value={ruleTagSlug}
                    onChange={(e) => setRuleTagSlug(e.target.value)}
                    placeholder="arcade"
                    list="studio-collection-tags"
                    className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 font-mono text-sm text-white focus:border-violet-400 focus:outline-none"
                  />
                  <datalist id="studio-collection-tags">
                    {tags.map((tg) => <option key={tg.id} value={tg.slug} />)}
                  </datalist>
                </div>
              </label>
            )}
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Description (English)</span>
              <input
                value={descEn}
                onChange={(e) => setDescEn(e.target.value)}
                className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Description (Bangla)</span>
              <input
                value={descBn}
                onChange={(e) => setDescBn(e.target.value)}
                className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none font-[var(--font-noto-bengali)]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-400">Sort Order</span>
              <input
                type="number"
                min={0}
                max={9999}
                value={sortOrder}
                onChange={(e) => setSortOrder(Number(e.target.value))}
                className="w-full rounded-xl border border-[#2d324d] bg-[#0f1120] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2 self-end pb-2 cursor-pointer">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="rounded" />
              <span className="text-sm text-slate-300">Active on portal</span>
            </label>
          </div>
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={busy} className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-5 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40">
              {busy ? "Creating…" : "Create Collection"}
            </button>
            <button type="button" onClick={() => setShowCreate(false)} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-4 py-2 text-sm text-slate-300 hover:border-violet-400">
              Cancel
            </button>
          </div>
        </form>
      )}

      {loading ? <LoadingSkeleton /> : (
        <div className="overflow-hidden rounded-2xl border border-[#262a42]">
          <table className="w-full text-sm">
            <thead className="bg-[#131627] text-xs text-slate-400"><tr><th className="px-4 py-3 text-left font-semibold">Title</th><th className="px-4 py-3 text-left font-semibold">Type</th><th className="px-4 py-3 text-left font-semibold">Games</th><th className="px-4 py-3 text-left font-semibold">Active</th><th className="px-4 py-3 text-right font-semibold">Actions</th></tr></thead>
            <tbody className="divide-y divide-[#1e2238]">
              {cols.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">{t("noRecordedData")}</td></tr>}
              {cols.map((col) => (
                <tr key={col.id} className="bg-[#10121f] hover:bg-[#131627]">
                  <td className="px-4 py-3 text-white">
                    <div>{col.title?.[locale] ?? col.title?.en}</div>
                    <div className="font-mono text-xs text-slate-500">{col.slug}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-400">{col.type}</td>
                  <td className="px-4 py-3 text-slate-400">{col.manualMemberCount}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void toggleActive(col)}
                      title={col.isActive ? "Click to deactivate" : "Click to activate"}
                      className="rounded-lg p-1 hover:bg-[#1a1e30]"
                    >
                      {col.isActive ? <CheckCircle2 size={15} className="text-emerald-400" /> : <XCircle size={15} className="text-slate-500" />}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {col.type === "manual" ? (
                        <button
                          type="button"
                          onClick={() => void openMemberPicker(col)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                            editingCol?.id === col.id
                              ? "border-violet-400 bg-violet-500/20 text-violet-200"
                              : "border-[#2d324d] bg-[#171a2b] text-slate-300 hover:border-violet-400"
                          }`}
                        >
                          <Users size={12} /> Members
                        </button>
                      ) : (
                        <span className="rounded-lg border border-[#262a42] bg-[#131627] px-2 py-1 text-[11px] text-slate-500">
                          Auto ({col.ruleTagSlug ?? "tag"})
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editingCol && (
        <div className="rounded-2xl border border-violet-500/30 bg-[#131627] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Manage Collection Members — {editingCol.title?.[locale] ?? editingCol.title?.en ?? editingCol.slug}
              </h3>
              <p className="text-xs text-slate-400">
                Search, filter, add/remove games, reorder positions, and save ({members.length} / 100).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={membersSaving}
                onClick={() => void saveMembers()}
                className="rounded-xl border border-violet-500/50 bg-violet-500/15 px-4 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
              >
                {membersSaving ? "Saving…" : "Save Members"}
              </button>
              <button
                type="button"
                onClick={() => setEditingCol(null)}
                className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs text-slate-300 hover:border-violet-400"
              >
                Close
              </button>
            </div>
          </div>

          {membersLoading ? <LoadingSkeleton /> : (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Left: Search & Filter Game Picker */}
              <div className="space-y-3 rounded-xl border border-[#262a42] bg-[#0f1120] p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Add Games</div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <div className="relative sm:col-span-1">
                    <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      value={pickerQ}
                      onChange={(e) => setPickerQ(e.target.value)}
                      placeholder="Search games…"
                      className="w-full rounded-lg border border-[#2d324d] bg-[#131627] pl-8 pr-2.5 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
                    />
                  </div>
                  <select
                    value={pickerStatus}
                    onChange={(e) => setPickerStatus(e.target.value)}
                    className="rounded-lg border border-[#2d324d] bg-[#131627] px-2.5 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
                  >
                    <option value="">All statuses</option>
                    <option value="published">published</option>
                    <option value="draft">draft</option>
                    <option value="unpublished">unpublished</option>
                  </select>
                  <select
                    value={pickerCategoryId}
                    onChange={(e) => setPickerCategoryId(e.target.value)}
                    className="rounded-lg border border-[#2d324d] bg-[#131627] px-2.5 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
                  >
                    <option value="">All categories</option>
                    {pickerCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name?.[locale] ?? cat.name?.en ?? cat.slug}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                  {filteredPickerGames.length === 0 && (
                    <p className="py-6 text-center text-xs text-slate-500">No matching games found.</p>
                  )}
                  {filteredPickerGames.map((g) => {
                    const alreadyAdded = members.some((m) => m.id === g.id);
                    return (
                      <div key={g.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#1e2238] bg-[#131627] px-3 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-white">{g.title?.[locale] ?? g.title?.en ?? g.slug}</div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500">
                            <span className="font-mono">{g.slug}</span>
                            <span>•</span>
                            <span>{g.status}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={alreadyAdded}
                          onClick={() => addMember(g)}
                          className="shrink-0 rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
                        >
                          {alreadyAdded ? "Added" : "Add"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right: Ordered Members List */}
              <div className="space-y-3 rounded-xl border border-[#262a42] bg-[#0f1120] p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Ordered Members ({members.length})
                </div>
                <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
                  {members.length === 0 && (
                    <p className="py-6 text-center text-xs text-slate-500">No games in this collection yet.</p>
                  )}
                  {members.map((m, idx) => (
                    <div key={m.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#1e2238] bg-[#131627] px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="w-6 shrink-0 text-center font-mono text-xs text-slate-500">#{idx + 1}</span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-white">{m.title?.[locale] ?? m.title?.en ?? m.slug}</div>
                          <div className="truncate font-mono text-[11px] text-slate-500">{m.slug}</div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveMember(idx, -1)}
                          title="Move up"
                          className="rounded p-1 text-slate-400 hover:bg-[#1a1e30] hover:text-white disabled:opacity-30"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === members.length - 1}
                          onClick={() => moveMember(idx, 1)}
                          title="Move down"
                          className="rounded p-1 text-slate-400 hover:bg-[#1a1e30] hover:text-white disabled:opacity-30"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeMember(m.id)}
                          title="Remove"
                          className="rounded p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// MEDIA LIBRARY PAGE
// ─────────────────────────────────────────────

type MediaItem = {
  id?: string;
  assetId: string;
  gameId: string;
  gameSlug: string;
  gameTitle?: string;
  gameStatus?: string;
  assetStatus?: "staged" | "published";
  kind: string;
  path: string;
  size: number;
  mimeType?: string;
  createdAt?: string;
  canDeletePackage?: boolean;
};

export function StudioMediaPage() {
  return <StudioGuard>{() => <MediaContent />}</StudioGuard>;
}

function MediaContent() {
  const { t } = useLocale();
  const { toasts, pushToast, dismissToast } = useToastState();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [kindFilter, setKindFilter] = useState("");
  const [q, setQ] = useState("");

  function load() {
    setLoading(true);
    const params = new URLSearchParams({ type: kindFilter || "all" });
    if (q) params.set("q", q);
    apiRequest<{ items: MediaItem[] }>(`/admin/media?${params}`)
      .then((r) => { setItems(r.items ?? []); setLoading(false); })
      .catch(() => { setError(true); setLoading(false); });
  }

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ type: kindFilter || "all" });
    if (q) params.set("q", q);
    apiRequest<{ items: MediaItem[] }>(`/admin/media?${params}`)
      .then((r) => { if (active) { setItems(r.items ?? []); setLoading(false); } })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, [kindFilter, q]);

  async function del(assetId: string) {
    if (!confirm("Delete this asset? This cannot be undone.")) return;
    try {
      await apiRequest(`/admin/media/${assetId}`, { method: "DELETE", headers: adminMutationHeaders() });
      pushToast("success", "Asset deleted.");
      load();
    } catch (err) { pushToast("error", err instanceof ApiError ? err.message : "Failed."); }
  }

  return (
    <div className="space-y-6">
      <ToastNotification toasts={toasts} onDismiss={dismissToast} />
      <PageHeader
        title={t("navMediaLibrary")}
        breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navMediaLibrary") }]}
      />
      <div className="flex flex-wrap gap-3">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input className="rounded-xl border border-[#2d324d] bg-[#171a2b] pl-9 pr-4 py-2 text-sm text-slate-200 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none" placeholder="Search media…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-2 text-sm text-slate-200 focus:border-violet-400 focus:outline-none" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="">All kinds</option>
          <option value="thumbnail">Thumbnail</option>
          <option value="gif">GIF Preview</option>
          <option value="video">Video</option>
          <option value="screenshot">Screenshot</option>
          <option value="asset">Asset Bundle</option>
        </select>
      </div>
      {loading ? <LoadingSkeleton /> : error ? <ErrorState message={t("loadError")} onRetry={load} /> : (
        <div className="overflow-hidden rounded-2xl border border-[#262a42]">
          <table className="w-full text-sm">
            <thead className="bg-[#131627] text-xs text-slate-400"><tr><th className="px-4 py-3 text-left font-semibold">Path</th><th className="px-4 py-3 text-left font-semibold hidden sm:table-cell">Game</th><th className="px-4 py-3 text-left font-semibold">Kind</th><th className="px-4 py-3 text-left font-semibold hidden md:table-cell">Size</th><th className="px-4 py-3 text-right font-semibold">Actions</th></tr></thead>
            <tbody className="divide-y divide-[#1e2238]">
              {items.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">{t("noRecordedData")}</td></tr>}
              {items.map((item) => (
                <tr key={item.id ?? `${item.assetId}:${item.path}`} className="bg-[#10121f] hover:bg-[#131627]">
                  <td className="px-4 py-3 font-mono text-xs text-slate-300 max-w-xs truncate">
                    {item.path}
                    {item.assetStatus === "staged" && (
                      <span className="ml-2 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-400">
                        {item.canDeletePackage ? "staged (deletable)" : "staged"}
                      </span>
                    )}
                    {item.assetStatus === "published" && (
                      <span className="ml-2 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">published</span>
                    )}
                  </td>
                  <td className="px-4 py-3 hidden sm:table-cell text-slate-400">{item.gameSlug}</td>
                  <td className="px-4 py-3 text-slate-400">{item.kind}</td>
                  <td className="px-4 py-3 hidden md:table-cell text-xs text-slate-500">{formatBytes(item.size)}</td>
                  <td className="px-4 py-3 text-right">
                    {item.canDeletePackage && <button type="button" onClick={() => void del(item.assetId)} aria-label={`Delete staged package ${item.assetId}`} className="rounded-lg p-1.5 text-slate-500 hover:text-rose-400"><Trash2 size={13} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// ANALYTICS PAGE
// ─────────────────────────────────────────────

type AnalyticsData = {
  days: number;
  totals: { views: number; launches: number; favorites: number };
  timeSeries: Array<{ date: string; launches: number; views: number; favorites: number }>;
  mostPlayedGames: Array<{ slug: string; title: Partial<Record<Locale, string>> | null; launches: number; views: number; favorites: number }>;
  categoryDistribution: Array<{ slug: string; name: Partial<Record<Locale, string>>; gameCount: number; publishedCount: number }>;
  uploadActivity: Array<{ date: string; count: number }>;
  publishActivity: Array<{ date: string; count: number }>;
};

export function StudioAnalyticsPage() {
  return <StudioGuard>{() => <AnalyticsContent />}</StudioGuard>;
}

function AnalyticsContent() {
  const { locale, t } = useLocale();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  function load() {
    setLoading(true);
    setError(false);
    apiRequest<AnalyticsData>(`/admin/analytics?days=${days}`)
      .then((d) => { setData(d); setLoading(false); })
      .catch(() => { setError(true); setLoading(false); });
  }

  useEffect(() => {
    let active = true;
    apiRequest<AnalyticsData>(`/admin/analytics?days=${days}`)
      .then((d) => { if (active) { setData(d); setError(false); setLoading(false); } })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, [days]);

  const maxActivity = data
    ? Math.max(1, ...data.timeSeries.map((r) => Math.max(r.views, r.launches, r.favorites)))
    : 1;
  const maxCategory = data
    ? Math.max(1, ...data.categoryDistribution.map((c) => c.gameCount))
    : 1;
  const totalUploads = data ? data.uploadActivity.reduce((acc, r) => acc + r.count, 0) : 0;
  const maxUploads = data
    ? Math.max(1, ...data.uploadActivity.map((r) => r.count), ...data.publishActivity.map((r) => r.count))
    : 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("navAnalytics")}
        breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navAnalytics") }]}
        actions={
          <div className="flex items-center gap-2">
            {([7, 30, 90] as const).map((d) => (
              <button key={d} type="button" onClick={() => setDays(d)} className={`rounded-xl border px-3 py-1.5 text-xs ${days === d ? "border-violet-500/50 bg-violet-500/15 text-violet-200" : "border-[#2d324d] bg-[#171a2b] text-slate-300"}`}>
                {d}d
              </button>
            ))}
          </div>
        }
      />

      {loading ? <LoadingSkeleton /> : error ? <ErrorState message={t("loadError")} onRetry={load} /> : !data ? null : (
        <div className="space-y-6">
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label={`Views (${days}d)`} value={data.totals.views.toLocaleString()} accent="sky" icon={<Eye size={18} />} />
            <StatCard label={`Launches (${days}d)`} value={data.totals.launches.toLocaleString()} accent="violet" icon={<Gamepad2 size={18} />} />
            <StatCard label={`Favorites (${days}d)`} value={data.totals.favorites.toLocaleString()} accent="amber" icon={<Heart size={18} />} />
            <StatCard label={`Asset Uploads (${days}d)`} value={totalUploads.toLocaleString()} accent="emerald" icon={<Upload size={18} />} />
          </div>

          {/* Time series multi-bar chart */}
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                <TrendingUp size={15} className="text-violet-400" /> Daily Player Activity ({days}d)
              </h3>
              <div className="flex items-center gap-4 text-xs text-slate-400">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-sky-400/80" /> Views</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-violet-400/90" /> Launches</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-rose-400/80" /> Favorites</span>
              </div>
            </div>
            {data.timeSeries.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">{t("noRecordedData")}</p>
            ) : (
              <div className="relative">
                <div className="flex items-end gap-1.5 h-44 overflow-x-auto pb-6 pt-2 border-b border-[#1e2238]">
                  {data.timeSeries.map((row) => (
                    <div
                      key={row.date}
                      className="group relative flex flex-1 min-w-[20px] items-end justify-center gap-0.5 h-full"
                      title={`${row.date}: ${row.views} views, ${row.launches} launches, ${row.favorites} favorites`}
                    >
                      <div className="w-2 rounded-t bg-sky-400/80 transition-all group-hover:bg-sky-300" style={{ height: `${Math.max(row.views > 0 ? 4 : 0, (row.views / maxActivity) * 140)}px` }} />
                      <div className="w-2 rounded-t bg-violet-400/90 transition-all group-hover:bg-violet-300" style={{ height: `${Math.max(row.launches > 0 ? 4 : 0, (row.launches / maxActivity) * 140)}px` }} />
                      <div className="w-2 rounded-t bg-rose-400/80 transition-all group-hover:bg-rose-300" style={{ height: `${Math.max(row.favorites > 0 ? 4 : 0, (row.favorites / maxActivity) * 140)}px` }} />
                      <span className="absolute -bottom-5 text-[10px] text-slate-500 whitespace-nowrap">{row.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Category Distribution */}
            <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
              <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
                <Layers size={15} className="text-emerald-400" /> Catalog by Category
              </h3>
              {data.categoryDistribution.length === 0 ? (
                <p className="text-sm text-slate-500">{t("noRecordedData")}</p>
              ) : (
                <div className="space-y-3">
                  {data.categoryDistribution.map((cat) => (
                    <div key={cat.slug} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-300">{cat.name?.[locale] ?? cat.name?.en ?? cat.slug}</span>
                        <span className="text-slate-400">{cat.publishedCount} published / {cat.gameCount} total</span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0f1120]">
                        <div className="h-full rounded-full bg-violet-500/40 relative" style={{ width: `${Math.max(2, (cat.gameCount / maxCategory) * 100)}%` }}>
                          <div className="h-full rounded-full bg-emerald-400/80" style={{ width: cat.gameCount > 0 ? `${(cat.publishedCount / cat.gameCount) * 100}%` : "0%" }} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Upload & Publish Activity */}
            <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
              <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
                <Upload size={15} className="text-amber-400" /> Studio Upload Activity ({days}d)
              </h3>
              {data.uploadActivity.length === 0 && data.publishActivity.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">{t("noRecordedData")}</p>
              ) : (
                <div className="flex items-end gap-2 h-36 overflow-x-auto pb-6 pt-2 border-b border-[#1e2238]">
                  {data.uploadActivity.map((row) => (
                    <div key={row.date} className="group relative flex flex-col items-center justify-end min-w-[24px] h-full" title={`${row.date}: ${row.count} uploads`}>
                      <div className="w-4 rounded-t bg-amber-400/80 transition-all group-hover:bg-amber-300" style={{ height: `${Math.max(4, (row.count / maxUploads) * 108)}px` }} />
                      <span className="absolute -bottom-5 text-[10px] text-slate-500 whitespace-nowrap">{row.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Top games */}
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
            <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-200">
              <BarChart2 size={15} className="text-sky-400" /> Most Played Games
            </h3>
            {data.mostPlayedGames.length === 0 ? (
              <p className="text-sm text-slate-500">{t("noRecordedData")}</p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-[#1e2238]">
                <table className="w-full text-sm">
                  <thead className="bg-[#0f1120] text-xs text-slate-500"><tr><th className="px-4 py-2 text-left">#</th><th className="px-4 py-2 text-left">Game</th><th className="px-4 py-2 text-right">Launches</th><th className="px-4 py-2 text-right">Views</th><th className="px-4 py-2 text-right">Favorites</th></tr></thead>
                  <tbody className="divide-y divide-[#1e2238]">
                    {data.mostPlayedGames.slice(0, 10).map((g, i) => (
                      <tr key={g.slug} className="bg-[#10121f]">
                        <td className="px-4 py-2 text-slate-500">{i + 1}</td>
                        <td className="px-4 py-2 text-slate-200">{g.title?.[locale] ?? g.title?.en ?? g.slug}</td>
                        <td className="px-4 py-2 text-right text-slate-200">{g.launches.toLocaleString()}</td>
                        <td className="px-4 py-2 text-right text-slate-400">{g.views.toLocaleString()}</td>
                        <td className="px-4 py-2 text-right text-slate-400">{g.favorites.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// AUDIT LOG PAGE
// ─────────────────────────────────────────────

export function StudioAuditLogPage() {
  return <StudioGuard>{() => <AuditLogContent />}</StudioGuard>;
}

function AuditLogContent() {
  const { locale, t } = useLocale();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [actionFilter, setActionFilter] = useState("");
  const [targetFilter, setTargetFilter] = useState("");
  const pageSize = 20;

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ limit: String(pageSize), page: String(page) });
    if (actionFilter) params.set("action", actionFilter);
    if (targetFilter) params.set("targetType", targetFilter);
    apiRequest<{ events: AuditEvent[]; total: number }>(`/admin/audit-events?${params}`)
      .then((r) => { if (active) { setEvents(r.events); setTotal(r.total ?? r.events.length); setLoading(false); } })
      .catch(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, actionFilter, targetFilter]);

  return (
    <div className="space-y-6">
      <PageHeader title={t("navAuditLog")} breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navAuditLog") }]} />
      <div className="flex flex-wrap gap-3">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input className="rounded-xl border border-[#2d324d] bg-[#171a2b] pl-9 pr-4 py-2 text-sm text-slate-200 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none" placeholder="Action…" value={actionFilter} onChange={(e) => { setPage(1); setActionFilter(e.target.value); }} />
        </div>
        <select className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-2 text-sm text-slate-200 focus:border-violet-400 focus:outline-none" value={targetFilter} onChange={(e) => { setPage(1); setTargetFilter(e.target.value); }}>
          <option value="">All targets</option>
          <option value="game">game</option>
          <option value="category">category</option>
          <option value="tag">tag</option>
          <option value="collection">collection</option>
          <option value="batch">batch</option>
        </select>
      </div>
      {loading ? <LoadingSkeleton /> : (
        <>
          <div className="overflow-hidden rounded-2xl border border-[#262a42]">
            <table className="w-full text-sm">
              <thead className="bg-[#131627] text-xs text-slate-400"><tr><th className="px-4 py-3 text-left font-semibold">Time</th><th className="px-4 py-3 text-left font-semibold">Action</th><th className="px-4 py-3 text-left font-semibold">Target</th><th className="px-4 py-3 text-left font-semibold hidden sm:table-cell">Actor</th></tr></thead>
              <tbody className="divide-y divide-[#1e2238]">
                {events.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">{t("noRecordedData")}</td></tr>}
                {events.map((ev) => (
                  <tr key={ev.id} className="bg-[#10121f] hover:bg-[#131627]">
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDisplayDate(ev.createdAt, locale)}</td>
                    <td className="px-4 py-3"><code className="text-violet-300">{ev.action}</code></td>
                    <td className="px-4 py-3 text-slate-400">{ev.targetType}{ev.targetId ? ` (${ev.targetId.slice(0, 8)})` : ""}</td>
                    <td className="px-4 py-3 hidden sm:table-cell text-slate-400">{ev.adminDisplayName ?? ev.adminEmail ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-slate-500">{total} events total</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40 hover:border-violet-400">Previous</button>
              <span className="text-sm text-slate-400">{page} / {Math.max(1, Math.ceil(total / pageSize))}</span>
              <button type="button" disabled={page * pageSize >= total} onClick={() => setPage((p) => p + 1)} className="rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40 hover:border-violet-400">Next</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// SETTINGS PAGE
// ─────────────────────────────────────────────

type SettingsData = {
  environment: string;
  storageDriver: string;
  previewConfigured: boolean;
  sessionTtlHours: number;
  webOrigin?: string;
  limits: {
    maxArchiveBytes: number;
    maxExpandedBytes: number;
    maxFiles: number;
    maxSingleHtmlBytes: number;
    maxFileBytes: number;
    maxThumbnailBytes?: number;
    maxPreviewVideoBytes?: number;
  };
  allowedExtensions: string[];
};

export function StudioSettingsPage() {
  return <StudioGuard>{() => <SettingsContent />}</StudioGuard>;
}

function SettingsContent() {
  const { t } = useLocale();
  const [data, setData] = useState<SettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<SettingsData>("/admin/settings")
      .then((d) => { if (active) { setData(d); setLoading(false); } })
      .catch(() => { if (active) { setError(true); setLoading(false); } });
    return () => { active = false; };
  }, []);

  function row(label: string, value: React.ReactNode) {
    return (
      <div className="flex items-center justify-between gap-4 border-b border-[#1e2238] py-3 last:border-0">
        <span className="text-sm text-slate-400">{label}</span>
        <span className="text-sm font-medium text-white text-right">{value}</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("navSettings")} breadcrumbs={[{ label: t("navOverview"), href: adminRoutes.dashboard() }, { label: t("navSettings") }]} />
      {loading ? <LoadingSkeleton /> : error ? <ErrorState message={t("loadError")} /> : !data ? null : (
        <div className="space-y-5">
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-200"><Server size={15} className="text-violet-400" /> Runtime</h3>
            {row("Environment", <code className="rounded bg-[#0f1120] px-2 py-0.5 text-xs">{data.environment}</code>)}
            {row("Storage Driver", <code className="rounded bg-[#0f1120] px-2 py-0.5 text-xs">{data.storageDriver}</code>)}
            {row("Preview Signing", data.previewConfigured ? <span className="flex items-center gap-1 text-emerald-400"><CheckCircle2 size={13} /> Enabled</span> : <span className="text-amber-400">Disabled</span>)}
            {row("Session TTL", `${data.sessionTtlHours}h (${data.sessionTtlHours * 3600}s)`)}
            {data.webOrigin ? row("Web Origin", <code className="rounded bg-[#0f1120] px-2 py-0.5 text-xs">{data.webOrigin}</code>) : null}
          </div>
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-200"><HardDrive size={15} className="text-sky-400" /> Upload Limits</h3>
            {row("Max ZIP (compressed)", formatBytes(data.limits.maxArchiveBytes))}
            {row("Max ZIP (expanded)", formatBytes(data.limits.maxExpandedBytes))}
            {row("Max files per ZIP", data.limits.maxFiles.toLocaleString())}
            {row("Max Single File", formatBytes(data.limits.maxFileBytes))}
            {row("Max Single HTML", formatBytes(data.limits.maxSingleHtmlBytes))}
            {row("Max Thumbnail", formatBytes(data.limits.maxThumbnailBytes ?? 5 * 1024 * 1024))}
            {row("Max Preview Video", formatBytes(data.limits.maxPreviewVideoBytes ?? 15 * 1024 * 1024))}
          </div>
          <div className="rounded-2xl border border-[#262a42] bg-[#131627] p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-200"><Globe2 size={15} className="text-emerald-400" /> Allowed Extensions</h3>
            <div className="flex flex-wrap gap-1.5">
              {data.allowedExtensions.map((ext) => (
                <span key={ext} className="rounded-full border border-[#2d324d] bg-[#0f1120] px-2.5 py-0.5 font-mono text-xs text-slate-300">{ext}</span>
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4">
            <div className="flex items-start gap-2">
              <Info size={15} className="mt-0.5 text-amber-400 shrink-0" />
              <p className="text-xs text-slate-400">These settings are read-only. To change server configuration, update environment variables and redeploy.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// UPLOAD WIZARD REDIRECT (points to /games/new)
// ─────────────────────────────────────────────

export function StudioUploadRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace(adminRoutes.newGame()); }, [router]);
  return null;
}
