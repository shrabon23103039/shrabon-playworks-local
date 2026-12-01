"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Eye,
  FileCode2,
  FolderArchive,
  FolderKanban,
  Gamepad2,
  History,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Plus,
  Settings,
  ShieldCheck,
  Smartphone,
  Tags,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { adminRoutes } from "@/lib/admin-routes";
import { adminMutationHeaders, apiRequest } from "@/lib/api";
import { resolveAdminPreviewPath, sandboxAttributesForEntry } from "@/lib/player-sandbox";
import type { AdminIdentity } from "@/lib/types";
import { useLocale } from "./locale-provider";
import { LanguageSwitcher } from "./site-shell";
import { ConfirmDialog, EmptyState } from "./ui-primitives";

export { ConfirmDialog, EmptyState };

export type ToastItem = {
  id: string;
  tone: "success" | "error" | "info";
  message: string;
};

export function useToastState() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  function pushToast(tone: ToastItem["tone"], message: string) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }

  function dismissToast(id: string) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  return { toasts, pushToast, dismissToast };
}

export function ToastNotification({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-2xl backdrop-blur-md ${
            toast.tone === "error"
              ? "border-rose-500/40 bg-[#24131d]/95 text-rose-100"
              : toast.tone === "success"
                ? "border-emerald-500/40 bg-[#10241d]/95 text-emerald-100"
                : "border-violet-500/40 bg-[#18172b]/95 text-slate-100"
          }`}
        >
          {toast.tone === "error" ? (
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-400" />
          ) : (
            <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-400" />
          )}
          <span className="flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-slate-400 hover:text-white"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function StatusBadge({
  status,
  label,
}: {
  status: "draft" | "published" | "unpublished" | "archived" | "valid" | "invalid" | "staged" | string;
  label?: string;
}) {
  const tone =
    status === "published" || status === "valid"
      ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
      : status === "draft" || status === "staged"
        ? "border-violet-400/35 bg-violet-500/15 text-violet-200"
        : status === "unpublished"
          ? "border-amber-400/35 bg-amber-500/12 text-amber-200"
          : status === "invalid"
            ? "border-rose-500/35 bg-rose-500/12 text-rose-300"
            : "border-slate-500/35 bg-slate-500/12 text-slate-300";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${tone}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
      {label ?? status}
    </span>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  accent = "violet",
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
  accent?: "violet" | "emerald" | "amber" | "sky" | "slate";
}) {
  const glow =
    accent === "emerald"
      ? "from-emerald-500/15 to-transparent border-emerald-500/25"
      : accent === "amber"
        ? "from-amber-500/15 to-transparent border-amber-500/25"
        : accent === "sky"
          ? "from-sky-500/15 to-transparent border-sky-500/25"
          : accent === "slate"
            ? "from-slate-500/15 to-transparent border-slate-600/30"
            : "from-violet-500/18 to-transparent border-violet-500/30";

  return (
    <div
      className={`rounded-2xl border bg-gradient-to-br ${glow} bg-[#141625] p-4 shadow-lg`}
    >
      <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        <span>{label}</span>
        {icon && <span className="text-violet-300">{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-bold tracking-tight text-white">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-400">{hint}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  breadcrumbs,
  actions,
}: {
  title: string;
  subtitle?: string;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 border-b border-[#2b2f48] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
            {breadcrumbs.map((crumb, index) => (
              <span key={`${crumb.label}-${index}`} className="inline-flex items-center gap-1.5">
                {index > 0 && <ChevronRight size={12} aria-hidden="true" />}
                {crumb.href ? (
                  <Link href={crumb.href} className="hover:text-violet-300">
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="text-slate-200">{crumb.label}</span>
                )}
              </span>
            ))}
          </nav>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="h-14 w-full animate-pulse rounded-xl border border-[#2a2e47] bg-[#181b2e]"
        />
      ))}
    </div>
  );
}

export function ErrorState({
  title,
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const { t } = useLocale();
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-950/20 p-6 text-rose-100"
    >
      <div className="flex items-center gap-2 text-base font-semibold text-rose-300">
        <AlertTriangle size={18} />
        <span>{title ?? t("loadError")}</span>
      </div>
      <p className="text-sm text-rose-200/90">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-3.5 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/25"
        >
          {t("retry")}
        </button>
      )}
    </div>
  );
}

