'use client';

import { useState, useEffect, useCallback } from 'react';
import type { Address, Customer } from '@/types/commerce';
import { authService } from '@/services/auth';
import { addressService } from '@/services/address-service';
import type { User } from './types';


function mapStoredUser(stored: {
  id: string;
  name?: string;
  email: string;
  phone?: string;
  role?: string;
}): User {
  return {
    id: stored.id,
    name: stored.name || stored.email?.split('@')[0] || 'User',
    email: stored.email,
    phone: stored.phone || '',
    role: stored.role,
  };
}

export function useStoreAuth() {
  const [user, setUser] = useState<User | null>(() => {
    if (typeof window === 'undefined') return null;
    const stored = authService.getStoredUser();
    return stored ? mapStoredUser(stored) : null;
  });

  // Stay true until client session bootstrap finishes (avoids sign-in flash on refresh)
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [isAddressesLoading, setIsAddressesLoading] = useState<boolean>(false);
  const [customers, setCustomers] = useState<Customer[]>([]);

  // Helper to load addresses from backend database for authenticated users
  const loadAddressesFromBackend = useCallback(async () => {
    const token = authService.getStoredUser();
    if (!token) return;

    try {
      setIsAddressesLoading(true);
      const res = await addressService.getAddresses();
      if (res?.data && Array.isArray(res.data)) {
        const mappedAddresses: Address[] = res.data.map((item) => ({
          id: item.id,
          label: item.label,
          name: item.name,
          phone: item.phone,
          line1: item.line1,
          district: item.district,
          area: item.area,
          isDefaultShipping: !!item.isDefaultShipping,
          isDefaultBilling: !!item.isDefaultBilling,
        }));
        setAddresses(mappedAddresses);
      }
    } catch (err) {
      console.warn('Could not load customer addresses from backend:', err);
    } finally {
      setIsAddressesLoading(false);
    }
  }, []);

  // Bootstrap session once on mount (storage + optional token refresh)
  useEffect(() => {
    let isMounted = true;

    const bootstrap = async () => {
      try {
        // Access token still valid — restore user immediately
        if (authService.isAuthenticated()) {
          const stored = authService.getStoredUser();
          if (stored && isMounted) {
            setUser(mapStoredUser(stored));
            loadAddressesFromBackend();
          }
          return;
        }

        // Access expired but refresh token present — wait before deciding signed-out
        if (authService.hasValidRefreshToken()) {
          const token = await authService.refreshToken();
          if (!isMounted) return;
          if (token) {
            const stored = authService.getStoredUser();
            if (stored) {
              setUser(mapStoredUser(stored));
              loadAddressesFromBackend();
            }
            return;
          }
        }

        // No usable session
        if (isMounted) {
          setUser(null);
          setAddresses([]);
        }
      } finally {
        if (isMounted) setIsAuthLoading(false);
      }
    };

    bootstrap();

    return () => {
      isMounted = false;
    };
  }, [loadAddressesFromBackend]);

  const login = useCallback((_email: string) => {
    const stored = authService.getStoredUser();
    if (stored) {
      setUser(mapStoredUser(stored));
      setIsAuthLoading(false);
      loadAddressesFromBackend();
    }
  }, [loadAddressesFromBackend]);

  const register = useCallback((u: Omit<User, 'id'>) => {
    const stored = authService.getStoredUser();
    if (stored) {
      setUser(mapStoredUser(stored));
      setIsAuthLoading(false);
      loadAddressesFromBackend();
    } else {
      setUser({ ...u, id: u.email, role: 'CUSTOMER' });
      setIsAuthLoading(false);
    }
  }, [loadAddressesFromBackend]);

  const logout = useCallback(() => {
    authService.logout();
    setUser(null);
    setIsAuthLoading(false);
    setAddresses([]);
  }, []);

  const saveAddress = useCallback(async (address: Address) => {
    const { id, ...payload } = address;
    const existing = addresses.some((item) => item.id === id);
    const result = existing
      ? await addressService.updateAddress(id, payload)
      : await addressService.saveAddress(payload);
    if (!result.success || !result.data) throw new Error('Could not save address.');
    await loadAddressesFromBackend();
    return result.data;
  }, [addresses, loadAddressesFromBackend]);

  const deleteAddress = useCallback(async (id: string) => {
    await addressService.deleteAddress(id);
    await loadAddressesFromBackend();
  }, [loadAddressesFromBackend]);

  const setDefaultAddress = useCallback(async (id: string) => {
    await addressService.updateAddress(id, { isDefaultShipping: true });
    await loadAddressesFromBackend();
  }, [loadAddressesFromBackend]);

  const toggleCustomerStatus = useCallback((id: string) => {
    setCustomers((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, status: c.status === 'active' ? 'inactive' : 'active' } : c
      )
    );
  }, []);

  return {
    user,
    setUser,
    isAuthLoading,
    addresses,
    isAddressesLoading,
    customers,
    login,
    register,
    logout,
    saveAddress,
    deleteAddress,
    setDefaultAddress,
    loadAddressesFromBackend,
    toggleCustomerStatus,
  };
}
