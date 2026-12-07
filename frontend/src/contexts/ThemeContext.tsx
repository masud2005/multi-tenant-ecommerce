'use client';

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
} from 'react';
import {
  ECOMMERCE_THEMES,
  type EcommerceThemePreset,
  type ThemeMode,
  type ThemeStyle,
  getEcommerceThemePreset,
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  applyEcommerceTheme,
} from '@/components/dashboard/theme/ecommerce-themes';

export interface ThemeSettingsState {
  colorMode: ThemeMode;
  themePresetId: string;
  themeStyle: ThemeStyle;
}

export interface ThemeContextValue {
  colorMode: ThemeMode;
  themePresetId: string;
  themeStyle: ThemeStyle;
  activePreset: EcommerceThemePreset;
  isThemeModalOpen: boolean;
  setThemeModalOpen: (open: boolean) => void;
  setColorMode: (mode: ThemeMode) => void;
  toggleColorMode: () => void;
  setThemePreset: (presetId: string) => void;
  setThemeStyle: (style: ThemeStyle) => void;
  resetToDefault: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [colorMode, setColorModeState] = useState<ThemeMode>('light');
  const [themePresetId, setThemePresetIdState] = useState<string>(DEFAULT_LIGHT_THEME_ID);
  const [themeStyle, setThemeStyleState] = useState<ThemeStyle>('solid');
  const [isThemeModalOpen, setThemeModalOpen] = useState(false);
  // Set theme preset: synchronizes mode & style from the preset
  const setThemePreset = useCallback((presetId: string) => {
    const preset = getEcommerceThemePreset(presetId);
    setThemePresetIdState(preset.id);
    setColorModeState(preset.mode);
    setThemeStyleState(preset.style);

    applyEcommerceTheme(preset, preset.style);
  }, []);

  // Set color mode: auto-switches to default preset of that mode if incompatible
  const setColorMode = useCallback((newMode: ThemeMode) => {
    setColorModeState(newMode);
    const current = getEcommerceThemePreset(themePresetId);
    let nextPresetId = themePresetId;

    if (current.mode !== newMode) {
      nextPresetId = newMode === 'dark' ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID;
      setThemePresetIdState(nextPresetId);
    }

    const nextPreset = getEcommerceThemePreset(nextPresetId);
    applyEcommerceTheme(nextPreset, themeStyle);
  }, [themePresetId, themeStyle]);

  // Quick toggle mode (light <-> dark)
  const toggleColorMode = useCallback(() => {
    setColorMode(colorMode === 'dark' ? 'light' : 'dark');
  }, [colorMode, setColorMode]);

  // Set theme style ("gradient" vs "solid")
  const setThemeStyle = useCallback((newStyle: ThemeStyle) => {
    setThemeStyleState(newStyle);
    const preset = getEcommerceThemePreset(themePresetId);
    applyEcommerceTheme(preset, newStyle);
  }, [themePresetId]);

  // Reset to standard default
  const resetToDefault = useCallback(() => {
    const defaultPreset = getEcommerceThemePreset(DEFAULT_LIGHT_THEME_ID);
    setThemePresetIdState(defaultPreset.id);
    setColorModeState(defaultPreset.mode);
    setThemeStyleState(defaultPreset.style);
    applyEcommerceTheme(defaultPreset, defaultPreset.style);
  }, []);

  const activePreset = useMemo(() => {
    return getEcommerceThemePreset(themePresetId);
  }, [themePresetId]);

  const value = useMemo<ThemeContextValue>(() => ({
    colorMode,
    themePresetId,
    themeStyle,
    activePreset,
    isThemeModalOpen,
    setThemeModalOpen,
    setColorMode,
    toggleColorMode,
    setThemePreset,
    setThemeStyle,
    resetToDefault,
  }), [
    colorMode,
    themePresetId,
    themeStyle,
    activePreset,
    isThemeModalOpen,
    setColorMode,
    toggleColorMode,
    setThemePreset,
    setThemeStyle,
    resetToDefault,
  ]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    const defaultPreset = getEcommerceThemePreset(DEFAULT_LIGHT_THEME_ID);
    return {
      colorMode: 'light',
      themePresetId: DEFAULT_LIGHT_THEME_ID,
      themeStyle: 'solid',
      activePreset: defaultPreset,
      isThemeModalOpen: false,
      setThemeModalOpen: () => {},
      setColorMode: () => {},
      toggleColorMode: () => {},
      setThemePreset: () => {},
      setThemeStyle: () => {},
      resetToDefault: () => {},
    };
  }
  return ctx;
}

