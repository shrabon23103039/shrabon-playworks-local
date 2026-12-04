"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  FileCode2,
  FolderKanban,
  History,
  Layers,
  Monitor,
  Plus,
  Smartphone,
  Tags,
  Upload,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { adminRoutes } from "@/lib/admin-routes";
import { adminMutationHeaders, ApiError, apiRequest } from "@/lib/api";
import { formatDisplayDate } from "@/lib/localization";
import { resolveAdminPreviewPath, sandboxAttributesForEntry } from "@/lib/player-sandbox";
import type { Locale } from "@/lib/types";
import { AdminGuard } from "./admin-pages";
import { useLocale } from "./locale-provider";
import { EmptyState } from "./ui-primitives";

type AdminCategoryRow = {
  id: string;
  slug: string;
  name: Record<Locale, string>;
  description?: Partial<Record<Locale, string>>;
  icon?: string;
  sortOrder?: number;
  isActive?: boolean;
  gameCount?: number;
};

type AdminTagRow = {
  id: string;
  slug: string;
  label: Record<Locale, string>;
  gameCount?: number;
};

type AdminCollectionRow = {
  id: string;
  slug: string;
  title: Record<Locale, string>;
  description?: Partial<Record<Locale, string>>;
  type: "manual" | "rule";
  ruleTagSlug: string | null;
  sortOrder: number;
  isActive: boolean;
  manualMemberCount: number;
};

type AdminGameSummary = {
  id: string;
  slug: string;
  title: Record<Locale, string>;
  status: string;
  entryPath: string;
};

type ValidationReport = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  bytes: number;
  sha256: string;
};

type AuditEventRow = {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  adminEmail: string | null;
  adminDisplayName: string | null;
};

