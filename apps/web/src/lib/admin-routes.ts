export const ADMIN_BASE_PATH = "/studio-db7264f5d3881b46";

export const adminRoutes = {
  dashboard: () => ADMIN_BASE_PATH,
  login: () => `${ADMIN_BASE_PATH}/login`,
  games: () => `${ADMIN_BASE_PATH}/games`,
  newGame: () => `${ADMIN_BASE_PATH}/games/new`,
  editGame: (id: string) => `${ADMIN_BASE_PATH}/games/${id}/edit`,
  previewGame: (id: string) => `${ADMIN_BASE_PATH}/games/${id}/preview`,
  revisions: (id: string) => `${ADMIN_BASE_PATH}/games/${id}/revisions`,
  uploadWizard: () => `${ADMIN_BASE_PATH}/upload`,
  bulkImport: () => `${ADMIN_BASE_PATH}/import`,
  categories: () => `${ADMIN_BASE_PATH}/categories`,
  tags: () => `${ADMIN_BASE_PATH}/tags`,
  collections: () => `${ADMIN_BASE_PATH}/collections`,
  media: () => `${ADMIN_BASE_PATH}/media`,
  analytics: () => `${ADMIN_BASE_PATH}/analytics`,
  auditLog: () => `${ADMIN_BASE_PATH}/audit`,
  settings: () => `${ADMIN_BASE_PATH}/settings`,
} as const;
