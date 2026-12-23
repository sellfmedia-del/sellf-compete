import type { Metadata } from "next";
import { cookies } from 'next/headers';
import Header from '@/src/components/dashboard/Header';
import { BrandWorkspaceProvider } from '@/src/components/dashboard/BrandWorkspaceProvider';
import { adminClient } from '@/src/lib/server-access';
import { BRAND_COOKIE, loadBrandWorkspace } from '@/src/lib/brand-workspace-server';
import { createClient } from '@/src/utils/supabase/server';

export const metadata: Metadata = {
  title: "Dashboard | SellfCompete",
  description: "Market Intelligence Hub",
};

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  const selected = (await cookies()).get(BRAND_COOKIE)?.value;
  const workspace = user ? await loadBrandWorkspace(adminClient(), user.id, selected).catch(() => null) : null;
  return (
    <BrandWorkspaceProvider initial={workspace}>
      <div className="min-h-screen bg-[#0a0a0a] text-zinc-100 flex flex-col font-sans">
        <Header />
        <main className="flex-1">{children}</main>
      </div>
    </BrandWorkspaceProvider>
  );
}
