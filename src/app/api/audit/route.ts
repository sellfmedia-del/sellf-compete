import { buildAuditDecisionPlan } from '../../../lib/audit-decisions';
import { NextResponse } from 'next/server';
import { resolveReportChannels, trendyolCatalogTarget } from '@/src/lib/services/trendyol-reports';
import { AuditSourceError, runAuditEngine } from '@/src/lib/services/auditService';
import { auditChannels, auditTargetError, findAuditMarket, legacyAuditMarket, reportCurrency } from '@/src/lib/audit-markets';
import { AccessError, adminClient, authenticatedClient, withCredit } from '@/src/lib/server-access';
import { prepareQuickAudit } from '../../../lib/services/quick-audit-target';
import { quickAuditDetails } from '../../../lib/quick-audit-report';
import { QUICK_AUDIT_USD } from '../../../lib/report-budget';
import { MIN_VERIFIED_RIVALS } from '../../../lib/competition-evidence';
import type { AuditReportData } from '../../../types/audit';

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const body = await request.json();
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    const type = body.type;
    const documentContent = typeof body.documentContent === 'string' ? body.documentContent : '';
    const language = body.language === 'Turkish' ? 'Turkish' : 'English';
    const focused = body.focus !== undefined;
    if ((type !== 'product' && type !== 'idea') || (!url && (!focused || body.productRef === undefined)) || url.length > 10000 || documentContent.length > 100000) {
      return NextResponse.json({ error: 'Please provide a valid target, platform and document.' }, { status: 400 });
    }
    const legacy = body.market === undefined;
    const market = legacy ? legacyAuditMarket(body.platform, type, url) : findAuditMarket(body.market);
    if (!market) return NextResponse.json({ error: 'Choose a supported target market.' }, { status: 400 });
    if (focused) {
      const admin = adminClient();
      const input = await prepareQuickAudit(admin,user.id,body,market,type,url);
      const report = await withCredit(admin,user.id,false,async () => {
        const data: AuditReportData = input.focus === 'profitability' && input.profit ? {
          quickAudit:quickAuditDetails(input.selection,input.focus,reportCurrency(market.code),0,undefined,[],[],input.target?.product.sku,input.profit),
        } : await runAuditEngine(input.url,type,'My Website',market,documentContent,language,input.target,input.selection,input.publisher,
          input.focus === 'profitability' ? undefined : input.focus,input.objectiveSelection);
        const details = data.quickAudit;
        if (!details || !Number.isFinite(details.reservedUsd) || details.reservedUsd < 0 || details.reservedUsd > QUICK_AUDIT_USD ||
          details.focus !== input.focus || details.selection.market !== input.selection.market ||
          details.channels.length !== input.selection.channels.length || details.channels.some((source,index) => source.channel !== input.selection.channels[index]) ||
          (input.focus === 'competition' && details.distinctRivals < MIN_VERIFIED_RIVALS)) {
          throw new AuditSourceError('The requested audit could not be verified.');
        }
        const product = input.name || data.product_name || input.url;
        const quickAudit = {...details,targetBasis:input.targetBasis,locale:language === 'Turkish' ? 'tr' as const : 'en' as const};
        const decisionPlan = input.objectiveSelection ? buildAuditDecisionPlan(quickAudit,input.objectiveSelection,product) : undefined;
        return {...data,quickAudit:{...quickAudit,...(decisionPlan ? {decisionPlan} : {})},product_name:product,market_code:market.code,
          report_id:crypto.randomUUID(),created_at:new Date().toISOString()};
      });
      return NextResponse.json(report);
    }
    const platform = legacy && body.platform === 'General' ? 'General' :
      auditChannels(market).find(channel => channel.id === body.platform)?.id;
    if (!platform) {
      return NextResponse.json({ error: `Choose an audit channel available in ${market.label}.` }, { status: 400 });
    }
    const admin = adminClient();
    const scope = await resolveReportChannels(admin, user.id, body.brandId, body.selection, market.code);
    const { selection, publisher } = scope ?? {};
    const targetError = auditTargetError(type, selection && platform !== 'Physical Store' ? 'My Website' : platform, url, market);
    if (targetError) return NextResponse.json({ error: targetError }, { status: 400 });

    const target = (platform === 'Trendyol' || selection) && type === 'product' ? await trendyolCatalogTarget(admin, user.id, body.brandId, url) : undefined;
    const report = await withCredit(admin, user.id, false, async () => {
      const reportData = await runAuditEngine(url, type, platform, market, documentContent, language, target, selection, publisher);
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
      return { ...reportData, topSellers, market_code: market.code, product_name: reportData.product_name || productName || 'UNNAMED INTEL ASSET', report_id: crypto.randomUUID(), created_at: new Date().toISOString() };
    });
    return NextResponse.json(report);
  } catch (error) {
    return NextResponse.json({
      error: error instanceof AccessError || error instanceof AuditSourceError ? error.message : 'The audit could not be completed. Please try again.',
      code: error instanceof AccessError ? error.code : 'AUDIT_FAILED',
    }, { status: error instanceof AccessError ? error.status : 502 });
  }
}
