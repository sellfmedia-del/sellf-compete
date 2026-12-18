// Dosya Yolu: src/hooks/useMyProducts.ts
'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/src/utils/supabase/client';

import type { ArenaSnapshot } from '@/src/lib/arena-data';

export type UserProduct = {
  id: string;
  product_link: string;
  category: string;
  platform: string;
  competitor_brands: string[];   // YENİ: Hata veren eksik tanım eklendi
  competitor_products: string[]; // YENİ: Rakiplerin link dizisi eklendi
  created_at: string;
  updated_at: string;
  latest_data: ArenaSnapshot | null;
  historical_data: ArenaSnapshot[] | null;          // YENİ: Geçmiş veri tanımı eklendi
};

export function useMyProducts() {
  const [products, setProducts] = useState<UserProduct[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  
  const supabase = createClient();

  const fetchProducts = useCallback(() => {
    return supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (user) {
        const { data, error } = await supabase.from('user_products').select('*').eq('user_id', user.id).order('created_at', { ascending: false });
        if (error) console.error('Error fetching products:', error);
        else if (data) setProducts(data);
      }
    }).finally(() => setIsLoading(false));
  }, [supabase]);

  // YENİ: ARENA ÜRÜN SİLME FONKSİYONU
  const deleteProduct = async (id: string) => {
    const { error } = await supabase
      .from('user_products')
      .delete()
      .eq('id', id);

    if (!error) {
      // Sayfayı tamamen tazelemek yerine yerel state'den anında düşürerek hız kazandırıyoruz
      setProducts((prev) => prev.filter((product) => product.id !== id));
      return { success: true };
    } else {
      console.error("Error deleting product:", error);
      return { success: false, error };
    }
  };

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // API'den yeni ürün eklendiğinde listeyi tazelemek için fetchProducts'ı da dışarı aktarıyoruz
  // YENİ: deleteProduct dışarı aktarılanlar arasına eklendi
  return { products, isLoading, refreshProducts: () => { setIsLoading(true); return fetchProducts(); }, deleteProduct };
}