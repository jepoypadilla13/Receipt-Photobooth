export const colors = {
  bg: '#0a0a0a',
  surface: '#141414',
  surfaceElevated: '#1c1c1c',
  border: '#262626',
  borderStrong: '#333333',

  textPrimary: '#ffffff',
  textSecondary: '#a3a3a3',
  textMuted: '#6b6b6b',
  textDim: '#4a4a4a',

  accent: '#ffffff',
  accentFg: '#0a0a0a',

  success: '#4ade80',
  danger: '#f87171',
  dangerSoft: '#2a1515',

  overlay: 'rgba(0,0,0,0.6)',
  flash: 'rgba(255,255,255,0.85)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
};

export const radii = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  pill: 999,
};

export const type = {
  display: { fontSize: 56, fontWeight: '800' as const, letterSpacing: 1 },
  title: { fontSize: 24, fontWeight: '700' as const, letterSpacing: 0.3 },
  heading: { fontSize: 18, fontWeight: '700' as const, letterSpacing: 0.3 },
  body: { fontSize: 15, fontWeight: '500' as const },
  label: { fontSize: 13, fontWeight: '500' as const },
  caption: { fontSize: 12, fontWeight: '500' as const },
  overline: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.2 },
};

export const shadows = {
  soft: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  glow: {
    shadowColor: '#ffffff',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 6,
  },
};
