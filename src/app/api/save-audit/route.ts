// Dosya Yolu: app/api/save-audit/route.ts
import { isUnpaidTrial } from '@/src/lib/payment-policy';
import { previewIsReadOnly } from '@/src/lib/preview-safety';
import { NextResponse } from "next/server";
// ESKİ SİLİNDİ: import { supabase } from "@/src/lib/supabase"; 
// YENİ EKLENDİ: Çerezleri okuyabilen sunucu tarafı güvenli istemcimiz
import { createClient } from "@/src/utils/supabase/server"; 

// KESİN ÇÖZÜM 1: Vercel'in bu API'yi önbelleğe almasını (cache) YASAKLIYORUZ.
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (previewIsReadOnly()) return NextResponse.json({ error: 'Preview is read-only.' }, { status: 403 });
  try {
    // YENİ: İstemciyi başlat ve oturum açmış kullanıcıyı (çerezlerden) yakala
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

  // YENİ GÜVENLİK DUVARI: Kullanıcı giriş yapmamışsa veritabanına gitmesini engelle
    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized access" }, { status: 401 });
    }

    // YENİ: TRIAL KİLİDİ — trial kullanıcısı geçmişe kayıt yapamaz
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('is_trial,paddle_subscription_id,paddle_status')
      .eq('id', user.id)
      .single();

    if (profileError || !profile) return NextResponse.json({ error: 'Your profile could not be loaded.' }, { status: 503 });
    if (isUnpaidTrial(profile)) {
      return NextResponse.json({ 
        error: "Saving to history is a subscriber feature. Please upgrade to unlock this.",
        trialRestricted: true,
      }, { status: 403 });
    }

    const body = await req.json();
    const { raw_data, status } = body;
    let { input_type, platform } = body;

    // KESİN ÇÖZÜM 2 (Sterilizasyon): 
    // Vercel cache'inden dolayı eski kod çalışır ve inatla "unknown" gelirse, 
    // Supabase'in çökmemesi için geçerli değerlere (product ve Trendyol) zorluyoruz.
    if (!input_type || input_type === "unknown") {
        input_type = "product";
    }
    
    if (!platform || platform === "unknown") {
        platform = "Trendyol";
    }

    // Supabase'e güvenli, temizlenmiş veriyi yazıyoruz (Artık user_id dahil!)
    const { data, error } = await supabase
      .from('audits')
      .insert([
        { 
          raw_data: raw_data, 
          status: status || "completed",
          input_type: input_type,
          platform: platform,
          user_id: user.id // YENİ: ZORUNLU KILDIĞIN ALAN BURADAN DOLUYOR
        }
      ]);

    if (error) {
      console.error("Supabase Insert Error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("Save Audit Error:", error);
    return NextResponse.json({ error: "Failed to save audit" }, { status: 500 });
  }
}
