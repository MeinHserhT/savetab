import type { CSSProperties } from 'react';
import { TabGroupColor, ThemeMode } from '@/lib/types';

export interface TabGroupStyleEntry {
  hex: string;
  textHex: string;
  checkInk: string;
  dot: string;
  topBar: string;
}

const GROUP_TOP_BAR_CLASS = 'bg-[var(--tf-group-color)]';

function createGroupStyle(
  hex: string,
  textHex: string,
  checkInk: string,
  dot: string
): TabGroupStyleEntry {
  return {
    hex,
    textHex,
    checkInk,
    dot,
    topBar: GROUP_TOP_BAR_CLASS,
  };
}

// Dark Vivid Pop palette calibrated against espresso charcoal surfaces (#13110F..#2A2520).
const TAB_GROUP_STYLES: Record<TabGroupColor, TabGroupStyleEntry> = {
  crimson: createGroupStyle('#F5496E', '#FFD6DF', '#13110F', 'bg-[#F5496E]'),
  red: createGroupStyle('#FF6262', '#FFD9D9', '#13110F', 'bg-[#FF6262]'),
  coral: createGroupStyle('#FF7F5E', '#FFE0D8', '#13110F', 'bg-[#FF7F5E]'),
  orange: createGroupStyle('#FF9633', '#FFE5CC', '#13110F', 'bg-[#FF9633]'),
  amber: createGroupStyle('#FFBA24', '#FFF0C7', '#13110F', 'bg-[#FFBA24]'),
  yellow: createGroupStyle('#F7E042', '#FCF7C7', '#13110F', 'bg-[#F7E042]'),

  lime: createGroupStyle('#A4E630', '#E3F8BA', '#13110F', 'bg-[#A4E630]'),
  green: createGroupStyle('#40E078', '#C6FAD7', '#13110F', 'bg-[#40E078]'),
  emerald: createGroupStyle('#28DEA2', '#C1FAE7', '#13110F', 'bg-[#28DEA2]'),
  mint: createGroupStyle('#2AE0CE', '#C1FAF4', '#13110F', 'bg-[#2AE0CE]'),
  teal: createGroupStyle('#30CAE0', '#C4F3FA', '#13110F', 'bg-[#30CAE0]'),
  cyan: createGroupStyle('#36CCF7', '#C7F2FE', '#13110F', 'bg-[#36CCF7]'),

  blue: createGroupStyle('#59A4FF', '#D1E7FF', '#13110F', 'bg-[#59A4FF]'),
  ocean: createGroupStyle('#6E8EFF', '#D7E1FF', '#13110F', 'bg-[#6E8EFF]'),
  indigo: createGroupStyle('#9087FF', '#E1DEFF', '#13110F', 'bg-[#9087FF]'),
  violet: createGroupStyle('#B280FF', '#ECDCFF', '#13110F', 'bg-[#B280FF]'),
  purple: createGroupStyle('#D27AFF', '#F4DBFF', '#13110F', 'bg-[#D27AFF]'),
  fuchsia: createGroupStyle('#F266EC', '#FDD6FB', '#13110F', 'bg-[#F266EC]'),

  rose: createGroupStyle('#FF618A', '#FFD6E1', '#13110F', 'bg-[#FF618A]'),
  pink: createGroupStyle('#FF82C4', '#FFDDF0', '#13110F', 'bg-[#FF82C4]'),
  gold: createGroupStyle('#D9B248', '#F9EFC7', '#13110F', 'bg-[#D9B248]'),
  bronze: createGroupStyle('#DE8E5C', '#FADFD0', '#13110F', 'bg-[#DE8E5C]'),
  slate: createGroupStyle('#8AA5C2', '#DAE6F2', '#13110F', 'bg-[#8AA5C2]'),
  zinc: createGroupStyle('#ACA49A', '#EAE5DF', '#13110F', 'bg-[#ACA49A]'),
};

// Light Vivid Pop palette calibrated against warm cotton paper surfaces (#EFEAE0..#FCFBF8) and wallpapers.
const LIGHT_TAB_GROUP_STYLES: Record<TabGroupColor, TabGroupStyleEntry> = {
  crimson: createGroupStyle('#BE123C', '#680A20', '#FFFFFF', 'bg-[#BE123C]'),
  red: createGroupStyle('#E62E2E', '#7A1212', '#FFFFFF', 'bg-[#E62E2E]'),
  coral: createGroupStyle('#F95D42', '#7E1F0F', '#1C1917', 'bg-[#F95D42]'),
  orange: createGroupStyle('#F56C0A', '#753002', '#1C1917', 'bg-[#F56C0A]'),
  amber: createGroupStyle('#E59200', '#613C00', '#1C1917', 'bg-[#E59200]'),
  yellow: createGroupStyle('#D4A800', '#574300', '#1C1917', 'bg-[#D4A800]'),

  lime: createGroupStyle('#76BD10', '#325204', '#1C1917', 'bg-[#76BD10]'),
  green: createGroupStyle('#18B052', '#095024', '#1C1917', 'bg-[#18B052]'),
  emerald: createGroupStyle('#0AA878', '#044F38', '#1C1917', 'bg-[#0AA878]'),
  mint: createGroupStyle('#0EB8A8', '#065049', '#1C1917', 'bg-[#0EB8A8]'),
  teal: createGroupStyle('#0885A6', '#054456', '#FFFFFF', 'bg-[#0885A6]'),
  cyan: createGroupStyle('#06A8D4', '#044C62', '#1C1917', 'bg-[#06A8D4]'),

  blue: createGroupStyle('#2563EB', '#103482', '#FFFFFF', 'bg-[#2563EB]'),
  ocean: createGroupStyle('#2B44C9', '#132370', '#FFFFFF', 'bg-[#2B44C9]'),
  indigo: createGroupStyle('#5544E8', '#281E82', '#FFFFFF', 'bg-[#5544E8]'),
  violet: createGroupStyle('#803AED', '#411785', '#FFFFFF', 'bg-[#803AED]'),
  purple: createGroupStyle('#AE42F0', '#551882', '#FFFFFF', 'bg-[#AE42F0]'),
  fuchsia: createGroupStyle('#DB2ED4', '#6B1068', '#1C1917', 'bg-[#DB2ED4]'),

  rose: createGroupStyle('#F23064', '#78102C', '#1C1917', 'bg-[#F23064]'),
  pink: createGroupStyle('#F25CA2', '#781B49', '#1C1917', 'bg-[#F25CA2]'),
  gold: createGroupStyle('#C28C16', '#583E04', '#1C1917', 'bg-[#C28C16]'),
  bronze: createGroupStyle('#BD6230', '#5C2B10', '#FFFFFF', 'bg-[#BD6230]'),
  slate: createGroupStyle('#4A5C72', '#222E3D', '#FFFFFF', 'bg-[#4A5C72]'),
  zinc: createGroupStyle('#66615B', '#34312D', '#FFFFFF', 'bg-[#66615B]'),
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
