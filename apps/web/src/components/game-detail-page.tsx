"use client";

import Link from "next/link";
import { ArrowLeft, ChevronRight, Gamepad2, Keyboard, RefreshCw, Share2, Smartphone } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { apiRequest, trackEvent } from "@/lib/api";
import { formatDisplayDate, localizedText } from "@/lib/localization";
import type { Game } from "@/lib/types";
import { useFavorites, useLocale } from "./locale-provider";
import { GameCover } from "./game-cover";
import { GameGrid } from "./game-grid";
import { GamePlayer } from "./game-player";
import { PageContainer, SiteShell } from "./site-shell";
import { DetailSkeleton, EmptyState } from "./ui-primitives";

type GameResponse = { game: Game };
type GamesResponse = { games: Game[] };
type DetailState = {
  slug: string;
  status: "loading" | "ready" | "missing" | "error";
  game: Game | null;
  related: Game[];
  recommended: Game[];
  relatedError: boolean;
};

export function GameDetailPage({ slug }: { slug: string }) {
  const { locale, t } = useLocale();
  const { recentSlugs } = useFavorites();
  const [retry, setRetry] = useState(0);
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<DetailState>({
    slug: "",
    status: "loading",
    game: null,
    related: [],
    recommended: [],
    relatedError: false,
  });

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const { game: found } = await apiRequest<GameResponse>(`/games/${encodeURIComponent(slug)}`, {
          signal: controller.signal,
        });
        if (!active) return;
        setState({
          slug,
          status: "ready",
          game: found,
          related: [],
          recommended: [],
          relatedError: false,
        });
        trackEvent("game_view", slug);
        const [relatedResult, recommendedResult] = await Promise.allSettled([
          apiRequest<GamesResponse>(
            `/games?${new URLSearchParams({ category: found.categorySlug ?? "", exclude: slug, limit: "4" })}`,
            { signal: controller.signal },
          ),
          apiRequest<GamesResponse>(
            `/games?${new URLSearchParams({ featured: "true", exclude: slug, limit: "8" })}`,
            { signal: controller.signal },
          ),
        ]);
        if (!active) return;
        const related = relatedResult.status === "fulfilled" ? relatedResult.value.games : [];
        const relatedSet = new Set(related.map((item) => item.slug));
        const recommended = recommendedResult.status === "fulfilled"
          ? recommendedResult.value.games.filter((item) => !relatedSet.has(item.slug)).slice(0, 4)
          : [];
        setState((current) =>
          current.slug === slug
            ? {
                ...current,
                related,
                recommended,
                relatedError: relatedResult.status === "rejected",
              }
            : current,
        );
      } catch (error: unknown) {
        if (!active) return;
        const isMissing = typeof error === "object" && error !== null && "status" in error && error.status === 404;
        setState({
          slug,
          status: isMissing ? "missing" : "error",
          game: null,
          related: [],
          recommended: [],
          relatedError: false,
        });
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [slug, retry]);

  const loading = state.slug !== slug || state.status === "loading";
  const game = state.slug === slug ? state.game : null;
  const related = useMemo(
    () => (state.slug === slug ? state.related : []),
    [state.slug, state.related, slug],
  );
  const recommended = useMemo(
    () => (state.slug === slug ? state.recommended : []),
    [state.slug, state.recommended, slug],
  );
  const relatedError = state.slug === slug && state.relatedError;
  const notFound = state.slug === slug && state.status === "missing";

  const recentGames = useMemo(() => {
    const pool = new Map<string, Game>();
    for (const item of [...related, ...recommended]) {
      if (item.slug !== slug) pool.set(item.slug, item);
    }
    return recentSlugs
      .filter((itemSlug) => itemSlug !== slug)
      .map((itemSlug) => pool.get(itemSlug))
      .filter((item): item is Game => Boolean(item));
  }, [recentSlugs, related, recommended, slug]);

  const title = localizedText(game?.title, locale);
  const shortDesc = localizedText(game?.shortDescription, locale);
  const summary = localizedText(game?.description, locale);
  const instructions = localizedText(game?.instructions, locale);
  const categoryName = localizedText(game?.category, locale).text || t("studio");
  const publishedDate = formatDisplayDate(game?.publishedAt, locale);

  const difficultyLabel =
    game?.difficulty === "easy"
      ? t("difficultyEasy")
      : game?.difficulty === "medium"
        ? t("difficultyMedium")
        : game?.difficulty === "hard"
          ? t("difficultyHard")
          : null;

  return (
    <SiteShell>
      <PageContainer>
        {loading ? (
          <DetailSkeleton />
        ) : notFound || !game ? (
          <EmptyState
            role="alert"
            icon={notFound ? <Gamepad2 size={26} /> : <RefreshCw size={24} />}
            message={t(notFound ? "unavailable" : "loadError")}
            action={
              notFound ? (
                <Link className="button button-primary" href="/games">
                  {t("backToGames")}
                </Link>
              ) : (
                <button className="button button-secondary" type="button" onClick={() => setRetry((v) => v + 1)}>
                  {t("retry")}
                </button>
              )
            }
          />
        ) : (
          <>
            <nav className="breadcrumbs" aria-label={t("breadcrumbLabel")}>
              <Link className="detail-back-link" href="/games">
                <ArrowLeft size={14} aria-hidden="true" />
                <span>{t("backToGames")}</span>
              </Link>
              <ChevronRight size={14} aria-hidden="true" />
              {game.categorySlug ? (
                <>
                  <Link href={`/category/${game.categorySlug}`}>{categoryName}</Link>
                  <ChevronRight size={14} aria-hidden="true" />
                </>
              ) : null}
              <span aria-current="page">{title.text}</span>
            </nav>

            <section id="player" className="player-section" aria-label={title.text}>
              <GamePlayer
                entryPath={game.entryPath}
                slug={slug}
                categorySlug={game.categorySlug}
                gameTitle={title.text}
                orientation={game.orientation}
              />
            </section>

            <script
              type="application/ld+json"
              dangerouslySetInnerHTML={{
                __html: JSON.stringify({
                  "@context": "https://schema.org",
                  "@type": "VideoGame",
                  name: title.text,
                  description: shortDesc.text,
                  genre: categoryName,
                  playMode: "SinglePlayer",
                  applicationCategory: "Game",
                  inLanguage: ["en", "bn"],
                }),
              }}
            />

            <section className="detail-header-card">
              <div>
                <span className="section-eyebrow">{categoryName}</span>
                <h1>{title.text}</h1>
                {title.fallback && <span className="fallback-label">{t("contentFallback")}</span>}
                <p>{shortDesc.text}</p>
                {shortDesc.fallback && <span className="fallback-label">{t("contentFallback")}</span>}
                <div className="editor-actions" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="button button-secondary button-sm"
                    onClick={() => {
                      const shareUrl = window.location.href;
                      if (navigator.share) {
                        void navigator.share({ title: title.text, text: shortDesc.text, url: shareUrl }).catch(() => {});
                      } else if (navigator.clipboard) {
                        void navigator.clipboard.writeText(shareUrl).then(() => {
                          setCopied(true);
                          window.setTimeout(() => setCopied(false), 2000);
                        });
                      }
                    }}
                  >
                    <Share2 size={14} aria-hidden="true" />
                    <span>{copied ? t("linkCopied") : t("shareGame")}</span>
                  </button>
                </div>
                {Array.isArray(game.tags) && game.tags.length > 0 && (
                  <div className="detail-tags">
                    {game.tags.map((tag) => (
                      <Link key={tag} href={`/games?q=${encodeURIComponent(tag)}`}>{tag}</Link>
                    ))}
                  </div>
                )}
              </div>
              <div className="detail-thumb" aria-hidden="true">
                <GameCover
                  slug={slug}
                  categorySlug={game.categorySlug}
                  thumbnailPath={game.thumbnailPath}
                  previewVideoPath={game.previewVideoPath}
                />
              </div>
            </section>

            <div className="detail-columns">
              <section className="info-panel">
                <h2>{t("instructions")}</h2>
                <div className="controls-split">
                  <div className="control-card">
                    <span className="control-card-head">
                      <Keyboard size={15} aria-hidden="true" />
                      <strong>{t("keyboardControls")}</strong>
                    </span>
                    <p>{instructions.text || shortDesc.text}</p>
                  </div>
                  <div className="control-card">
                    <span className="control-card-head">
                      <Smartphone size={15} aria-hidden="true" />
                      <strong>{t("touchControls")}</strong>
                    </span>
                    <p>{instructions.text || shortDesc.text}</p>
                  </div>
                </div>
                {instructions.fallback && <small className="fallback-label">{t("contentFallback")}</small>}
              </section>

              <section className="info-panel">
                <h2>{t("aboutGame")}</h2>
                <p>{summary.text}</p>
                {summary.fallback && <small className="fallback-label">{t("contentFallback")}</small>}
                <dl className="specs-list">
                  <div className="spec-row">
                    <dt>{t("categoryLabel")}</dt>
                    <dd>{categoryName}</dd>
                  </div>
                  {difficultyLabel && (
                    <div className="spec-row">
                      <dt>{t("difficultyLabel")}</dt>
                      <dd>{difficultyLabel}</dd>
                    </div>
                  )}
                  {typeof game.avgSessionMinutes === "number" && (
                    <div className="spec-row">
                      <dt>{t("sessionLength")}</dt>
                      <dd>{game.avgSessionMinutes} {t("minutesUnit")}</dd>
                    </div>
                  )}
                  <div className="spec-row">
                    <dt>{t("runtime")}</dt>
                    <dd>{t("html5Sandbox")}</dd>
                  </div>
                  {publishedDate && (
                    <div className="spec-row">
                      <dt>{t("publishedOn")}</dt>
                      <dd>{publishedDate}</dd>
                    </div>
                  )}
                </dl>
              </section>
            </div>

            {(related.length > 0 || relatedError) && (
              <section className="section-block">
                <div className="section-heading">
                  <div>
                    <span className="section-eyebrow">{categoryName}</span>
                    <h2>{t("related")}</h2>
                  </div>
                </div>
                {relatedError ? (
                  <p className="inline-notice" role="status">{t("relatedLoadError")}</p>
                ) : (
                  <GameGrid games={related} />
                )}
              </section>
            )}

            {recommended.length > 0 && (
              <section className="section-block">
                <div className="section-heading">
                  <div>
                    <span className="section-eyebrow">{t("featuredEyebrow")}</span>
                    <h2>{t("recommendedHeading")}</h2>
                    <p>{t("recommendedCopy")}</p>
                  </div>
                </div>
                <GameGrid games={recommended} />
              </section>
            )}

            {recentGames.length > 0 && (
              <section className="section-block">
                <div className="section-heading">
                  <div>
                    <span className="section-eyebrow">{t("recentGames")}</span>
                    <h2>{t("recentGames")}</h2>
                  </div>
                </div>
                <GameGrid games={recentGames} />
              </section>
            )}
          </>
        )}
      </PageContainer>
    </SiteShell>
  );
}
