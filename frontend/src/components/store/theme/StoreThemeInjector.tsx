'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { themeService } from '@/services/theme-service';
import {
  getEcommerceThemePreset,
  applyEcommerceTheme,
  DEFAULT_LIGHT_THEME_ID,
  findMatchingPresetId,
} from '@/components/dashboard/theme/ecommerce-themes';
import type { TenantTheme } from '@/types/theme';

function applyPublishedTheme(theme: TenantTheme) {
  let style = document.querySelector<HTMLStyleElement>('style[data-store-theme]');
  if (!style) {
    style = document.createElement('style');
    style.dataset.storeTheme = '';
    document.head.appendChild(style);
  }
  style.textContent = theme.customCss ?? '';
  const preset = getEcommerceThemePreset(findMatchingPresetId(theme.primaryColor, theme.canvasColor));
  applyEcommerceTheme({
    ...preset,
    colors: {
      ...preset.colors,
      accent: theme.accentColor || preset.colors.accent,
      background: theme.canvasColor || preset.colors.background,
      card: theme.surfaceColor || preset.colors.card,
      foreground: theme.inkColor || preset.colors.foreground,
    },
    fontHeading: theme.fontHeading || preset.fontHeading,
    fontBody: theme.fontBody || preset.fontBody,
    borderRadius: theme.borderRadius || preset.borderRadius,
    cardStyle: theme.cardStyle === 'portrait-hover' || theme.cardStyle === 'square-minimal' || theme.cardStyle === 'portrait-quickadd'
      ? theme.cardStyle : preset.cardStyle,
  }, theme.themeStyle ?? preset.style);
}

export function StoreThemeInjector() {
  const isDashboard = usePathname()?.startsWith('/admin');
  useEffect(() => {
    let cancelled = false;
    themeService.getLiveTheme().then((response) => {
      if (!cancelled && response.success && response.data) applyPublishedTheme(response.data);
    }).catch(() => {
      if (!cancelled) applyEcommerceTheme(getEcommerceThemePreset(DEFAULT_LIGHT_THEME_ID));
    });

    const onPublished = (event: Event) => {
      const theme = (event as CustomEvent<TenantTheme>).detail;
      if (theme) applyPublishedTheme(theme);
    };
    window.addEventListener('tanti-theme-published', onPublished);
    return () => {
      cancelled = true;
      document.querySelector('style[data-store-theme]')?.remove();
      window.removeEventListener('tanti-theme-published', onPublished);
    };
  }, [isDashboard]);

  return null;
}
