'use client';

import { useCallback, useMemo } from 'react';
import { normalizeLandingConfig, type LandingConfig } from '@/lib/landing-config';
import { useTenant } from '@/contexts/TenantContext';
import { themeService } from '@/services/theme-service';

export function useLandingConfig() {
  const { tenant, isLoading, refetchTenant } = useTenant();
  const config = useMemo(() => normalizeLandingConfig(tenant.landingConfig), [tenant.landingConfig]);
  const save = useCallback(async (next: LandingConfig) => {
    const result = await themeService.updateLanding(normalizeLandingConfig(next));
    if (!result.success) throw new Error('Could not publish the homepage.');
    await refetchTenant();
  }, [refetchTenant]);

  return { config, ready: !isLoading && Boolean(tenant.id), save };
}
