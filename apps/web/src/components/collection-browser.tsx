"use client";

import Link from "next/link";
import { Layers, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import { localizedText } from "@/lib/localization";
import type { Game, PublicCollection } from "@/lib/types";
import { GameGrid } from "./game-grid";
import { useLocale } from "./locale-provider";
import { PageContainer, SiteShell } from "./site-shell";
import { EmptyState, GameGridSkeleton } from "./ui-primitives";

export function CollectionBrowser({ slug }: { slug: string }) {
  const { locale, t } = useLocale();
  const [collection, setCollection] = useState<PublicCollection | null>(null);
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    apiRequest<{ collection: PublicCollection; games: Game[] }>(`/collections/${encodeURIComponent(slug)}`)
      .then((res) => {
        if (!active) return;
        setCollection(res.collection);
        setGames(res.games);
        setError(false);
        setNotFound(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const is404 = typeof err === "object" && err !== null && "status" in err && err.status === 404;
        setNotFound(is404);
        setError(!is404);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [slug, retry]);

  const title = collection ? localizedText(collection.title, locale).text : slug;
  const description = collection?.description?.en ? localizedText({ en: collection.description.en, bn: collection.description.bn }, locale).text : "";

  return (
    <SiteShell>
      <PageContainer>
        <section className="catalog-heading">
          <div>
            <span className="section-eyebrow">
              <Layers size={14} aria-hidden="true" />
              {t("collectionsHeading")}
            </span>
            <h1>{title}</h1>
            {description && <p>{description}</p>}
          </div>
          <Link className="button button-secondary" href="/games">{t("allGames")}</Link>
        </section>

        {loading ? (
          <GameGridSkeleton count={4} />
        ) : notFound ? (
          <EmptyState message={t("notFound")} action={<Link className="button button-primary" href="/games">{t("allGames")}</Link>} />
        ) : error ? (
          <EmptyState
            role="alert"
            icon={<RefreshCw size={24} />}
            message={t("loadError")}
            action={<button className="button button-secondary" type="button" onClick={() => setRetry((v) => v + 1)}>{t("retry")}</button>}
          />
        ) : games.length ? (
          <GameGrid games={games} />
        ) : (
          <EmptyState message={t("collectionEmpty")} action={<Link className="button button-primary" href="/games">{t("discover")}</Link>} />
        )}
      </PageContainer>
    </SiteShell>
  );
}
