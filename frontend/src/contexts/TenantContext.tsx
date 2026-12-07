'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { Tenant, TenantModules } from '@/types/tenant';
import { storeService } from '@/services/store-service';
import {
  parseStoreShipping,
  type StoreShippingSettings,
} from '@/utils/store-shipping';
import { parseAuthPage } from '@/lib/auth-page';

const EMPTY_TENANT: Tenant = {
  id: '',
  slug: '',
  domain: '',
  name: '',
  tagline: '',
  plan: 'unknown',
  planState: 'unknown',
  currency: { code: '', symbol: '', position: 'prefix', rate: 0 },
  theme: { primaryColor: '', accentColor: '', fontSans: '', fontDisplay: '', borderRadius: '' },
  modules: { ecommerce: false, pos: false, inventory: false, analytics: false, marketing: false, customDomain: false },
  contact: { email: '', phone: '', address: '' },
};

interface PublicStoreInfo {
  landingConfig?: unknown;
  id?: string;
  slug?: string;
  name?: string;
  tagline?: string;
  domain?: string;
  customDomain?: string;
  logo?: string;
  logoUrl?: string;
  favicon?: string;
  faviconUrl?: string;
  plan?: Tenant['plan'];
  planState?: Tenant['planState'];
  currency?: string;
  currencySymbol?: string;
  currencyPosition?: Tenant['currency']['position'];
  theme?: Tenant['theme'];
  announcement?: string;
  announcementEnabled?: boolean;
  modules?: Tenant['modules'];
  contact?: Partial<Tenant['contact']>;
  socials?: Tenant['socials'];
  settings?: Tenant['settings'];
}

export interface TenantContextValue {
  tenant: Tenant;
  shipping: StoreShippingSettings | null;
  isSuspended: boolean;
  isLoading: boolean;
  formatPrice: (amount: number) => string;
  hasModule: (moduleKey: keyof TenantModules) => boolean;
  refetchTenant: () => Promise<void>;
}

const TenantContext = createContext<TenantContextValue | null>(null);

export function TenantProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [liveTenant, setLiveTenant] = useState<Tenant | null>(null);
  // Start loading so storefront never flashes mock announcement before API.
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const fallbackTenant = EMPTY_TENANT;

  const fetchTenantData = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await storeService.getPublicStoreInfo();
      if (res && res.data) {
        const raw = res.data as unknown as PublicStoreInfo;
        const mapped: Tenant = {
          id: raw.id || '',
          landingConfig: raw.landingConfig,
          slug: raw.slug || '',
          // Branding/contact: live API only — never inject mock Tanti defaults
          name: typeof raw.name === 'string' ? raw.name : '',
          tagline: typeof raw.tagline === 'string' ? raw.tagline : '',
          domain: raw.domain || fallbackTenant.domain,
          customDomain: raw.customDomain || fallbackTenant.customDomain,
          logoUrl:
            typeof raw.logo === 'string' && raw.logo.trim()
              ? raw.logo.trim()
              : typeof raw.logoUrl === 'string' && raw.logoUrl.trim()
                ? raw.logoUrl.trim()
                : undefined,
          faviconUrl:
            typeof raw.favicon === 'string' && raw.favicon.trim()
              ? raw.favicon.trim()
              : typeof raw.faviconUrl === 'string' && raw.faviconUrl.trim()
                ? raw.faviconUrl.trim()
                : undefined,
          plan: raw.plan ? raw.plan.toLowerCase() as Tenant['plan'] : fallbackTenant.plan,
          planState: raw.planState || fallbackTenant.planState,
          currency: {
            code: raw.currency || fallbackTenant.currency.code,
            symbol: raw.currencySymbol || fallbackTenant.currency.symbol,
            rate: fallbackTenant.currency.rate,
            position: raw.currencyPosition || fallbackTenant.currency.position,
          },
          theme: raw.theme || fallbackTenant.theme,
          announcement:
            typeof raw.announcement === 'string' ? raw.announcement : undefined,
          announcementEnabled:
            typeof raw.announcementEnabled === 'boolean'
              ? raw.announcementEnabled
              : false,
          authPage: parseAuthPage(raw.settings?.authPage),
          modules: raw.modules
            ? { ...fallbackTenant.modules, ...raw.modules, ecommerce: raw.modules.ecommerce === true }
            : fallbackTenant.modules,
          contact: {
            email: raw.contact?.email || '',
            phone: raw.contact?.phone || '',
            whatsapp: raw.contact?.whatsapp || '',
            address: raw.contact?.address || '',
            workingHours: raw.contact?.workingHours || '',
            responseTime: raw.contact?.responseTime || '',
            supportTeam: raw.contact?.supportTeam || '',
          },
          socials: raw.socials || {},
          settings: raw.settings,
          shipping: parseStoreShipping(raw.settings?.shipping),
        };
        setLiveTenant(mapped);
      } else {
        setLiveTenant(null);
      }
    } catch {
      setLiveTenant(null);
    } finally {
      setIsLoading(false);
    }
  }, [fallbackTenant]);

  useEffect(() => {
    void fetchTenantData();
  }, [fetchTenantData]);

  const activeTenant = liveTenant ?? EMPTY_TENANT;
  const isSuspended = activeTenant.planState === 'suspended';

  const formatPrice = useCallback(
    (amount: number) => {
      const { symbol, position } = activeTenant.currency;
      const formattedNum = amount.toLocaleString('en-US', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });
      if (!activeTenant.id || !symbol) return formattedNum;
      return position === 'prefix'
        ? `${symbol}${formattedNum}`
        : `${formattedNum} ${symbol}`;
    },
    [activeTenant.currency]
  );

  const hasModule = useCallback(
    (moduleKey: keyof TenantModules): boolean => {
      return Boolean(activeTenant.modules?.[moduleKey]);
    },
    [activeTenant.modules]
  );

  const refetchTenant = useCallback(async () => {
    await fetchTenantData();
  }, [fetchTenantData]);

  const shipping = useMemo(() => activeTenant.shipping ?? null, [activeTenant.shipping]);

  const value = useMemo<TenantContextValue>(
    () => ({
      tenant: activeTenant,
      shipping,
      isSuspended,
      isLoading,
      formatPrice,
      hasModule,
      refetchTenant,
    }),
    [
      activeTenant,
      shipping,
      isSuspended,
      isLoading,
      formatPrice,
      hasModule,
      refetchTenant,
    ]
  );

  return (
    <TenantContext.Provider value={value}>{children}</TenantContext.Provider>
  );
}

export function useTenant(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    throw new Error('useTenant must be used within TenantProvider');
  }
  return ctx;
}
