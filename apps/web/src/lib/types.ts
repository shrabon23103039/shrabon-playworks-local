export type Locale = "en" | "bn";
export type LocalizedText = Partial<Record<Locale, string>> & { en: string };

export type Category = {
  slug: string;
  name: LocalizedText;
  description?: Partial<Record<Locale, string>>;
  icon?: string;
  gameCount?: number;
};

export type PublicTag = {
  slug: string;
  label: LocalizedText;
  gameCount?: number;
};

export type PublicCollection = {
  slug: string;
  title: LocalizedText;
  description?: Partial<Record<Locale, string>>;
  type: "manual" | "rule";
  ruleTagSlug?: string | null;
  games?: Game[];
};

export type Game = {
  id?: string;
  slug: string;
  title: LocalizedText;
  shortDescription: LocalizedText;
  description: LocalizedText;
  instructions: Partial<Record<Locale, string>>;
  tags: string[];
  categoryId?: string;
  category?: LocalizedText;
  categorySlug?: string;
  entryPath: string;
  packageType?: "single_html" | "zip_bundle";
  aspectRatio?: string;
  orientation?: "portrait" | "landscape" | "any";
  difficulty?: "easy" | "medium" | "hard" | null;
  avgSessionMinutes?: number | null;
  featured?: boolean;
  thumbnailPath?: string | null;
  previewVideoPath?: string | null;
  status?: "draft" | "published" | "unpublished" | "archived";
  publishedAt?: string | null;
  activeRevisionId?: string | null;
};

export type AdminIdentity = {
  id: string;
  email: string;
  displayName: string;
};

export type ApiErrorBody = {
  code: string;
  message: string;
  requestId?: string;
};
