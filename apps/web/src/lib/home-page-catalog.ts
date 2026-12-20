import { apiRequest } from "./api";
import type { Category, Game, PublicCollection } from "./types";

type CatalogResponse = { games: Game[] };
type CategoryResponse = { categories: Category[] };
type CollectionsResponse = { collections: PublicCollection[] };

export type HomePageCatalogCallbacks = {
  gamesLoaded: (games: Game[]) => void;
  gamesFailed: () => void;
  categoriesLoaded: (categories: Category[]) => void;
  categoriesFailed: () => void;
  collectionsLoaded: (collections: PublicCollection[]) => void;
  collectionsFailed: () => void;
};

export async function loadHomePageCatalog(
  signal: AbortSignal,
  callbacks: HomePageCatalogCallbacks,
): Promise<void> {
  const gamesRequest = apiRequest<CatalogResponse>("/games?limit=24", { signal })
    .then(({ games }) => {
      if (!signal.aborted) callbacks.gamesLoaded(games);
    })
    .catch(() => {
      if (!signal.aborted) callbacks.gamesFailed();
    });

  const categoriesRequest = apiRequest<CategoryResponse>("/categories", { signal })
    .then(({ categories }) => {
      if (!signal.aborted) callbacks.categoriesLoaded(categories);
    })
    .catch(() => {
      if (!signal.aborted) callbacks.categoriesFailed();
    });

  await Promise.allSettled([gamesRequest, categoriesRequest]);
  if (signal.aborted) return;

  try {
    const { collections } = await apiRequest<CollectionsResponse>("/collections?withGames=true", { signal });
    if (!signal.aborted) callbacks.collectionsLoaded(collections);
  } catch {
    if (!signal.aborted) callbacks.collectionsFailed();
  }
}
