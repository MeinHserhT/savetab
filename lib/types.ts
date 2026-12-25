export type ThemeMode = 'dark' | 'light';
export type WorkspaceViewMode = 'kanban' | 'list';

export interface UserPreferences {
  theme?: ThemeMode;
  cardDensity?: 'rich' | 'compact';
  viewMode?: WorkspaceViewMode;
  autoTranslateCjk?: boolean;
}

// Field caps shared by the API routes and the Firestore writers; firestore.rules mirrors them.
export const MAX_LINK_URL_LENGTH = 2048;
export const MAX_LINK_DOMAIN_LENGTH = 255;
export const MAX_LINK_TITLE_LENGTH = 300;
export const MAX_LINK_DESCRIPTION_LENGTH = 2000;
export const MAX_CHANNEL_NAME_LENGTH = 200;
export const MAX_VIDEO_DURATION_LENGTH = 32;
export const MAX_LINK_TAGS = 20;
export const MAX_TAG_LENGTH = 40;
export const MAX_DISPLAY_NAME_LENGTH = 80;
export const MAX_ORDER_INDEX = 1_000_000_000_000;
export const ORDER_INDEX_STEP = 1024;

export type FolderSortMode = 'newest' | 'title' | 'domain';

export enum LinkStatus {
  UNREAD = 'UNREAD',
  READING = 'READING',
  ARCHIVED = 'ARCHIVED',
}

/** Ordered along a 6x4 color-picker grid (warm, greens/cyan, blues/violet, rose/neutrals). */
export const TAB_GROUP_COLORS = [
  'crimson',
  'red',
  'coral',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'mint',
  'teal',
  'cyan',
  'blue',
  'ocean',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'rose',
  'pink',
  'gold',
  'bronze',
  'slate',
  'zinc',
] as const;

export type TabGroupColor = (typeof TAB_GROUP_COLORS)[number];

export interface Folder {
  id: string;
  user_id: string;
  name: string;
  parent_id: string | null;
  order_index: number;
  color?: TabGroupColor;
  collapsed?: boolean;
  pinned?: boolean;
}

export interface LinkItem {
  id: string;
  user_id: string;
  folder_id: string | null;
  url: string;
  domain: string;
  title: string;
  original_title?: string | null;
  description: string;
  image_url: string | null;
  favicon: string;
  status: LinkStatus;
  order_index: number;
  reading_minutes: number;
  video_duration?: string | null;
  channel_name?: string | null;
  tags: string[];
  scrape_status: 'ok' | 'degraded' | 'manual';
  http_status?: number | null;
  pinned?: boolean;
  created_at: string;
  updated_at: string;
}

export interface ScrapedMetadata {
  url: string;
  domain: string;
  title: string;
  original_title?: string | null;
  description: string;
  image_url: string | null;
  favicon: string;
  reading_minutes: number;
  video_duration?: string | null;
  channel_name?: string | null;
  scrape_status: 'ok' | 'degraded';
  http_status?: number | null;
  diagnostics?: string;
}
