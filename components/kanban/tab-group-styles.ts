import { TabGroupColor, ThemeMode } from '@/lib/types';

export interface TabGroupStyleEntry {
  label: string;
  dot: string;
  badgeBg: string;
  badgeText: string;
  topBar: string;
  borderHover: string;
}

export const TAB_GROUP_STYLES: Record<TabGroupColor, TabGroupStyleEntry> = {
  // Row 1: Warm Spectrum (Deep Red -> Bright Red -> Coral -> Orange -> Amber -> Yellow)
  crimson: {
    label: 'Crimson',
    dot: 'bg-[#B91C1C]',
    badgeBg: 'bg-[#B91C1C]/30 border-[#DC2626]/60',
    badgeText: 'text-red-200',
    topBar: 'bg-[#B91C1C]',
    borderHover: 'hover:border-[#DC2626]/70',
  },
  red: {
    label: 'Red',
    dot: 'bg-[#FF3B30]',
    badgeBg: 'bg-[#FF3B30]/20 border-[#FF3B30]/50',
    badgeText: 'text-red-200',
    topBar: 'bg-[#FF3B30]',
    borderHover: 'hover:border-[#FF3B30]/65',
  },
  coral: {
    label: 'Coral',
    dot: 'bg-[#FF6B4A]',
    badgeBg: 'bg-[#FF6B4A]/20 border-[#FF6B4A]/50',
    badgeText: 'text-orange-200',
    topBar: 'bg-[#FF6B4A]',
    borderHover: 'hover:border-[#FF6B4A]/65',
  },
  orange: {
    label: 'Orange',
    dot: 'bg-[#FF8C00]',
    badgeBg: 'bg-[#FF8C00]/20 border-[#FF8C00]/50',
    badgeText: 'text-orange-200',
    topBar: 'bg-[#FF8C00]',
    borderHover: 'hover:border-[#FF8C00]/65',
  },
  amber: {
    label: 'Amber',
    dot: 'bg-[#FFB300]',
    badgeBg: 'bg-[#FFB300]/20 border-[#FFB300]/50',
    badgeText: 'text-amber-200',
    topBar: 'bg-[#FFB300]',
    borderHover: 'hover:border-[#FFB300]/65',
  },
  yellow: {
    label: 'Yellow',
    dot: 'bg-[#FFE600]',
    badgeBg: 'bg-[#FFE600]/20 border-[#FFE600]/50',
    badgeText: 'text-yellow-100',
    topBar: 'bg-[#FFE600]',
    borderHover: 'hover:border-[#FFE600]/65',
  },

  // Row 2: Green -> Teal -> Cyan Spectrum (Opposing Warm Row 1)
  lime: {
    label: 'Lime',
    dot: 'bg-[#A3E635]',
    badgeBg: 'bg-[#A3E635]/20 border-[#A3E635]/50',
    badgeText: 'text-lime-200',
    topBar: 'bg-[#A3E635]',
    borderHover: 'hover:border-[#A3E635]/65',
  },
  green: {
    label: 'Forest Green',
    dot: 'bg-[#22C55E]',
    badgeBg: 'bg-[#22C55E]/20 border-[#22C55E]/50',
    badgeText: 'text-green-200',
    topBar: 'bg-[#22C55E]',
    borderHover: 'hover:border-[#22C55E]/65',
  },
  emerald: {
    label: 'Emerald',
    dot: 'bg-[#059669]',
    badgeBg: 'bg-[#059669]/25 border-[#10B981]/50',
    badgeText: 'text-emerald-200',
    topBar: 'bg-[#059669]',
    borderHover: 'hover:border-[#10B981]/65',
  },
  mint: {
    label: 'Mint',
    dot: 'bg-[#2DD4BF]',
    badgeBg: 'bg-[#2DD4BF]/20 border-[#2DD4BF]/50',
    badgeText: 'text-teal-100',
    topBar: 'bg-[#2DD4BF]',
    borderHover: 'hover:border-[#2DD4BF]/65',
  },
  teal: {
    label: 'Teal',
    dot: 'bg-[#0D9488]',
    badgeBg: 'bg-[#0D9488]/25 border-[#14B8A6]/50',
    badgeText: 'text-teal-200',
    topBar: 'bg-[#0D9488]',
    borderHover: 'hover:border-[#14B8A6]/65',
  },
  cyan: {
    label: 'Cyan',
    dot: 'bg-[#00D4FF]',
    badgeBg: 'bg-[#00D4FF]/20 border-[#00D4FF]/50',
    badgeText: 'text-cyan-100',
    topBar: 'bg-[#00D4FF]',
    borderHover: 'hover:border-[#00D4FF]/65',
  },

  // Row 3: Blue -> Indigo -> Violet -> Purple -> Fuchsia Spectrum (Opposing Yellows/Greens)
  blue: {
    label: 'Sky Blue',
    dot: 'bg-[#38BDF8]',
    badgeBg: 'bg-[#38BDF8]/20 border-[#38BDF8]/50',
    badgeText: 'text-sky-200',
    topBar: 'bg-[#38BDF8]',
    borderHover: 'hover:border-[#38BDF8]/65',
  },
  ocean: {
    label: 'Ocean Blue',
    dot: 'bg-[#2563EB]',
    badgeBg: 'bg-[#2563EB]/25 border-[#3B82F6]/55',
    badgeText: 'text-blue-200',
    topBar: 'bg-[#2563EB]',
    borderHover: 'hover:border-[#3B82F6]/65',
  },
  indigo: {
    label: 'Indigo',
    dot: 'bg-[#4F46E5]',
    badgeBg: 'bg-[#4F46E5]/25 border-[#6366F1]/55',
    badgeText: 'text-indigo-200',
    topBar: 'bg-[#4F46E5]',
    borderHover: 'hover:border-[#6366F1]/65',
  },
  violet: {
    label: 'Violet',
    dot: 'bg-[#7C3AED]',
    badgeBg: 'bg-[#7C3AED]/25 border-[#8B5CF6]/55',
    badgeText: 'text-violet-200',
    topBar: 'bg-[#7C3AED]',
    borderHover: 'hover:border-[#8B5CF6]/65',
  },
  purple: {
    label: 'Purple',
    dot: 'bg-[#A855F7]',
    badgeBg: 'bg-[#A855F7]/20 border-[#A855F7]/50',
    badgeText: 'text-purple-200',
    topBar: 'bg-[#A855F7]',
    borderHover: 'hover:border-[#A855F7]/65',
  },
  fuchsia: {
    label: 'Fuchsia',
    dot: 'bg-[#E81CFF]',
    badgeBg: 'bg-[#E81CFF]/20 border-[#E81CFF]/50',
    badgeText: 'text-fuchsia-200',
    topBar: 'bg-[#E81CFF]',
    borderHover: 'hover:border-[#E81CFF]/65',
  },

  // Row 4: Rose -> Pink & Contrasting Metallics / Neutrals
  rose: {
    label: 'Rose',
    dot: 'bg-[#F43F5E]',
    badgeBg: 'bg-[#F43F5E]/20 border-[#F43F5E]/50',
    badgeText: 'text-rose-200',
    topBar: 'bg-[#F43F5E]',
    borderHover: 'hover:border-[#F43F5E]/65',
  },
  pink: {
    label: 'Soft Pink',
    dot: 'bg-[#FF7EB6]',
    badgeBg: 'bg-[#FF7EB6]/20 border-[#FF7EB6]/50',
    badgeText: 'text-pink-200',
    topBar: 'bg-[#FF7EB6]',
    borderHover: 'hover:border-[#FF7EB6]/65',
  },
  gold: {
    label: 'Gold',
    dot: 'bg-[#D4AF37]',
    badgeBg: 'bg-[#D4AF37]/25 border-[#D4AF37]/55',
    badgeText: 'text-amber-100',
    topBar: 'bg-[#D4AF37]',
    borderHover: 'hover:border-[#D4AF37]/65',
  },
  bronze: {
    label: 'Bronze',
    dot: 'bg-[#A0522D]',
    badgeBg: 'bg-[#A0522D]/25 border-[#C08457]/55',
    badgeText: 'text-orange-200',
    topBar: 'bg-[#A0522D]',
    borderHover: 'hover:border-[#C08457]/65',
  },
  slate: {
    label: 'Slate',
    dot: 'bg-[#475569]',
    badgeBg: 'bg-[#475569]/30 border-[#64748B]/55',
    badgeText: 'text-slate-200',
    topBar: 'bg-[#475569]',
    borderHover: 'hover:border-[#64748B]/65',
  },
  zinc: {
    label: 'Warm Grey',
    dot: 'bg-[#9CA3AF]',
    badgeBg: 'bg-[#9CA3AF]/20 border-[#9CA3AF]/50',
    badgeText: 'text-zinc-200',
    topBar: 'bg-[#9CA3AF]',
    borderHover: 'hover:border-[#9CA3AF]/65',
  },
};

