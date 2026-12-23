'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CheckoutEventNames, initializePaddle } from '@paddle/paddle-js';
import type { Brand, BrandDetails, BrandWorkspace } from '@/src/lib/brand-workspace';
import type { SubscriptionTier } from '@/src/lib/payment-policy';

type EditBrand = 'new' | Brand | null;
type WorkspaceContext = {
  state: BrandWorkspace | null;
  editor: EditBrand;
  setEditor: (value: EditBrand) => void;
  select: (id: string) => Promise<void>;
  save: (details: BrandDetails, primary: boolean, tier: SubscriptionTier | null, id?: string) => Promise<void>;
  checkout: (id: string) => Promise<void>;
  manage: (id: string) => Promise<void>;
  reload: () => Promise<BrandWorkspace | null>;
  demo: boolean;
  paymentId: string | null;
  setPaymentId: (id: string | null) => void;
  checkoutError: string;
};

const Context = createContext<WorkspaceContext | null>(null);

async function request<T>(input?: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/brands', input
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }
    : { cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Brand details are temporarily unavailable.');
  return result as T;
}

export function BrandWorkspaceProvider({ initial, children, demo = false }: { initial: BrandWorkspace | null; children: ReactNode; demo?: boolean }) {
  const [state, setState] = useState(initial);
  const [editor, setEditor] = useState<EditBrand>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState('');
  const storageKey = demo ? `sellfcompete-preview-${initial?.brands.length ? 'switch' : 'setup'}` : null;

  useEffect(() => {
    if (!storageKey) return;
    const restore = window.setTimeout(() => {
      try {
        const saved = sessionStorage.getItem(storageKey);
        if (saved) setState(JSON.parse(saved) as BrandWorkspace);
      } catch { /* This preview also works when session storage is unavailable. */ }
    }, 0);
    return () => window.clearTimeout(restore);
  }, [storageKey]);

  function updateDemo(change: (workspace: BrandWorkspace) => BrandWorkspace) {
    if (!state) return;
    const updated = change(state);
    setState(updated);
    if (storageKey) {
      try { sessionStorage.setItem(storageKey, JSON.stringify(updated)); }
      catch { /* The current preview state is still available. */ }
    }
  }

  async function reload() {
    if (demo) return state;
    const workspace = await request<BrandWorkspace>();
    setState(workspace);
    return workspace;
  }

  async function select(id: string) {
    if (demo) {
      updateDemo(current => ({ ...current, selectedId: id }));
    } else {
      await request({ action: 'select', id });
      await reload();
    }
    setEditor(null);
  }

  async function checkout(id: string) {
    setCheckoutError('');
    if (demo) {
      updateDemo(current => ({
        ...current, selectedId: id,
        brands: current.brands.map(brand => brand.id === id
          ? { ...brand, status: 'active', selectable: true, canResumeCheckout: false }
          : brand),
      }));
      return;
    }
    const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
    if (!token) throw new Error('Checkout is temporarily unavailable.');
    const result = await request<{ transactionId?: string; pending?: boolean }>({ action: 'checkout', id });
    if (result.pending) {
      setPaymentId(id);
      return;
    }
    if (!result.transactionId) throw new Error('Checkout is temporarily unavailable.');
    const paddle = await initializePaddle({
      token,
      environment: process.env.NEXT_PUBLIC_PADDLE_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
      eventCallback: event => {
        if (event.name === CheckoutEventNames.CHECKOUT_ERROR) setCheckoutError('Checkout could not open. Use Resume checkout to try again.');
        if (event.name === CheckoutEventNames.CHECKOUT_COMPLETED) {
          const url = new URL('/dashboard', location.origin);
          url.searchParams.set('brandPayment', id);
          if (location.pathname === '/dashboard') {
            window.history.replaceState(null, '', url);
            setPaymentId(id);
          } else {
            window.location.assign(url);
          }
        }
      },
    });
    if (!paddle) throw new Error('Checkout could not be loaded.');
    paddle.Checkout.open({ transactionId: result.transactionId });
  }

  async function save(details: BrandDetails, primary: boolean, tier: SubscriptionTier | null, id?: string) {
    if (demo) {
      const brandId = id ?? crypto.randomUUID();
      const brand: Brand = { id: brandId, primary, details, tier, status: primary ? 'active' : 'pending', selectable: primary, canManage: false, canResumeCheckout: !primary };
      updateDemo(current => ({
        ...current, selectedId: primary ? brandId : current.selectedId,
        brands: id ? current.brands.map(previous => previous.id === id ? { ...previous, details } : previous) : [...current.brands, brand],
      }));
      setEditor(null);
      return;
    }
    const saved = await request<{ id: string }>({ action: 'save', id, primary, tier, details });
    await reload();
    setEditor(null);
    if (!primary && !id) {
      try { await checkout(saved.id); }
      catch (error) { setCheckoutError(error instanceof Error ? error.message : 'Use Resume checkout to try again.'); }
    }
  }

  async function manage(id: string) {
    const result = await request<{ url: string }>({ action: 'manage', id });
    window.location.assign(result.url);
  }

  return <Context.Provider value={{ state, editor, setEditor, select, save, checkout, manage, reload, demo, paymentId, setPaymentId, checkoutError }}>{children}</Context.Provider>;
}

export function useBrandWorkspace() { return useContext(Context); }
