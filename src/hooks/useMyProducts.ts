'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/src/utils/supabase/client';
import { isUnpaidTrial } from '@/src/lib/payment-policy';
import type { ArenaSnapshot } from '@/src/lib/arena-data';

export type UserProduct = {
  id: string;
  product_link: string;
  category: string;
  platform: string;
  competitor_brands: string[];
  competitor_products: string[];
  created_at: string;
  updated_at: string;
  latest_data: ArenaSnapshot | null;
  historical_data: ArenaSnapshot[] | null;
};

export function useMyProducts(demo: boolean, fixtures: UserProduct[]) {
  const [products, setProducts] = useState<UserProduct[]>(fixtures);
  const [canScan, setCanScan] = useState(demo);
  const [isLoading, setIsLoading] = useState(!demo);
  const [error, setError] = useState('');

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (demo || signal?.aborted) return;
    try {
      const supabase = createClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (!user || authError) throw new Error('Your session could not be verified.');
      let profileQuery = supabase.from('profiles').select('paddle_status,paddle_subscription_id,is_trial').eq('id', user.id);
      if (signal) profileQuery = profileQuery.abortSignal(signal);
      const { data: profile, error: profileError } = await profileQuery.single();
      if (profileError) throw profileError;
      const active = profile?.paddle_status === 'active';
      if (signal?.aborted) return;
      setCanScan(active && !isUnpaidTrial(profile));
      if (!active) return;
      let list = supabase.from('user_products').select('*').eq('user_id', user.id).order('updated_at', { ascending: false });
      if (signal) list = list.abortSignal(signal);
      const { data, error } = await list;
      if (error) throw error;
      if (!signal?.aborted) setProducts(data);
    } catch {
      if (!signal?.aborted) setError('Arena records could not be loaded. Try again.');
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, [demo]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => refresh(controller.signal));
    return () => controller.abort();
  }, [refresh]);

  function replaceProduct(product: UserProduct) {
    setProducts(items => [...items.filter(item => item.id !== product.id), product]);
  }

  async function deleteProduct(id: string) {
    if (demo) return;
    const { error } = await createClient().from('user_products').delete().eq('id', id);
    if (error) throw new Error('The Arena record could not be deleted.');
    setProducts(items => items.filter(item => item.id !== id));
  }

  return { products, isLoading, canScan, error, replaceProduct, deleteProduct, retry: () => { setIsLoading(true); setError(''); return refresh(); } };
}