export const LIGHT_TAB_GROUP_STYLES: Record<TabGroupColor, TabGroupStyleEntry> = {
  // Row 1: Warm Spectrum
  crimson: {
    label: 'Crimson',
    dot: 'bg-[#991B1B]',
    badgeBg: 'bg-[#991B1B]/15 border-[#991B1B]/40',
    badgeText: 'text-red-950',
    topBar: 'bg-[#991B1B]',
    borderHover: 'hover:border-[#991B1B]/65',
  },
  red: {
    label: 'Red',
    dot: 'bg-[#EF4444]',
    badgeBg: 'bg-[#EF4444]/15 border-[#DC2626]/40',
    badgeText: 'text-red-800',
    topBar: 'bg-[#EF4444]',
    borderHover: 'hover:border-[#EF4444]/65',
  },
  coral: {
    label: 'Coral',
    dot: 'bg-[#FF6B4A]',
    badgeBg: 'bg-[#FF6B4A]/15 border-[#F0564A]/40',
    badgeText: 'text-red-900',
    topBar: 'bg-[#FF6B4A]',
    borderHover: 'hover:border-[#FF6B4A]/65',
  },
  orange: {
    label: 'Orange',
    dot: 'bg-[#F97316]',
    badgeBg: 'bg-[#F97316]/15 border-[#EA580C]/40',
    badgeText: 'text-orange-900',
    topBar: 'bg-[#F97316]',
    borderHover: 'hover:border-[#F97316]/65',
  },
  amber: {
    label: 'Amber',
    dot: 'bg-[#F59E0B]',
    badgeBg: 'bg-[#F59E0B]/15 border-[#D97706]/40',
    badgeText: 'text-amber-900',
    topBar: 'bg-[#F59E0B]',
    borderHover: 'hover:border-[#F59E0B]/65',
  },
  yellow: {
    label: 'Yellow',
    dot: 'bg-[#EAB308]',
    badgeBg: 'bg-[#FACC15]/20 border-[#CA8A04]/45',
    badgeText: 'text-yellow-950',
    topBar: 'bg-[#EAB308]',
    borderHover: 'hover:border-[#EAB308]/65',
  },

  // Row 2: Green -> Cyan Spectrum
  lime: {
    label: 'Lime',
    dot: 'bg-[#84CC16]',
    badgeBg: 'bg-[#84CC16]/15 border-[#65A30D]/40',
    badgeText: 'text-lime-900',
    topBar: 'bg-[#84CC16]',
    borderHover: 'hover:border-[#84CC16]/65',
  },
  green: {
    label: 'Forest Green',
    dot: 'bg-[#16A34A]',
    badgeBg: 'bg-[#16A34A]/15 border-[#15803D]/40',
    badgeText: 'text-green-900',
    topBar: 'bg-[#16A34A]',
    borderHover: 'hover:border-[#16A34A]/65',
  },
  emerald: {
    label: 'Emerald',
    dot: 'bg-[#047857]',
    badgeBg: 'bg-[#047857]/15 border-[#047857]/40',
    badgeText: 'text-emerald-950',
    topBar: 'bg-[#047857]',
    borderHover: 'hover:border-[#047857]/65',
  },
  mint: {
    label: 'Mint',
    dot: 'bg-[#14B8A6]',
    badgeBg: 'bg-[#14B8A6]/15 border-[#0D9488]/40',
    badgeText: 'text-teal-900',
    topBar: 'bg-[#14B8A6]',
    borderHover: 'hover:border-[#14B8A6]/65',
  },
  teal: {
    label: 'Teal',
    dot: 'bg-[#0F766E]',
    badgeBg: 'bg-[#0F766E]/15 border-[#0F766E]/40',
    badgeText: 'text-teal-950',
    topBar: 'bg-[#0F766E]',
    borderHover: 'hover:border-[#0F766E]/65',
  },
  cyan: {
    label: 'Cyan',
    dot: 'bg-[#06B6D4]',
    badgeBg: 'bg-[#06B6D4]/15 border-[#0891B2]/40',
    badgeText: 'text-cyan-900',
    topBar: 'bg-[#06B6D4]',
    borderHover: 'hover:border-[#06B6D4]/65',
  },

  // Row 3: Blue -> Purple -> Fuchsia Spectrum
  blue: {
    label: 'Sky Blue',
    dot: 'bg-[#0EA5E9]',
    badgeBg: 'bg-[#0EA5E9]/15 border-[#0284C7]/40',
    badgeText: 'text-sky-900',
    topBar: 'bg-[#0EA5E9]',
    borderHover: 'hover:border-[#0EA5E9]/65',
  },
  ocean: {
    label: 'Ocean Blue',
    dot: 'bg-[#1D4ED8]',
    badgeBg: 'bg-[#1D4ED8]/15 border-[#1E40AF]/40',
    badgeText: 'text-blue-950',
    topBar: 'bg-[#1D4ED8]',
    borderHover: 'hover:border-[#1D4ED8]/65',
  },
  indigo: {
    label: 'Indigo',
    dot: 'bg-[#4338CA]',
    badgeBg: 'bg-[#4338CA]/15 border-[#3730A3]/40',
    badgeText: 'text-indigo-950',
    topBar: 'bg-[#4338CA]',
    borderHover: 'hover:border-[#4338CA]/65',
  },
  violet: {
    label: 'Violet',
    dot: 'bg-[#6D28D9]',
    badgeBg: 'bg-[#6D28D9]/15 border-[#5B21B6]/40',
    badgeText: 'text-violet-950',
    topBar: 'bg-[#6D28D9]',
    borderHover: 'hover:border-[#6D28D9]/65',
  },
  purple: {
    label: 'Purple',
    dot: 'bg-[#9333EA]',
    badgeBg: 'bg-[#9333EA]/15 border-[#7E22CE]/40',
    badgeText: 'text-purple-900',
    topBar: 'bg-[#9333EA]',
    borderHover: 'hover:border-[#9333EA]/65',
  },
  fuchsia: {
    label: 'Fuchsia',
    dot: 'bg-[#D946EF]',
    badgeBg: 'bg-[#D946EF]/15 border-[#C026D3]/40',
    badgeText: 'text-fuchsia-900',
    topBar: 'bg-[#D946EF]',
    borderHover: 'hover:border-[#D946EF]/65',
  },

  // Row 4: Rose -> Pink & Contrasting Metallics / Neutrals
  rose: {
    label: 'Rose',
    dot: 'bg-[#E11D48]',
    badgeBg: 'bg-[#E11D48]/15 border-[#BE123C]/40',
    badgeText: 'text-rose-900',
    topBar: 'bg-[#E11D48]',
    borderHover: 'hover:border-[#E11D48]/65',
  },
  pink: {
    label: 'Soft Pink',
    dot: 'bg-[#F472B6]',
    badgeBg: 'bg-[#F472B6]/15 border-[#DB2777]/40',
    badgeText: 'text-pink-900',
    topBar: 'bg-[#F472B6]',
    borderHover: 'hover:border-[#F472B6]/65',
  },
  gold: {
    label: 'Gold',
    dot: 'bg-[#B8860B]',
    badgeBg: 'bg-[#B8860B]/15 border-[#9A6E08]/40',
    badgeText: 'text-yellow-950',
    topBar: 'bg-[#B8860B]',
    borderHover: 'hover:border-[#B8860B]/65',
  },
  bronze: {
    label: 'Bronze',
    dot: 'bg-[#8B4513]',
    badgeBg: 'bg-[#8B4513]/15 border-[#7C3F11]/40',
    badgeText: 'text-amber-950',
    topBar: 'bg-[#8B4513]',
    borderHover: 'hover:border-[#8B4513]/65',
  },
  slate: {
    label: 'Slate',
    dot: 'bg-[#334155]',
    badgeBg: 'bg-[#334155]/15 border-[#334155]/40',
    badgeText: 'text-slate-900',
    topBar: 'bg-[#334155]',
    borderHover: 'hover:border-[#334155]/65',
  },
  zinc: {
    label: 'Warm Grey',
    dot: 'bg-[#71717A]',
    badgeBg: 'bg-[#71717A]/15 border-[#52525B]/40',
    badgeText: 'text-zinc-800',
    topBar: 'bg-[#71717A]',
    borderHover: 'hover:border-[#71717A]/65',
  },
};

export function getTabGroupStyles(
  mode: ThemeMode
): Record<TabGroupColor, TabGroupStyleEntry> {
  return mode === 'light' ? LIGHT_TAB_GROUP_STYLES : TAB_GROUP_STYLES;
}
