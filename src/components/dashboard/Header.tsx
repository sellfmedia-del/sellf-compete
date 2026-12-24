'use client'; 

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation'; 
// YENİ İKON: Lock eklendi
import { User, Settings, History, LogOut, ChevronDown, LayoutGrid, Radar, Zap, Lock, Plus, Check } from 'lucide-react';
import { useBrandWorkspace } from './BrandWorkspaceProvider';
import { isUnpaidTrial } from '@/src/lib/payment-policy';
import { createClient } from '@/src/utils/supabase/client'; 

export default function Header() {
  // İki farklı dropdown olacağı için state'leri ayırdık
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [brandError, setBrandError] = useState('');
  const [switching, setSwitching] = useState(false);
  const workspace = useBrandWorkspace();
  const demo = workspace?.demo ?? false;

  // YENİ: Trial durumu
  const [isTrial, setIsTrial] = useState(false);
  
  const router = useRouter();
  const supabase = createClient();
  const proBrandSelected = workspace?.state?.brands.some(brand => brand.id === workspace.state?.selectedId && brand.tier === 'pro' && brand.selectable);
  const productsLocked = isTrial && !proBrandSelected;

  // YENİ: Trial durumunu çek (sadece My Products linkine kilit ikonu göstermek için)
  useEffect(() => {
    if (demo) return;
    const fetchTrialStatus = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data } = await supabase
        .from('profiles')
        .select('is_trial,paddle_subscription_id,paddle_status')
        .eq('id', user.id)
        .single();

      if (data) setIsTrial(isUnpaidTrial(data));
    };
    fetchTrialStatus();
  }, [supabase, demo]);

  async function changeBrand(id: string) {
    setSwitching(true);
    setBrandError('');
    try {
      await workspace?.select(id);
      setIsProfileOpen(false);
      if (!demo) router.push('/dashboard');
    } catch (error) {
      setBrandError(error instanceof Error ? error.message : 'Could not switch brands.');
    } finally { setSwitching(false); }
  }

  function addBrand() {
    const draft = workspace?.state?.brands.find(brand => brand.canResumeCheckout);
    workspace?.setEditor(draft ?? 'new');
    setIsProfileOpen(false);
    if (!demo) router.push('/dashboard');
  }

  const handleLogOut = async () => {
    await supabase.auth.signOut(); 
    router.push('/'); 
    router.refresh(); 
  };

  return (
    <header className="h-20 border-b border-zinc-900 bg-[#0a0a0a]/80 backdrop-blur-md sticky top-0 z-50 px-3 sm:px-8 flex items-center justify-between">
      
      {/* SOL: Logo & Yeni Navigasyon Dropdown */}
      <div className="flex items-center gap-3 sm:gap-10">
        <Link href={demo ? '/workspace-preview' : '/dashboard'} className="text-lg sm:text-xl font-black tracking-tighter uppercase italic text-white hover:text-orange-500 transition-colors">
          SELLF<span className="text-orange-500">COMPETE</span>
        </Link>

        {/* YENİ: Workspace Dropdown */}
        {!demo && <div className="relative">
          <button 
            onClick={() => {
              setIsNavOpen(!isNavOpen);
              setIsProfileOpen(false); // Diğerini kapat
            }}
            aria-label="Dashboard tools"
            className="flex items-center gap-2 px-3 sm:px-5 py-2.5 bg-zinc-900/50 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 rounded-full transition-all group"
          >
            <LayoutGrid size={16} className="text-zinc-400 group-hover:text-orange-500 transition-colors" />
            <span className="hidden sm:inline text-xs font-black uppercase tracking-widest text-zinc-300 group-hover:text-white">Workspace</span>
            <ChevronDown size={14} className={`text-zinc-500 transition-transform duration-300 ${isNavOpen ? 'rotate-180' : ''}`} />
          </button>

          {/* Workspace Menü İçeriği */}
          {isNavOpen && (
            <div className="absolute left-0 top-full mt-3 w-64 bg-zinc-900/95 backdrop-blur-xl border border-zinc-800 rounded-3xl p-3 shadow-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-200">
              <ul className="space-y-2">
                <li>
                  <Link 
                    href="/dashboard" 
                    onClick={() => setIsNavOpen(false)}
                    className="flex items-start gap-4 p-3 rounded-2xl hover:bg-white/5 transition-colors group"
                  >
                    <div className="w-10 h-10 bg-zinc-800/50 rounded-xl flex items-center justify-center group-hover:bg-orange-500/20 group-hover:text-orange-500 transition-colors">
                      <Zap size={18} />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-white mb-0.5">Quick Audit</p>
                      <p className="text-[10px] font-medium text-zinc-500">Single market scan</p>
                    </div>
                  </Link>
                </li>
                <li>
                  <Link 
                    href={demo ? '/workspace-preview?view=products' : proBrandSelected ? '/dashboard/my-products?view=brand-catalog' : '/dashboard/my-products'}
                    onClick={() => setIsNavOpen(false)}
                    className="flex items-start gap-4 p-3 rounded-2xl hover:bg-white/5 transition-colors group border border-transparent hover:border-zinc-800"
                  >
                    <div className="w-10 h-10 bg-zinc-800/50 rounded-xl flex items-center justify-center group-hover:bg-blue-500/20 group-hover:text-blue-500 transition-colors relative">
                      <Radar size={18} />
                      {/* YENİ: Trial kullanıcısına kilit rozeti */}
                      {productsLocked && (
                        <div className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-orange-500 rounded-full flex items-center justify-center border-2 border-zinc-900">
                          <Lock size={10} className="text-black" />
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="text-sm font-bold text-white mb-0.5 flex items-center gap-2">
                        My Products
                        {/* YENİ: Trial kullanıcısına metin ipucu */}
                        {productsLocked && (
                          <span className="text-[9px] font-black uppercase tracking-widest text-orange-500 bg-orange-500/10 px-2 py-0.5 rounded-full">
                            Pro
                          </span>
                        )}
                      </p>
                      <p className="text-[10px] font-medium text-zinc-500">
                        {productsLocked ? 'Subscribe to unlock continuous tracking' : 'Product reports and competitor tracking'}
                      </p>
                    </div>
                  </Link>
                </li>
              </ul>
            </div>
          )}
        </div>}
      </div>
      
      {/* SAĞ: Profil İkonu & Dropdown (Eski Hali Korundu) */}
      <div className="relative">
        <button 
          type="button"
          aria-label="Profile and brands"
          aria-expanded={isProfileOpen}
          onClick={() => {
            setIsProfileOpen(!isProfileOpen);
            setIsNavOpen(false); // Diğerini kapat
          }}
          className="flex items-center gap-2 group p-1.5 rounded-full hover:bg-zinc-800/50 transition-colors"
        >
          <div className="w-10 h-10 bg-zinc-800 rounded-full border border-zinc-700 flex items-center justify-center group-hover:border-zinc-600 transition-colors">
            <User size={18} className="text-zinc-400 group-hover:text-white transition-colors" />
          </div>
          <ChevronDown size={14} className={`text-zinc-600 group-hover:text-zinc-300 transition-transform duration-300 ${isProfileOpen ? 'rotate-180' : ''}`} />
        </button>

        {isProfileOpen && (
          <div className="absolute right-0 top-full mt-3 w-64 max-w-[calc(100vw-2rem)] bg-zinc-900 border border-zinc-800 rounded-3xl p-3 shadow-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-200">
            {workspace?.state && (
              <div className="mb-2 border-b border-zinc-800 pb-2">
                <p className="px-3 pb-1 text-xs font-semibold text-zinc-400">Your brands</p>
                <ul className="max-h-60 space-y-1 overflow-y-auto">
                  {workspace.state.brands.filter(brand => brand.selectable).map(brand => (
                    <li key={brand.id}>
                      <button type="button" aria-pressed={brand.id === workspace.state?.selectedId} disabled={switching}
                        onClick={() => void changeBrand(brand.id)} className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-800 aria-pressed:bg-zinc-800">
                        <span className="min-w-0 truncate">{brand.details.name}</span>
                        {brand.id === workspace.state?.selectedId && <Check size={15} className="shrink-0 text-orange-400" />}
                      </button>
                    </li>
                  ))}
                </ul>
                {(workspace.state.brands.length > 0 || workspace.state.canStart) && <button type="button" onClick={addBrand} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-orange-400 hover:bg-zinc-800">
                  <Plus size={16} /> {workspace.state.brands.some(brand => brand.canResumeCheckout) ? 'Continue brand setup' : 'Add brand'}
                </button>}
                {brandError && <p role="alert" className="px-3 text-sm text-red-300">{brandError}</p>}
              </div>
            )}
            {!demo && (
            <ul className="space-y-1">
              <li>
                <Link href="/dashboard/account" onClick={() => setIsProfileOpen(false)} className="flex items-center gap-3 px-4 py-3 rounded-2xl text-sm text-zinc-300 hover:bg-white/5 hover:text-white transition-colors">
                  <Settings size={16} /> Account Settings
                </Link>
              </li>
              <li>
                <Link href="/dashboard/history" onClick={() => setIsProfileOpen(false)} className="flex items-center gap-3 px-4 py-3 rounded-2xl text-sm text-zinc-300 hover:bg-white/5 hover:text-white transition-colors">
                  <History size={16} /> Audit History
                </Link>
              </li>
              <li className="pt-2 mt-2 border-t border-zinc-800">
                <button 
                  onClick={handleLogOut} 
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-sm text-orange-500 hover:bg-orange-500/10 transition-colors"
                >
                  <LogOut size={16} /> Log Out
                </button>
              </li>
            </ul>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
