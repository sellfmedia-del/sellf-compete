import { readAuditObjective, type AuditObjectiveSelection } from '../audit-objectives';
import type { SupabaseClient } from '@supabase/supabase-js';
import { findAuditMarket, type AuditMarket, type AuditType } from '../audit-markets';
import { ownedBrand } from '../brand-workspace-server';
import { readBrandId } from '../brand-workspace';
import { readChannelSelection, channelOptions } from '../channel-selection';
import { marketAcceptsListing, productChannel } from '../competition-evidence';
import { publicUrl } from '../input-validation';
import { catalogItems } from '../product-hub';
import { canVerifyCompetition, profitScenario, readAuditProductRef, readProfitInput, readQuickAuditFocus, type AuditTargetBasis } from '../quick-audit';
import { AccessError } from '../server-access';
import type { TrendyolCatalogTarget } from './trendyol-reports';

export async function prepareQuickAudit(admin: SupabaseClient, userId: string, body: Record<string,unknown>,
  market: AuditMarket, type: AuditType, input: string) {
  const focus = readQuickAuditFocus(body.focus);
  if (!focus) throw new AccessError('Choose a valid audit focus.',422,'INVALID_AUDIT_FOCUS');
  const id = readBrandId(body.brandId);
  if (body.brandId !== undefined && !id) throw new AccessError('Choose a valid brand.',422,'INVALID_BRAND');
  const brand = id ? await ownedBrand(admin,userId,id) : undefined;
  const selection = readChannelSelection(body.selection,brand?.details);
  if (!selection || selection.market !== market.code) {
    throw new AccessError('Choose valid channels and locations for the target market.',422,'INVALID_CHANNEL_SELECTION');
  }
  const requested = body.objectiveSelection;
  let objectiveSelection: AuditObjectiveSelection | undefined;
  if (requested !== undefined) {
    const choice = requested && typeof requested === 'object' && !Array.isArray(requested) ? requested as Record<string,unknown> : {};
    const objective = readAuditObjective(choice.objective);
    const priority = choice.priorityChannel;
    if (!objective || (priority !== undefined && (typeof priority !== 'string' || !selection.channels.includes(priority)))) {
      throw new AccessError('Choose a valid objective and a priority channel from your selected channels.',422,'INVALID_AUDIT_OBJECTIVE');
    }
    objectiveSelection = {objective,...(typeof priority === 'string' ? {priorityChannel:priority} : {})};
  }
  if (focus === 'competition' && !canVerifyCompetition(selection)) {
    throw new AccessError('Select a marketplace to verify published sales or best-seller ranks for the competition audit.',422,'COMPETITION_SOURCE_REQUIRED');
  }
  const productRef = readAuditProductRef(body.productRef);
  if (body.productRef !== undefined && (!productRef || type !== 'product')) {
    throw new AccessError('Choose a valid saved product.',422,'INVALID_AUDIT_PRODUCT');
  }
  const sameMarket = (value: string) => {
    const url = publicUrl(value);
    return url && marketAcceptsListing(url,market.code,market.amazonHost) ? url : null;
  };
  const prefers = (url: string) => selection.channels.includes(productChannel(url).toLowerCase().replaceAll(' ','-'));
  let target: TrendyolCatalogTarget | undefined;
  let name: string | undefined;
  let listing: string | null = null;
  if (productRef?.source === 'catalog') {
    const item = brand?.tier === 'pro' && catalogItems(brand.details.products ?? []).find(entry => entry.key === productRef.id);
    if (!brand || !item) throw new AccessError('This catalog product is no longer available for the selected brand.',404,'AUDIT_PRODUCT_UNAVAILABLE');
    const brandMarket = findAuditMarket(brand.details.market)?.code;
    const urls = item.urls.flatMap(value => {
      const url = sameMarket(value);
      return url && (productChannel(url) !== 'Website' || brandMarket === market.code) ? [url] : [];
    });
    listing = urls.find(prefers) ?? urls[0] ?? null;
    name = item.product.name;
    target = {brand:brand.details.name,product:item.product,urls};
  } else if (productRef?.source === 'arena') {
    const recordId = readBrandId(productRef.id);
    if (!recordId) throw new AccessError('Choose a valid Arena product.',422,'INVALID_AUDIT_PRODUCT');
    const {data,error} = await admin.from('user_products').select('product_link,product:latest_data->my_product')
      .eq('user_id',userId).eq('id',recordId).maybeSingle();
    if (error) throw error;
    if (!data) throw new AccessError('This Arena product is no longer available.',404,'AUDIT_PRODUCT_UNAVAILABLE');
    listing = sameMarket(data.product_link);
    const snapshot = data.product;
    name = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) && typeof snapshot.name === 'string'
      ? snapshot.name.trim().slice(0,200) : undefined;
  } else if (type === 'product') {
    listing = sameMarket(input);
    const onlyOffline = selection.channels.every(channel => channelOptions(market.code).offline.some(option => option.id === channel));
    if (!listing && (publicUrl(input) || !onlyOffline)) {
      throw new AccessError('Use a public product link from the selected market.',422,'INVALID_AUDIT_PRODUCT_LINK');
    }
  }
  if (focus === 'profitability' && !listing && !name && !input) {
    throw new AccessError('Choose a product or enter a target for the calculation.',422,'INVALID_AUDIT_PRODUCT');
  }
  const url = listing ?? (productRef ? name : input);
  if (!url) throw new AccessError('This product needs a name or a link in the selected market.',422,'INVALID_AUDIT_PRODUCT');
  const profit = focus === 'profitability' ? readProfitInput(body.profit,selection) : null;
  if (focus === 'profitability' && (!profit || !selection.channels.some(channel => !profitScenario(profit,channel).missing.length))) {
    throw new AccessError('Enter the product cost and complete the figures for at least one channel.',422,'INVALID_PROFIT_INPUT');
  }
  const publisher = brand ? { name:brand.details.name,website:brand.details.website } : undefined;
  const targetBasis: AuditTargetBasis = productRef && !listing ? 'saved-name' : listing ? 'listing' : 'description';
  return {focus,selection,target,name,url,profit,publisher,targetBasis,objectiveSelection};
}
