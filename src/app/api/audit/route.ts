import { NextResponse } from 'next/server';
import { AuditSourceError, runAuditEngine } from '@/src/lib/services/auditService';
import { amazonMarketplace, publicUrl } from '@/src/lib/input-validation';
import { AccessError, adminClient, authenticatedClient, withCredit } from '@/src/lib/server-access';

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const body = await request.json();
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    const type = body.type;
    const platform = typeof body.platform === 'string' ? body.platform : '';
    const documentContent = typeof body.documentContent === 'string' ? body.documentContent : '';
    const language = body.language === 'Turkish' ? 'Turkish' : 'English';
    const platforms = ['Trendyol', 'Amazon', 'My Website', 'N11', 'Physical Store', 'General'];
    if (!['product', 'idea'].includes(type) || !platforms.includes(platform) || !url || url.length > 10000 || documentContent.length > 100000) {
      return NextResponse.json({ error: 'Please provide a valid target, platform and document.' }, { status: 400 });
    }
    if (type === 'product' && platform !== 'Physical Store' && !publicUrl(url)) {
      return NextResponse.json({ error: 'Please enter a valid public product URL.' }, { status: 400 });
    }
    if (type === 'product' && platform === 'Amazon' && !amazonMarketplace(url)) {
      return NextResponse.json({ error: 'Enter the full product URL from your Amazon marketplace.' }, { status: 400 });
    }

    const report = await withCredit(adminClient(), user.id, false, async () => {
      const reportData = await runAuditEngine(url, type, platform, documentContent, language);
      if (!reportData || !Array.isArray(reportData.topSellers) || !reportData.deepSentiment || !reportData.marketEconomics || !reportData.strategicGaps) {
        throw new Error('The report response was incomplete.');
      }
      const topSellers = reportData.topSellers.filter((seller: { brand_product?: unknown } | null) =>
        typeof seller?.brand_product === 'string' && /[\p{L}\p{N}]/u.test(seller.brand_product) &&
        !/^(?:n\/?a|unknown|unavailable|not available|bilinmiyor|veri yok)$/i.test(seller.brand_product.trim())
      );
      if (!topSellers.length) throw new AuditSourceError('The audit found no comparable products. Try a more specific product or category.');
      let productName = "";
      
      if (type === 'product' && url) {
        try {
          const decodedUrl = decodeURIComponent(url);
          const urlObj = new URL(decodedUrl);
          const pathParts = urlObj.pathname.split('/').filter(Boolean);
          const slug = pathParts.find(p => p.includes('-p-') || p.length > 12) || pathParts[0] || "";
          
          if (slug) {
            productName = slug.split('-p-')[0].replace(/-/g, ' ').replace(/_/g, ' ').toUpperCase();
          } else {
            productName = `${platform.toUpperCase()} PRODUCT AUDIT`;
          }
        } catch {
          productName = `${platform.toUpperCase()} PRODUCT AUDIT`;
        }
      } else if (type === 'idea' && url) {
        const words = url.trim().split(/\s+/);
        productName = words.slice(0, 5).join(' ').toUpperCase() + (words.length > 5 ? '...' : '');
      }
      return { ...reportData, topSellers, product_name: productName || 'UNNAMED INTEL ASSET', report_id: crypto.randomUUID(), created_at: new Date().toISOString() };
    });
    return NextResponse.json(report);
  } catch (error) {
    return NextResponse.json({
      error: error instanceof AccessError || error instanceof AuditSourceError ? error.message : 'The audit could not be completed. Please try again.',
      code: error instanceof AccessError ? error.code : 'AUDIT_FAILED',
    }, { status: error instanceof AccessError ? error.status : 502 });
  }
}