export function ValidationSummary({
  valid,
  errors,
  warnings,
  title,
}: {
  valid: boolean;
  errors: string[];
  warnings: string[];
  title?: string;
}) {
  return (
    <div
      className={`rounded-2xl border p-4 ${
        valid
          ? "border-emerald-500/30 bg-emerald-950/20"
          : "border-rose-500/35 bg-rose-950/20"
      }`}
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        {valid ? (
          <CheckCircle2 size={16} className="text-emerald-400" />
        ) : (
          <AlertTriangle size={16} className="text-rose-400" />
        )}
        <span>{title ?? (valid ? "Validation Passed" : "Validation Issues Detected")}</span>
      </div>
      {errors.length > 0 && (
        <ul className="mt-2.5 list-disc space-y-1 pl-5 text-xs text-rose-200">
          {errors.map((err, i) => (
            <li key={i}>{err}</li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="mt-2.5 list-disc space-y-1 pl-5 text-xs text-amber-200">
          {warnings.map((warn, i) => (
            <li key={i}>{warn}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DataTable<T>({
  columns,
  rows,
  keyFn,
  emptyTitle,
  emptyCopy,
}: {
  columns: Array<{
    key: string;
    header: string;
    className?: string;
    render: (row: T) => ReactNode;
  }>;
  rows: T[];
  keyFn: (row: T) => string;
  emptyTitle?: string;
  emptyCopy?: string;
}) {
  if (rows.length === 0) {
    return (
      <EmptyState
        message={emptyCopy ?? emptyTitle ?? "Nothing matches the current filter."}
      />
    );
  }
  return (
    <div className="overflow-x-auto rounded-2xl border border-[#2b2f48] bg-[#141625]">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-[#2b2f48] bg-[#191c30] text-xs font-semibold uppercase tracking-wider text-slate-400">
            {columns.map((col) => (
              <th key={col.key} className={`px-4 py-3 ${col.className ?? ""}`}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#23273d]">
          {rows.map((row) => (
            <tr key={keyFn(row)} className="transition-colors hover:bg-[#1a1d32]">
              {columns.map((col) => (
                <td key={col.key} className={`px-4 py-3 align-middle ${col.className ?? ""}`}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UploadDropzone({
  title,
  subtitle,
  accept,
  multiple = false,
  directory = false,
  disabled = false,
  onFilesSelected,
}: {
  title: string;
  subtitle: string;
  accept?: string;
  multiple?: boolean;
  directory?: boolean;
  disabled?: boolean;
  onFilesSelected: (files: FileList) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!inputRef.current) return;
    if (directory) {
      inputRef.current.setAttribute("webkitdirectory", "");
      inputRef.current.setAttribute("directory", "");
    } else {
      inputRef.current.removeAttribute("webkitdirectory");
      inputRef.current.removeAttribute("directory");
    }
  }, [directory]);

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      onFilesSelected(event.dataTransfer.files);
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !disabled) {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      role="button"
      tabIndex={disabled ? -1 : 0}
      className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
        dragging
          ? "border-violet-400 bg-violet-500/15"
          : "border-[#363b5c] bg-[#151829] hover:border-violet-500/70 hover:bg-[#191c31]"
      } ${disabled ? "cursor-not-allowed opacity-55" : ""}`}
    >
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-500/35 bg-violet-500/15 text-violet-300">
        <Upload size={22} />
      </div>
      <div className="text-base font-semibold text-white">{title}</div>
      <div className="mt-1 max-w-md text-xs text-slate-400">{subtitle}</div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple || directory}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onFilesSelected(e.target.files);
          }
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function FileBrowser({
  files,
  maxVisible = 80,
}: {
  files: Array<{ path: string; size?: number }>;
  maxVisible?: number;
}) {
  const visible = files.slice(0, maxVisible);
  return (
    <div className="max-h-72 overflow-y-auto rounded-xl border border-[#2b2f48] bg-[#111320] p-3 font-mono text-xs text-slate-300">
      {visible.length === 0 ? (
        <div className="py-4 text-center text-slate-500">No files detected.</div>
      ) : (
        <ul className="space-y-1">
          {visible.map((file) => (
            <li key={file.path} className="flex items-center justify-between gap-3 rounded px-2 py-1 hover:bg-[#1a1d30]">
              <span className="truncate">{file.path}</span>
              {typeof file.size === "number" && (
                <span className="shrink-0 text-slate-500">
                  {file.size >= 1024 * 1024
                    ? `${(file.size / (1024 * 1024)).toFixed(2)} MiB`
                    : `${Math.max(1, Math.round(file.size / 1024))} KiB`}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {files.length > maxVisible && (
        <div className="mt-2 border-t border-[#23273d] pt-2 text-center text-[11px] text-slate-500">
          Showing {maxVisible} of {files.length} files
        </div>
      )}
    </div>
  );
}

export function GameCard({
  title,
  slug,
  status,
  category,
  packageType,
  thumbnailUrl,
  actions,
}: {
  title: string;
  slug: string;
  status: string;
  category?: string;
  packageType?: string;
  thumbnailUrl?: string | null;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-[#2b2f48] bg-[#141625] shadow-md">
      <div className="relative aspect-video w-full bg-[#0e101c]">
        {thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbnailUrl} alt={title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-slate-600">
            <Gamepad2 size={32} />
          </div>
        )}
        <div className="absolute right-2.5 top-2.5">
          <StatusBadge status={status} />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div>
          <div className="truncate font-semibold text-white">{title}</div>
          <div className="truncate text-xs text-slate-400">
            {slug} {category ? `· ${category}` : ""} {packageType ? `· ${packageType}` : ""}
          </div>
        </div>
        {actions && <div className="mt-auto flex flex-wrap gap-2 pt-2">{actions}</div>}
      </div>
    </div>
  );
}

export function GamePreview({
  entryPath,
  previewToken,
  title,
}: {
  entryPath: string;
  previewToken?: string;
  title: string;
}) {
  const { t } = useLocale();
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const gameOrigin = useMemo(
    () =>
      typeof window !== "undefined"
        ? (process.env.NEXT_PUBLIC_GAME_ORIGIN ?? "http://localhost:4002")
        : "",
    [],
  );
  const previewPath = resolveAdminPreviewPath(entryPath, previewToken);
  const frameSrc = previewPath && gameOrigin ? `${gameOrigin}${previewPath}` : "";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewport("desktop")}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
              viewport === "desktop"
                ? "border-violet-400 bg-violet-500/20 text-white"
                : "border-[#2f3450] bg-[#171a2b] text-slate-300"
            }`}
          >
            <Monitor size={14} /> {t("previewDesktop")}
          </button>
          <button
            type="button"
            onClick={() => setViewport("mobile")}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
              viewport === "mobile"
                ? "border-violet-400 bg-violet-500/20 text-white"
                : "border-[#2f3450] bg-[#171a2b] text-slate-300"
            }`}
          >
            <Smartphone size={14} /> {t("previewPhone")}
          </button>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
          <ShieldCheck size={14} className="text-emerald-400" />
          Isolated Origin Sandbox
        </span>
      </div>
      {frameSrc ? (
        <div className="flex justify-center rounded-2xl border border-[#2b2f48] bg-[#0a0c15] p-3">
          <iframe
            title={`${title} isolated preview`}
            src={frameSrc}
            sandbox={sandboxAttributesForEntry(entryPath)}
            referrerPolicy="no-referrer"
            className={
              viewport === "mobile"
                ? "h-[480px] w-[360px] rounded-xl border border-[#2b2f48] bg-black"
                : "h-[540px] w-full rounded-xl border border-[#2b2f48] bg-black"
            }
          />
        </div>
      ) : (
        <EmptyState
          message={t("noRecordedData")}
        />
      )}
    </div>
  );
}

export function MediaUploader({
  label,
  accept,
  kind,
  multiple = false,
  files,
  onAddFiles,
  onRemove,
}: {
  label: string;
  accept: string;
  kind: "image" | "video";
  multiple?: boolean;
  files: File[];
  onAddFiles: (selected: File[]) => void;
  onRemove: (index: number) => void;
}) {
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);

  useEffect(() => {
    return () => {
      for (const url of previews) URL.revokeObjectURL(url);
    };
  }, [previews]);

  return (
    <div className="rounded-2xl border border-[#2b2f48] bg-[#141625] p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          {kind === "video" ? (
            <Video size={16} className="text-violet-300" />
          ) : (
            <ImageIcon size={16} className="text-violet-300" />
          )}
          <span>{label}</span>
        </div>
        <label className="cursor-pointer rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/25">
          Browse
          <input
            type="file"
            accept={accept}
            multiple={multiple}
            className="sr-only"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onAddFiles(Array.from(e.target.files));
              }
              e.target.value = "";
            }}
          />
        </label>
      </div>

      {files.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#303552] bg-[#10121f] p-4 text-center text-xs text-slate-500">
          No {kind === "video" ? "video/GIF" : "image"} selected.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {files.map((file, idx) => (
            <div
              key={`${file.name}-${idx}`}
              className="overflow-hidden rounded-xl border border-[#2b2f48] bg-[#0e101c]"
            >
              {previews[idx] &&
                (kind === "video" && /\.(mp4|webm)$/i.test(file.name) ? (
                  <video
                    src={previews[idx]}
                    controls
                    muted
                    playsInline
                    className="h-36 w-full bg-black object-cover"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previews[idx]}
                    alt={file.name}
                    className="h-36 w-full object-cover"
                  />
                ))}
              <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="truncate text-slate-300">
                  {file.name} ({Math.max(1, Math.round(file.size / 1024))} KiB)
                </span>
                <button
                  type="button"
                  onClick={() => onRemove(idx)}
                  aria-label={`Remove ${file.name}`}
                  className="rounded p-1 text-rose-300 hover:bg-rose-500/15"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function StudioSidebar({
  mobileOpen,
  onCloseMobile,
}: {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const { t } = useLocale();
  const pathname = usePathname();

  const navItems: Array<{ href: string; label: string; icon: ReactNode; exact?: boolean }> = [
    { href: adminRoutes.dashboard(), label: t("navOverview"), icon: <LayoutDashboard size={16} />, exact: true },
    { href: adminRoutes.games(), label: t("navCatalog"), icon: <Gamepad2 size={16} /> },
    { href: adminRoutes.newGame(), label: t("navAddNewGame"), icon: <Plus size={16} /> },
    { href: adminRoutes.bulkImport(), label: t("navBulkImport"), icon: <FolderArchive size={16} /> },
    { href: adminRoutes.categories(), label: t("navCategories"), icon: <FolderKanban size={16} /> },
    { href: adminRoutes.tags(), label: t("navTags"), icon: <Tags size={16} /> },
    { href: adminRoutes.collections(), label: t("navCollections"), icon: <Layers size={16} /> },
    { href: adminRoutes.media(), label: t("navMediaLibrary"), icon: <ImageIcon size={16} /> },
    { href: adminRoutes.analytics(), label: t("navAnalytics"), icon: <BarChart3 size={16} /> },
    { href: adminRoutes.auditLog(), label: t("navAuditLog"), icon: <History size={16} /> },
    { href: adminRoutes.settings(), label: t("navSettings"), icon: <Settings size={16} /> },
  ];

  const navList = (
    <nav aria-label={t("adminTitle")} className="flex flex-col gap-1 p-3">
      {navItems.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onCloseMobile}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
              active
                ? "border border-violet-500/40 bg-violet-500/18 text-white shadow-sm"
                : "border border-transparent text-slate-300 hover:bg-[#1c1f35] hover:text-white"
            }`}
          >
            <span className={active ? "text-violet-300" : "text-slate-400"}>{item.icon}</span>
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <>
      <aside className="hidden w-64 shrink-0 border-r border-[#262a42] bg-[#121422] lg:block">
        {navList}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={onCloseMobile} />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-[#2b2f48] bg-[#121422]">
            <div className="flex items-center justify-between border-b border-[#262a42] px-4 py-3">
              <span className="text-sm font-bold text-white">{t("adminTitle")}</span>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-[#1e2238] hover:text-white"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{navList}</div>
          </aside>
        </div>
      )}
    </>
  );
}

export function StudioHeader({
  admin,
  onOpenMobileNav,
  onSignOut,
}: {
  admin?: AdminIdentity;
  onOpenMobileNav: () => void;
  onSignOut: () => void;
}) {
  const { t } = useLocale();
  return (
    <header className="sticky top-0 z-30 border-b border-[#262a42] bg-[#10121f]/95 backdrop-blur-md">
      <div className="flex h-16 items-center justify-between gap-4 px-4 lg:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
            className="inline-flex rounded-xl border border-[#2d324d] bg-[#171a2b] p-2 text-slate-200 hover:border-violet-400 lg:hidden"
          >
            <Menu size={18} />
          </button>
          <Link href={adminRoutes.dashboard()} className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-400/40 bg-gradient-to-br from-violet-600/30 to-sky-500/20 text-violet-200">
              <Activity size={18} />
            </span>
            <div>
              <div className="text-sm font-bold tracking-tight text-white">
                {t("brand")} · Studio
              </div>
              <div className="hidden text-[11px] text-slate-400 sm:block">
                Admin Operations & Game Hosting
              </div>
            </div>
          </Link>
        </div>

        <div className="flex items-center gap-2.5">
          {admin && (
            <span className="hidden rounded-full border border-[#2e334f] bg-[#171a2b] px-3 py-1 text-xs text-slate-300 md:inline-flex">
              {admin.displayName} ({admin.email})
            </span>
          )}
          <LanguageSwitcher />
          <Link
            href="/"
            className="hidden items-center gap-1.5 rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-violet-400 sm:inline-flex"
          >
            <Eye size={14} /> {t("backToPortal")}
          </Link>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#2d324d] bg-[#171a2b] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-rose-400/60 hover:text-rose-200"
          >
            <LogOut size={14} /> {t("signOut")}
          </button>
        </div>
      </div>
    </header>
  );
}

export function StudioLayout({
  admin,
  children,
}: {
  admin?: AdminIdentity;
  children: ReactNode;
}) {
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function signOut() {
    try {
      await apiRequest("/admin/session", {
        method: "DELETE",
        headers: adminMutationHeaders(),
      });
    } finally {
      router.replace(adminRoutes.login());
    }
  }

  return (
    <div className="min-h-screen bg-[#0c0e18] text-[#f5f5fa]">
      <StudioHeader
        admin={admin}
        onOpenMobileNav={() => setMobileOpen(true)}
        onSignOut={() => void signOut()}
      />
      <div className="flex min-h-[calc(100vh-4rem)]">
        <StudioSidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

export const UploadIcon = FileCode2;