function slugifyTitle(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

async function sha256HexClient(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function SingleHtmlWizardPage() {
  return <AdminGuard>{() => <SingleHtmlWizardContent />}</AdminGuard>;
}

function SingleHtmlWizardContent() {
  const router = useRouter();
  const { locale, t } = useLocale();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [file, setFile] = useState<File | null>(null);
  const [fileHash, setFileHash] = useState("");
  const [categories, setCategories] = useState<AdminCategoryRow[]>([]);
  const [existingTags, setExistingTags] = useState<AdminTagRow[]>([]);
  const [titleEn, setTitleEn] = useState("");
  const [titleBn, setTitleBn] = useState("");
  const [slug, setSlug] = useState("");
  const [shortEn, setShortEn] = useState("");
  const [shortBn, setShortBn] = useState("");
  const [descEn, setDescEn] = useState("");
  const [descBn, setDescBn] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [tags, setTags] = useState("");
  const [difficulty, setDifficulty] = useState<"" | "easy" | "medium" | "hard">("medium");
  const [avgMinutes, setAvgMinutes] = useState("3");
  const [featured, setFeatured] = useState(false);

  const [gameId, setGameId] = useState<string | null>(null);
  const [entryPath, setEntryPath] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState<string | undefined>();
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [previewFrame, setPreviewFrame] = useState<"phone" | "desktop">("phone");
  const [previewLang, setPreviewLang] = useState<Locale>(locale);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    void Promise.all([
      apiRequest<{ categories: AdminCategoryRow[] }>("/admin/categories"),
      apiRequest<{ tags: AdminTagRow[] }>("/admin/tags?limit=100"),
    ]).then(([catRes, tagRes]) => {
      setCategories(catRes.categories);
      setExistingTags(tagRes.tags);
      if (catRes.categories[0]) setCategoryId(catRes.categories[0].id);
    }).catch(() => {});
  }, []);

  async function onPickFile(picked: File | undefined) {
    if (!picked) return;
    setFile(picked);
    setErrorMsg("");
    setFeedback("");
    setReport(null);
    const hash = await sha256HexClient(picked);
    setFileHash(hash);
    if (!titleEn) {
      const base = picked.name.replace(/\.html?$/i, "").replace(/[-_]+/g, " ");
      const formatted = base.replace(/\b\w/g, (c) => c.toUpperCase());
      setTitleEn(formatted);
      setSlug(slugifyTitle(base));
      setShortEn(`${formatted} HTML5 browser game.`);
      setDescEn(`Play ${formatted} directly in your browser.`);
    }
    setStep(2);
  }

  async function createDraftAndValidateUpload() {
    if (!file || !categoryId || !slug || !titleEn || !shortEn || !descEn) {
      setErrorMsg(t("requiredFields"));
      return;
    }
    setBusy(true);
    setErrorMsg("");
    setFeedback("");
    try {
      let targetGameId = gameId;
      if (!targetGameId) {
        const created = await apiRequest<{ id: string }>("/admin/games", {
          method: "POST",
          headers: adminMutationHeaders(),
          body: JSON.stringify({
            slug: slug.trim(),
            title: { en: titleEn.trim(), bn: titleBn.trim() || undefined },
            shortDescription: { en: shortEn.trim(), bn: shortBn.trim() || undefined },
            description: { en: descEn.trim(), bn: descBn.trim() || undefined },
            instructions: {},
            tags: tags.split(",").map((item) => item.trim()).filter(Boolean),
            categoryId,
            entryPath: "/games/meteor-dash/index.html",
            packageType: "single_html",
            aspectRatio: "3:4",
            orientation: "portrait",
            difficulty: difficulty || null,
            avgSessionMinutes: avgMinutes ? Number(avgMinutes) : null,
            featured,
          }),
        });
        targetGameId = created.id;
        setGameId(targetGameId);
      }

      const headers = new Headers(adminMutationHeaders());
      headers.set("Content-Type", "text/html");
      const uploadRes = await fetch(`/api/v1/admin/games/${targetGameId}/assets/single`, {
        method: "POST",
        headers,
        credentials: "same-origin",
        body: file,
      });
      const uploadBody = await uploadRes.json() as {
        entryPath?: string;
        validationReport?: ValidationReport;
        message?: string;
      };
      if (uploadBody.validationReport) {
        setReport(uploadBody.validationReport);
      }
      if (!uploadRes.ok || !uploadBody.entryPath) {
        setErrorMsg(uploadBody.message ?? t("operationFailure"));
        return;
      }
      setEntryPath(uploadBody.entryPath);
      await apiRequest(`/admin/games/${targetGameId}`, {
        method: "PATCH",
        headers: adminMutationHeaders(),
        body: JSON.stringify({
          slug: slug.trim(),
          title: { en: titleEn.trim(), bn: titleBn.trim() || undefined },
          shortDescription: { en: shortEn.trim(), bn: shortBn.trim() || undefined },
          description: { en: descEn.trim(), bn: descBn.trim() || undefined },
          instructions: {},
          tags: tags.split(",").map((item) => item.trim()).filter(Boolean),
          categoryId,
          entryPath: uploadBody.entryPath,
          packageType: "single_html",
          aspectRatio: "3:4",
          orientation: "portrait",
          difficulty: difficulty || null,
          avgSessionMinutes: avgMinutes ? Number(avgMinutes) : null,
          featured,
        }),
      });
      const previewRes = await apiRequest<{ previewToken?: string }>(`/admin/games/${targetGameId}/preview`);
      setPreviewToken(previewRes.previewToken);
      setFeedback(t("uploadSuccess"));
      setStep(4);
    } catch (error) {
      setErrorMsg(error instanceof ApiError ? error.message : t("operationFailure"));
    } finally {
      setBusy(false);
    }
  }

  async function publishDraft() {
    if (!gameId) return;
    setBusy(true);
    setErrorMsg("");
    try {
      await apiRequest(`/admin/games/${gameId}/validate`, { method: "POST", headers: adminMutationHeaders() });
      await apiRequest(`/admin/games/${gameId}/publish`, { method: "POST", headers: adminMutationHeaders() });
      setFeedback(t("publishSuccess"));
      router.push(adminRoutes.editGame(gameId));
    } catch (error) {
      setErrorMsg(error instanceof ApiError ? error.message : t("operationFailure"));
    } finally {
      setBusy(false);
    }
  }

  const previewUrl = entryPath ? resolveAdminPreviewPath(entryPath, previewToken) : undefined;
  const gameOrigin = process.env.NEXT_PUBLIC_GAME_ORIGIN ?? "http://localhost:4002";

  return (
    <>
      <div className="admin-toolbar">
        <div>
          <h1 className="admin-heading">{t("navUploadWizard")}</h1>
          <p className="admin-subtitle" style={{ marginBottom: 0 }}>{t("uploadSingleHtmlHelp")}</p>
        </div>
      </div>

      <div className="workflow-bar" role="tablist" aria-label={t("navUploadWizard")}>
        <button type="button" className={`workflow-step ${step === 1 ? "active" : file ? "done" : ""}`} onClick={() => setStep(1)}>
          {t("wizardStepUpload")}
        </button>
        <button type="button" className={`workflow-step ${step === 2 ? "active" : report?.valid ? "done" : ""}`} onClick={() => file && setStep(2)}>
          {t("wizardStepValidation")}
        </button>
        <button type="button" className={`workflow-step ${step === 3 ? "active" : gameId ? "done" : ""}`} onClick={() => file && setStep(3)}>
          {t("wizardStepDetails")}
        </button>
        <button type="button" className={`workflow-step ${step === 4 ? "active" : ""}`} onClick={() => entryPath && setStep(4)}>
          {t("wizardStepPreview")}
        </button>
      </div>

      {errorMsg && <p className="form-error" role="alert" style={{ marginBottom: 14 }}>{errorMsg}</p>}
      {feedback && <p className="form-success" role="status" style={{ marginBottom: 14 }}>{feedback}</p>}

      {step === 1 && (
        <section className="admin-card">
          <label className="wizard-dropzone">
            <Upload size={28} aria-hidden="true" />
            <strong>{t("dropHtmlHere")}</strong>
            <span className="editor-help">{t("uploadSingleHtmlHelp")}</span>
            <input
              type="file"
              accept=".html,text/html"
              onChange={(event) => void onPickFile(event.currentTarget.files?.[0])}
            />
          </label>
        </section>
      )}

      {(step === 2 || step === 3) && file && (
        <section className="admin-card editor-form">
          <div className="wizard-file-meta">
            <div>
              <strong><FileCode2 size={16} aria-hidden="true" style={{ verticalAlign: "text-bottom", marginRight: 6 }} />{file.name}</strong>
              <small>{file.size} bytes · SHA-256: <code>{fileHash.slice(0, 16)}…</code></small>
            </div>
            <button type="button" className="button button-secondary button-sm" onClick={() => setStep(step === 2 ? 3 : 2)}>
              {step === 2 ? t("wizardStepDetails") : t("wizardStepValidation")}
            </button>
          </div>

          {report && (
            <div className={`validation-box ${report.valid ? "is-valid" : "is-invalid"}`}>
              <strong>
                {report.valid ? <CheckCircle2 size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
                <span>{report.valid ? t("validationPassed") : t("validationFailed")}</span>
              </strong>
              {report.errors.length > 0 && (
                <ul>
                  {report.errors.map((err) => <li key={err}>{err}</li>)}
                </ul>
              )}
              {report.warnings.length > 0 && (
                <ul className="validation-warnings">
                  {report.warnings.map((warn) => <li key={warn}>{warn}</li>)}
                </ul>
              )}
            </div>
          )}

          <div className="editor-grid">
            <label>
              {t("titleLabel")} (EN)
              <input value={titleEn} onChange={(e) => setTitleEn(e.target.value)} required />
            </label>
            <label lang="bn">
              {t("titleLabel")} (বাংলা)
              <input value={titleBn} onChange={(e) => setTitleBn(e.target.value)} />
            </label>
            <label>
              {t("slugLabel")}
              <input value={slug} onChange={(e) => setSlug(e.target.value)} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required />
            </label>
            <label>
              {t("categoryLabel")}
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name[locale] ?? cat.name.en}</option>
                ))}
              </select>
            </label>
            <label>
              {t("shortLabel")} (EN)
              <input value={shortEn} onChange={(e) => setShortEn(e.target.value)} required />
            </label>
            <label lang="bn">
              {t("shortLabel")} (বাংলা)
              <input value={shortBn} onChange={(e) => setShortBn(e.target.value)} />
            </label>
            <label className="span-two">
              {t("descriptionLabel")} (EN)
              <textarea value={descEn} onChange={(e) => setDescEn(e.target.value)} rows={2} required />
            </label>
            <label className="span-two" lang="bn">
              {t("descriptionLabel")} (বাংলা)
              <textarea value={descBn} onChange={(e) => setDescBn(e.target.value)} rows={2} />
            </label>
            <label>
              {t("tagsLabel")}
              <input
                list="existing-tag-suggestions"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder={t("tagAutocompletePlaceholder")}
              />
              <datalist id="existing-tag-suggestions">
                {existingTags.map((tag) => <option key={tag.id} value={tag.slug} />)}
              </datalist>
            </label>
            <label>
              {t("difficultyLabel")}
              <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </label>
            <label>
              {t("avgMinutesLabel")}
              <input type="number" min={1} max={120} value={avgMinutes} onChange={(e) => setAvgMinutes(e.target.value)} />
            </label>
            <label className="checkbox-inline">
              <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
              <span>{t("featured")}</span>
            </label>
          </div>

          <div className="editor-actions">
            <button type="button" className="button button-primary" disabled={busy} onClick={() => void createDraftAndValidateUpload()}>
              {busy ? t("saving") : t("wizardStepPreview")}
            </button>
          </div>
        </section>
      )}

      {step === 4 && previewUrl && entryPath && (
        <section className="admin-card">
          <div className="admin-toolbar">
            <div className="row-actions">
              <button
                type="button"
                className={`button button-sm ${previewFrame === "phone" ? "button-primary" : "button-secondary"}`}
                onClick={() => setPreviewFrame("phone")}
              >
                <Smartphone size={14} aria-hidden="true" />
                <span>{t("previewPhone")}</span>
              </button>
              <button
                type="button"
                className={`button button-sm ${previewFrame === "desktop" ? "button-primary" : "button-secondary"}`}
                onClick={() => setPreviewFrame("desktop")}
              >
                <Monitor size={14} aria-hidden="true" />
                <span>{t("previewDesktop")}</span>
              </button>
              <button
                type="button"
                className="button button-secondary button-sm"
                onClick={() => setPreviewLang((prev) => (prev === "en" ? "bn" : "en"))}
              >
                <span>{previewLang.toUpperCase()}</span>
              </button>
            </div>
            <div className="row-actions">
              {gameId && (
                <Link className="button button-secondary button-sm" href={adminRoutes.editGame(gameId)}>
                  {t("saveDraft")}
                </Link>
              )}
              <button type="button" className="button button-primary button-sm" disabled={busy} onClick={() => void publishDraft()}>
                {t("publish")}
              </button>
            </div>
          </div>

          <div className={previewFrame === "phone" ? "preview-frame-phone" : "preview-frame-desktop"}>
            <iframe
              key={`${previewUrl}-${previewLang}`}
              className="game-frame"
              src={`${gameOrigin}${previewUrl}?lang=${previewLang}`}
              title={titleEn || "Single HTML Preview"}
              sandbox={sandboxAttributesForEntry(entryPath)}
              allow="fullscreen"
              referrerPolicy="no-referrer"
            />
          </div>
        </section>
      )}
    </>
  );
}

