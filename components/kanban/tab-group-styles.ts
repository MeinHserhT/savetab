import type { CSSProperties } from 'react';
import { TabGroupColor, ThemeMode } from '@/lib/types';

export interface TabGroupStyleEntry {
  hex: string;
  textHex: string;
  dot: string;
  topBar: string;
}

const GROUP_TOP_BAR_CLASS = 'bg-[var(--tf-group-color)]';

function createGroupStyle(
  hex: string,
  textHex: string,
  dot: string
): TabGroupStyleEntry {
  return {
    hex,
    textHex,
    dot,
    topBar: GROUP_TOP_BAR_CLASS,
  };
}

// Dark editorial pigment palette calibrated against espresso charcoal surfaces (#13110F..#2A2520).
export const TAB_GROUP_STYLES: Record<TabGroupColor, TabGroupStyleEntry> = {
  crimson: createGroupStyle('#E05F70', '#FCD2D7', 'bg-[#E05F70]'),
  red: createGroupStyle('#F07265', '#FDD6D1', 'bg-[#F07265]'),
  coral: createGroupStyle('#F28D68', '#FDDDCE', 'bg-[#F28D68]'),
  orange: createGroupStyle('#F09E4C', '#FCE3C5', 'bg-[#F09E4C]'),
  amber: createGroupStyle('#EBB644', '#FBEAC0', 'bg-[#EBB644]'),
  yellow: createGroupStyle('#E2CC54', '#F8F1C5', 'bg-[#E2CC54]'),

  lime: createGroupStyle('#A8CE58', '#E4F3C3', 'bg-[#A8CE58]'),
  green: createGroupStyle('#6ACA84', '#CFF3D8', 'bg-[#6ACA84]'),
  emerald: createGroupStyle('#58C99D', '#C9F3E1', 'bg-[#58C99D]'),
  mint: createGroupStyle('#5AC9BA', '#C8F3ED', 'bg-[#5AC9BA]'),
  teal: createGroupStyle('#5DBCC7', '#CBEFF3', 'bg-[#5DBCC7]'),
  cyan: createGroupStyle('#62BEE3', '#CDECF8', 'bg-[#62BEE3]'),

  blue: createGroupStyle('#70B2ED', '#D0E7FB', 'bg-[#70B2ED]'),
  ocean: createGroupStyle('#7FA4F2', '#D6E3FD', 'bg-[#7FA4F2]'),
  indigo: createGroupStyle('#9996F5', '#E0DFFD', 'bg-[#9996F5]'),
  violet: createGroupStyle('#B591F5', '#EADDFD', 'bg-[#B591F5]'),
  purple: createGroupStyle('#CA8AED', '#F1DBFB', 'bg-[#CA8AED]'),
  fuchsia: createGroupStyle('#E380C5', '#FAD7EF', 'bg-[#E380C5]'),

  rose: createGroupStyle('#EF7594', '#FDD5DF', 'bg-[#EF7594]'),
  pink: createGroupStyle('#F08CBA', '#FDDDEC', 'bg-[#F08CBA]'),
  gold: createGroupStyle('#DCB85C', '#F7EAC7', 'bg-[#DCB85C]'),
  bronze: createGroupStyle('#D1946B', '#F5DED0', 'bg-[#D1946B]'),
  slate: createGroupStyle('#91A5BA', '#DDE7F1', 'bg-[#91A5BA]'),
  zinc: createGroupStyle('#AFA69A', '#EAE4DD', 'bg-[#AFA69A]'),
};

// Light editorial print-ink palette calibrated against warm cotton paper surfaces (#EFEAE0..#FCFBF8).
export const LIGHT_TAB_GROUP_STYLES: Record<TabGroupColor, TabGroupStyleEntry> = {
  crimson: createGroupStyle('#8F1D2C', '#61101C', 'bg-[#8F1D2C]'),
  red: createGroupStyle('#C22F28', '#7D1B16', 'bg-[#C22F28]'),
  coral: createGroupStyle('#CC4E31', '#7F2B17', 'bg-[#CC4E31]'),
  orange: createGroupStyle('#BF5B14', '#753408', 'bg-[#BF5B14]'),
  amber: createGroupStyle('#A66A08', '#663E04', 'bg-[#A66A08]'),
  yellow: createGroupStyle('#8E7406', '#564503', 'bg-[#8E7406]'),

  lime: createGroupStyle('#5E7F12', '#3A5009', 'bg-[#5E7F12]'),
  green: createGroupStyle('#267D41', '#164E28', 'bg-[#267D41]'),
  emerald: createGroupStyle('#147D5B', '#0B4F39', 'bg-[#147D5B]'),
  mint: createGroupStyle('#157D73', '#0B4F49', 'bg-[#157D73]'),
  teal: createGroupStyle('#155961', '#0E3E44', 'bg-[#155961]'),
  cyan: createGroupStyle('#12718C', '#0B495C', 'bg-[#12718C]'),

  blue: createGroupStyle('#1E69A6', '#12426B', 'bg-[#1E69A6]'),
  ocean: createGroupStyle('#2652B3', '#183475', 'bg-[#2652B3]'),
  indigo: createGroupStyle('#4B46B0', '#2E2B75', 'bg-[#4B46B0]'),
  violet: createGroupStyle('#6E3FB3', '#462578', 'bg-[#6E3FB3]'),
  purple: createGroupStyle('#873AA3', '#57226B', 'bg-[#873AA3]'),
  fuchsia: createGroupStyle('#A82E86', '#6D1A56', 'bg-[#A82E86]'),

  rose: createGroupStyle('#B8284E', '#781630', 'bg-[#B8284E]'),
  pink: createGroupStyle('#B53A74', '#732148', 'bg-[#B53A74]'),
  gold: createGroupStyle('#8F6A16', '#59400B', 'bg-[#8F6A16]'),
  bronze: createGroupStyle('#8C4F2B', '#593018', 'bg-[#8C4F2B]'),
  slate: createGroupStyle('#48586B', '#2C3745', 'bg-[#48586B]'),
  zinc: createGroupStyle('#615B53', '#3D3832', 'bg-[#615B53]'),
};

export function getTabGroupStyles(
  mode: ThemeMode
): Record<TabGroupColor, TabGroupStyleEntry> {
  return mode === 'light' ? LIGHT_TAB_GROUP_STYLES : TAB_GROUP_STYLES;
}

export function getTabGroupCssVars(style: TabGroupStyleEntry): CSSProperties {
  return {
    '--tf-group-color': style.hex,
    '--tf-group-ink': style.textHex,
  } as CSSProperties;
}
