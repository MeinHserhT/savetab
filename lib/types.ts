export type ThemeMode = 'dark' | 'light';

// Field caps shared by the API routes and the Firestore writers; firestore.rules mirrors them.
export const MAX_LINK_URL_LENGTH = 2048;
export const MAX_LINK_DOMAIN_LENGTH = 255;
export const MAX_LINK_TITLE_LENGTH = 300;
export const MAX_LINK_DESCRIPTION_LENGTH = 1000;
export const MAX_CHANNEL_NAME_LENGTH = 200;
export const MAX_VIDEO_DURATION_LENGTH = 32;
export const MAX_LINK_TAGS = 20;
export const MAX_TAG_LENGTH = 40;
export const MAX_DISPLAY_NAME_LENGTH = 80;

export enum LinkStatus {
  UNREAD = 'UNREAD',
  READING = 'READING',
  ARCHIVED = 'ARCHIVED',
}

/**
 * Ordered along the color spectrum (6x4 grid):
 * Row 1 (Warm: Red -> Yellow): crimson, red, coral, orange, amber, yellow
 * Row 2 (Cool Greens -> Cyan, opposing Row 1): lime, green, emerald, mint, teal, cyan
 * Row 3 (Blues -> Violet -> Fuchsia, opposing Row 1/2): blue, ocean, indigo, violet, purple, fuchsia
 * Row 4 (Rose/Pink & Contrasting Earth/Neutrals): rose, pink, gold, bronze, slate, zinc
 */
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
}

export interface LinkItem {
  id: string;
  user_id: string;
  folder_id: string | null;
  url: string;
  domain: string;
  title: string;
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
  created_at: string;
  updated_at: string;
}

export interface ScrapedMetadata {
  url: string;
  domain: string;
  title: string;
  description: string;
  image_url: string | null;
  favicon: string;
  reading_minutes: number;
  video_duration?: string | null;
  channel_name?: string | null;
  scrape_status: 'ok' | 'degraded';
  diagnostics?: string;
}