export function AdminBulkImportPage() {
  return <AdminGuard>{() => <AdminBulkImportContent />}</AdminGuard>;
}

function AdminBulkImportContent() {
  const { t } = useLocale();
  const [manifestText, setManifestText] = useState("[]");
  const [dryRunResult, setDryRunResult] = useState<{
    valid: boolean;
    summary: { create: number; update: number; invalid: number };
    results: Array<{ slug: string; action: string; errors: string[]; warnings: string[] }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [feedback, setFeedback] = useState("");

  async function submitImport(dryRun: boolean) {
    setBusy(true);
    setErrorMsg("");
    setFeedback("");
    try {
      const items = JSON.parse(manifestText) as unknown[];
      const res = await apiRequest<NonNullable<typeof dryRunResult>>("/admin/import/games", {
        method: "POST",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ dryRun, items }),
      });
      setDryRunResult(res);
      if (!dryRun && res.valid) {
        setFeedback(t("saveSuccess"));
      }
    } catch (error) {
      setErrorMsg(error instanceof ApiError ? error.message : t("operationFailure"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="admin-toolbar">
        <div>
          <h1 className="admin-heading">{t("bulkImportTitle")}</h1>
          <p className="admin-subtitle" style={{ marginBottom: 0 }}>{t("bulkImportSubtitle")}</p>
        </div>
      </div>

      <section className="admin-card editor-form">
        <label>
          JSON Manifest (`items[]`)
          <textarea
            rows={10}
            value={manifestText}
            onChange={(e) => setManifestText(e.target.value)}
            placeholder='[{"slug":"example-game","title":{"en":"Example"},"shortDescription":{"en":"Short"},"description":{"en":"Desc"},"categorySlug":"arcade","tags":["arcade"],"html":"<!doctype html>..."}]'
          />
        </label>
        {errorMsg && <p className="form-error" role="alert">{errorMsg}</p>}
        {feedback && <p className="form-success" role="status">{feedback}</p>}
        <div className="editor-actions">
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => void submitImport(true)}>
            {t("runDryRun")}
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={busy || !dryRunResult?.valid}
            onClick={() => void submitImport(false)}
          >
            {t("importValidDrafts")}
          </button>
        </div>
      </section>

      {dryRunResult && (
        <section className="section-block">
          <div className="admin-grid" style={{ marginBottom: 16 }}>
            <div className="admin-stat"><span>Create</span><strong>{dryRunResult.summary.create}</strong></div>
            <div className="admin-stat"><span>Update</span><strong>{dryRunResult.summary.update}</strong></div>
            <div className="admin-stat"><span>Invalid</span><strong>{dryRunResult.summary.invalid}</strong></div>
            <div className="admin-stat"><span>Status</span><strong>{dryRunResult.valid ? "READY" : "BLOCKED"}</strong></div>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>{t("slugLabel")}</th>
                  <th>{t("actions")}</th>
                  <th>{t("validationReportTitle")}</th>
                </tr>
              </thead>
              <tbody>
                {dryRunResult.results.map((row) => (
                  <tr key={row.slug}>
                    <td>{row.slug}</td>
                    <td><span className={`status-pill ${row.action === "invalid" ? "draft" : "published"}`}>{row.action}</span></td>
                    <td>{row.errors.length ? row.errors.join("; ") : row.warnings.length ? row.warnings.join("; ") : "OK"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

export function AdminCategoriesPage() {
  return <AdminGuard>{() => <AdminCategoriesContent />}</AdminGuard>;
}

function AdminCategoriesContent() {
  const { locale, t } = useLocale();
  const [categories, setCategories] = useState<AdminCategoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [nameBn, setNameBn] = useState("");
  const [descEn, setDescEn] = useState("");
  const [descBn, setDescBn] = useState("");
  const [icon, setIcon] = useState("gamepad-2");
  const [sortOrder, setSortOrder] = useState("1");
  const [isActive, setIsActive] = useState(true);
  const [feedback, setFeedback] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    apiRequest<{ categories: AdminCategoryRow[] }>("/admin/categories")
      .then((res) => {
        if (active) setCategories(res.categories);
      })
      .catch(() => {
        if (active) setErrorMsg(t("adminError"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload, t]);

  function startEdit(cat: AdminCategoryRow) {
    setEditingId(cat.id);
    setSlug(cat.slug);
    setNameEn(cat.name?.en ?? "");
    setNameBn(cat.name?.bn ?? "");
    setDescEn(cat.description?.en ?? "");
    setDescBn(cat.description?.bn ?? "");
    setIcon(cat.icon ?? "gamepad-2");
    setSortOrder(String(cat.sortOrder ?? 0));
    setIsActive(cat.isActive ?? true);
  }

  async function saveCategory(event: FormEvent) {
    event.preventDefault();
    setErrorMsg("");
    setFeedback("");
    try {
      const payload = {
        slug: slug.trim(),
        name: { en: nameEn.trim(), bn: nameBn.trim() || undefined },
        description: { en: descEn.trim() || undefined, bn: descBn.trim() || undefined },
        icon: icon.trim() || "gamepad-2",
        sortOrder: Number(sortOrder) || 0,
        isActive,
      };
      if (editingId) {
        await apiRequest(`/admin/categories/${editingId}`, {
          method: "PATCH",
          headers: adminMutationHeaders(),
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest("/admin/categories", {
          method: "POST",
          headers: adminMutationHeaders(),
          body: JSON.stringify(payload),
        });
      }
      setEditingId(null);
      setSlug("");
      setNameEn("");
      setNameBn("");
      setDescEn("");
      setDescBn("");
      setFeedback(t("saveSuccess"));
      setReload((value) => value + 1);
    } catch (error) {
      setErrorMsg(error instanceof ApiError ? error.message : t("operationFailure"));
    }
  }

  return (
    <>
      <div className="admin-toolbar">
        <div>
          <h1 className="admin-heading">{t("navCategories")}</h1>
        </div>
      </div>

      <form className="admin-card editor-form" onSubmit={(e) => void saveCategory(e)} style={{ marginBottom: 24 }}>
        <h2>{editingId ? t("editCategory") : t("createCategory")}</h2>
        <div className="editor-grid">
          <label>{t("slugLabel")}<input value={slug} onChange={(e) => setSlug(e.target.value)} required /></label>
          <label>{t("iconLabel")}<input value={icon} onChange={(e) => setIcon(e.target.value)} required /></label>
          <label>{t("titleLabel")} (EN)<input value={nameEn} onChange={(e) => setNameEn(e.target.value)} required /></label>
          <label lang="bn">{t("titleLabel")} (বাংলা)<input value={nameBn} onChange={(e) => setNameBn(e.target.value)} /></label>
          <label>{t("descriptionLabel")} (EN)<input value={descEn} onChange={(e) => setDescEn(e.target.value)} /></label>
          <label lang="bn">{t("descriptionLabel")} (বাংলা)<input value={descBn} onChange={(e) => setDescBn(e.target.value)} /></label>
          <label>{t("sortOrderLabel")}<input type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} /></label>
          <label className="checkbox-inline">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            <span>{t("activeLabel")}</span>
          </label>
        </div>
        {errorMsg && <p className="form-error" role="alert">{errorMsg}</p>}
        {feedback && <p className="form-success" role="status">{feedback}</p>}
        <div className="editor-actions">
          <button type="submit" className="button button-primary">{editingId ? t("saveDraft") : t("createCategory")}</button>
          {editingId && (
            <button type="button" className="button button-secondary" onClick={() => setEditingId(null)}>{t("cancel")}</button>
          )}
        </div>
      </form>

      {loading ? <EmptyState role="status" message={t("loading")} /> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{t("titleLabel")}</th>
                <th>{t("iconLabel")}</th>
                <th>{t("sortOrderLabel")}</th>
                <th>{t("adminGames")}</th>
                <th>{t("status")}</th>
                <th>{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat) => (
                <tr key={cat.id}>
                  <td>{cat.name?.[locale] ?? cat.name?.en}<span className="admin-slug-sub">{cat.slug}</span></td>
                  <td>{cat.icon ?? "gamepad-2"}</td>
                  <td>{cat.sortOrder ?? 0}</td>
                  <td>{cat.gameCount ?? 0}</td>
                  <td><span className={`status-pill ${cat.isActive ? "published" : "unpublished"}`}>{cat.isActive ? t("activeLabel") : t("hiddenLabel")}</span></td>
                  <td>
                    <button type="button" className="button button-secondary button-sm" onClick={() => startEdit(cat)}>{t("edit")}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function AdminTagsPage() {
  return <AdminGuard>{() => <AdminTagsContent />}</AdminGuard>;
}

function AdminTagsContent() {
  const { locale, t } = useLocale();
  const [tags, setTags] = useState<AdminTagRow[]>([]);
  const [query, setQuery] = useState("");
  const [slug, setSlug] = useState("");
  const [labelEn, setLabelEn] = useState("");
  const [labelBn, setLabelBn] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    apiRequest<{ tags: AdminTagRow[] }>(`/admin/tags?q=${encodeURIComponent(query)}&limit=100`)
      .then((res) => {
        if (active) setTags(res.tags);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [query, reload]);

  async function saveTag(event: FormEvent) {
    event.preventDefault();
    setErrorMsg("");
    setFeedback("");
    try {
      const payload = { slug: slug.trim(), label: { en: labelEn.trim(), bn: labelBn.trim() || undefined } };
      if (editingId) {
        await apiRequest(`/admin/tags/${editingId}`, { method: "PATCH", headers: adminMutationHeaders(), body: JSON.stringify(payload) });
      } else {
        await apiRequest("/admin/tags", { method: "POST", headers: adminMutationHeaders(), body: JSON.stringify(payload) });
      }
      setEditingId(null);
      setSlug("");
      setLabelEn("");
      setLabelBn("");
      setFeedback(t("saveSuccess"));
      setReload((value) => value + 1);
    } catch (error) {
      setErrorMsg(error instanceof ApiError ? error.message : t("operationFailure"));
    }
  }

  return (
    <>
      <h1 className="admin-heading"><Tags size={24} aria-hidden="true" style={{ verticalAlign: "text-bottom", marginRight: 8 }} />{t("navTags")}</h1>
      <form className="admin-card editor-form" onSubmit={(e) => void saveTag(e)} style={{ marginBottom: 20 }}>
        <div className="editor-grid">
          <label>{t("slugLabel")}<input value={slug} onChange={(e) => setSlug(e.target.value)} required /></label>
          <label>{t("titleLabel")} (EN)<input value={labelEn} onChange={(e) => setLabelEn(e.target.value)} required /></label>
          <label lang="bn">{t("titleLabel")} (বাংলা)<input value={labelBn} onChange={(e) => setLabelBn(e.target.value)} /></label>
        </div>
        {errorMsg && <p className="form-error" role="alert">{errorMsg}</p>}
        {feedback && <p className="form-success" role="status">{feedback}</p>}
        <div className="editor-actions">
          <button type="submit" className="button button-primary"><Plus size={15} aria-hidden="true" /><span>{editingId ? t("saveDraft") : t("createTag")}</span></button>
        </div>
      </form>

      <div className="admin-filters">
        <input
          className="admin-filter-input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("tagAutocompletePlaceholder")}
        />
      </div>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr><th>{t("titleLabel")}</th><th>{t("adminGames")}</th><th>{t("actions")}</th></tr></thead>
          <tbody>
            {tags.map((tag) => (
              <tr key={tag.id}>
                <td>{tag.label?.[locale] ?? tag.label?.en}<span className="admin-slug-sub">{tag.slug}</span></td>
                <td>{tag.gameCount ?? 0}</td>
                <td>
                  <button
                    type="button"
                    className="button button-secondary button-sm"
                    onClick={() => { setEditingId(tag.id); setSlug(tag.slug); setLabelEn(tag.label?.en ?? ""); setLabelBn(tag.label?.bn ?? ""); }}
                  >
                    {t("edit")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function AdminCollectionsPage() {
  return <AdminGuard>{() => <AdminCollectionsContent />}</AdminGuard>;
}

function AdminCollectionsContent() {
  const { locale, t } = useLocale();
  const [collections, setCollections] = useState<AdminCollectionRow[]>([]);
  const [games, setGames] = useState<AdminGameSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [slug, setSlug] = useState("");
  const [titleEn, setTitleEn] = useState("");
  const [titleBn, setTitleBn] = useState("");
  const [type, setType] = useState<"manual" | "rule">("manual");
  const [ruleTagSlug, setRuleTagSlug] = useState("");
  const [feedback, setFeedback] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ collections: AdminCollectionRow[] }>("/admin/collections"),
      apiRequest<{ games: AdminGameSummary[] }>("/admin/games?limit=100"),
    ])
      .then(([colRes, gamesRes]) => {
        if (!active) return;
        setCollections(colRes.collections);
        setGames(gamesRes.games);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [reload]);

  async function createCollection(event: FormEvent) {
    event.preventDefault();
    setErrorMsg("");
    setFeedback("");
    try {
      await apiRequest("/admin/collections", {
        method: "POST",
        headers: adminMutationHeaders(),
        body: JSON.stringify({
          slug: slug.trim(),
          title: { en: titleEn.trim(), bn: titleBn.trim() || undefined },
          type,
          ruleTagSlug: type === "rule" ? ruleTagSlug.trim() : null,
        }),
      });
      setSlug("");
      setTitleEn("");
      setTitleBn("");
      setRuleTagSlug("");
      setFeedback(t("saveSuccess"));
      setReload((value) => value + 1);
    } catch (error) {
      setErrorMsg(error instanceof ApiError ? error.message : t("operationFailure"));
    }
  }

  async function saveMembers() {
    if (!selectedId) return;
    setErrorMsg("");
    setFeedback("");
    try {
      await apiRequest(`/admin/collections/${selectedId}/games`, {
        method: "PUT",
        headers: adminMutationHeaders(),
        body: JSON.stringify({ gameIds: memberIds }),
      });
      setFeedback(t("saveSuccess"));
      setReload((value) => value + 1);
    } catch (error) {
      setErrorMsg(error instanceof ApiError ? error.message : t("operationFailure"));
    }
  }

  function moveMember(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= memberIds.length) return;
    const next = [...memberIds];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setMemberIds(next);
  }

  return (
    <>
      <h1 className="admin-heading"><Layers size={24} aria-hidden="true" style={{ verticalAlign: "text-bottom", marginRight: 8 }} />{t("navCollections")}</h1>

      <form className="admin-card editor-form" onSubmit={(e) => void createCollection(e)} style={{ marginBottom: 20 }}>
        <h2>{t("createCollection")}</h2>
        <div className="editor-grid">
          <label>{t("slugLabel")}<input value={slug} onChange={(e) => setSlug(e.target.value)} required /></label>
          <label>
            {t("navCollections")}
            <select value={type} onChange={(e) => setType(e.target.value as "manual" | "rule")}>
              <option value="manual">{t("collectionTypeManual")}</option>
              <option value="rule">{t("collectionTypeRule")}</option>
            </select>
          </label>
          <label>{t("titleLabel")} (EN)<input value={titleEn} onChange={(e) => setTitleEn(e.target.value)} required /></label>
          <label lang="bn">{t("titleLabel")} (বাংলা)<input value={titleBn} onChange={(e) => setTitleBn(e.target.value)} /></label>
          {type === "rule" && (
            <label className="span-two">{t("ruleTagLabel")}<input value={ruleTagSlug} onChange={(e) => setRuleTagSlug(e.target.value)} required /></label>
          )}
        </div>
        {errorMsg && <p className="form-error" role="alert">{errorMsg}</p>}
        {feedback && <p className="form-success" role="status">{feedback}</p>}
        <div className="editor-actions">
          <button type="submit" className="button button-primary">{t("createCollection")}</button>
        </div>
      </form>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>{t("titleLabel")}</th>
              <th>{t("navCollections")}</th>
              <th>{t("ruleTagLabel")}</th>
              <th>{t("adminGames")}</th>
              <th>{t("actions")}</th>
            </tr>
          </thead>
          <tbody>
            {collections.map((col) => (
              <tr key={col.id}>
                <td>{col.title?.[locale] ?? col.title?.en}<span className="admin-slug-sub">{col.slug}</span></td>
                <td>{col.type === "rule" ? t("collectionTypeRule") : t("collectionTypeManual")}</td>
                <td>{col.ruleTagSlug ?? "—"}</td>
                <td>{col.manualMemberCount}</td>
                <td>
                  {col.type === "manual" ? (
                    <button type="button" className="button button-secondary button-sm" onClick={() => setSelectedId(col.id)}>
                      {t("manageMembers")}
                    </button>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selectedId && (
        <section className="admin-card" style={{ marginTop: 20 }}>
          <h2>{t("manageMembers")}</h2>
          <div className="admin-filters">
            <select
              className="admin-filter-select"
              onChange={(e) => {
                const id = e.target.value;
                if (id && !memberIds.includes(id)) setMemberIds((prev) => [...prev, id]);
                e.target.value = "";
              }}
            >
              <option value="">{t("selectBuild")}</option>
              {games.map((g) => <option key={g.id} value={g.id}>{g.title?.[locale] ?? g.title?.en ?? g.slug}</option>)}
            </select>
          </div>
          {memberIds.map((id, idx) => {
            const game = games.find((g) => g.id === id);
            return (
              <div className="revision-row" key={id}>
                <strong>{idx + 1}. {game?.title?.[locale] ?? game?.title?.en ?? id}</strong>
                <div className="row-actions">
                  <button type="button" className="button button-secondary button-sm" onClick={() => moveMember(idx, -1)} aria-label={t("moveUp")}><ArrowUp size={14} /></button>
                  <button type="button" className="button button-secondary button-sm" onClick={() => moveMember(idx, 1)} aria-label={t("moveDown")}><ArrowDown size={14} /></button>
                  <button type="button" className="button button-danger button-sm" onClick={() => setMemberIds((prev) => prev.filter((item) => item !== id))}>{t("cancel")}</button>
                </div>
              </div>
            );
          })}
          <div className="editor-actions" style={{ marginTop: 12 }}>
            <button type="button" className="button button-primary" onClick={() => void saveMembers()}>{t("saveDraft")}</button>
          </div>
        </section>
      )}
    </>
  );
}

export function AdminAuditLogPage() {
  return <AdminGuard>{() => <AdminAuditLogContent />}</AdminGuard>;
}

function AdminAuditLogContent() {
  const { locale, t } = useLocale();
  const [events, setEvents] = useState<AuditEventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [actionFilter, setActionFilter] = useState("");
  const [targetFilter, setTargetFilter] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      limit: "20",
      ...(actionFilter ? { action: actionFilter } : {}),
      ...(targetFilter ? { targetType: targetFilter } : {}),
    });
    apiRequest<{ events: AuditEventRow[]; total: number }>(`/admin/audit-events?${params}`)
      .then((res) => {
        if (active) {
          setEvents(res.events);
          setTotal(res.total);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [page, actionFilter, targetFilter]);

  return (
    <>
      <div className="admin-toolbar">
        <div>
          <h1 className="admin-heading"><History size={24} aria-hidden="true" style={{ verticalAlign: "text-bottom", marginRight: 8 }} />{t("navAuditLog")}</h1>
        </div>
      </div>

      <div className="admin-filters">
        <input
          className="admin-filter-input"
          value={actionFilter}
          onChange={(e) => { setPage(1); setActionFilter(e.target.value); }}
          placeholder={t("allActions")}
          aria-label={t("auditActionLabel")}
        />
        <select
          className="admin-filter-select"
          value={targetFilter}
          onChange={(e) => { setPage(1); setTargetFilter(e.target.value); }}
          aria-label={t("auditTargetLabel")}
        >
          <option value="">{t("allTargets")}</option>
          <option value="game">game</option>
          <option value="category">category</option>
          <option value="tag">tag</option>
          <option value="collection">collection</option>
          <option value="batch">batch</option>
        </select>
      </div>

      {loading ? <EmptyState role="status" message={t("loading")} /> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>{t("auditTimeLabel")}</th>
                <th>{t("auditActionLabel")}</th>
                <th>{t("auditTargetLabel")}</th>
                <th>{t("auditActorLabel")}</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td>{formatDisplayDate(ev.createdAt, locale)}</td>
                  <td><code>{ev.action}</code></td>
                  <td>{ev.targetType}{ev.targetId ? ` (${ev.targetId.slice(0, 8)})` : ""}</td>
                  <td>{ev.adminDisplayName ?? ev.adminEmail ?? "—"}</td>
                </tr>
              ))}
              {!events.length && (
                <tr><td colSpan={4}>{t("emptyGames")}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="editor-actions" style={{ marginTop: 16 }}>
        <button type="button" className="button button-secondary button-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
          {t("previousPage")}
        </button>
        <span className="editor-help" style={{ alignSelf: "center" }}>{page} / {Math.max(1, Math.ceil(total / 20))}</span>
        <button type="button" className="button button-secondary button-sm" disabled={page * 20 >= total} onClick={() => setPage((p) => p + 1)}>
          {t("nextPage")}
        </button>
      </div>
    </>
  );
}

export { FolderKanban, Eye };
