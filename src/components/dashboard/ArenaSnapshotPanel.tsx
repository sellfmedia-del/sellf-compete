'use client';

import { useState } from 'react';
import { Package, ShoppingCart, Store, LineChart, AlertCircle, MessageSquare, Tag, Award, Users, Search, TrendingUp } from 'lucide-react';
import type { DemandEvidence, Feedback } from '@/src/lib/competition-evidence';
import type { ArenaSnapshot } from '@/src/lib/arena-data';
import { publicUrl } from '@/src/lib/input-validation';
import { channelOptions } from '@/src/lib/channel-selection';
import SourceFieldCoverage from './SourceFieldCoverage';

function PublishedDemand({ signals }: { signals?: DemandEvidence[] }) {
  return signals?.filter(signal => signal.kind === 'sales' || signal.metric === 'bestselling').map(signal => {
    const url = publicUrl(signal.url);
    if (!url) return null;
    return <a key={url + (signal.kind === 'sales' ? signal.period : signal.scope)} href={url} target="_blank" rel="noreferrer"
      className="block text-sm text-orange-300 underline">
      {signal.kind === 'sales' ? `${signal.units}${signal.atLeast ? '+' : ''} units · ${signal.period}` : `#${signal.position} · ${signal.scope}`}
    </a>;
  });
}

function ReviewThemes({ feedback }: { feedback: Feedback }) {
  return <ul className="mt-3 space-y-1 text-sm text-zinc-300">
    {feedback.topics.map(topic => <li key={topic.topic}>{topic.topic} · {topic.positive} positive / {topic.negative} negative</li>)}
  </ul>;
}

export function ArenaSnapshotPanel({ snapshot: latest_data, baseline: isDayZero }: { snapshot: ArenaSnapshot; baseline: boolean }) {
  const [activeTab, setActiveTab] = useState<'my_product' | 'competitors' | 'brands' | 'market'>('my_product');
  const reviewChange = latest_data.my_product?.new_reviews_count;

  return (
    <div className="space-y-4">
      {/* NAVIGATION TABS */}
      <div className="flex overflow-x-auto hide-scrollbar gap-2 bg-zinc-900/40 p-2 rounded-2xl border border-zinc-800/50">
        {([
          { id: 'my_product', label: 'My Asset', icon: Package },
          { id: 'competitors', label: 'Rival Products', icon: ShoppingCart },
          { id: 'brands', label: 'Rival Brands', icon: Store },
          { id: 'market', label: 'Market Intel', icon: LineChart }
        ] as const).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 flex items-center justify-center gap-2 px-6 py-3 rounded-full text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap ${
                isActive
                  ? 'bg-zinc-800 text-white shadow-lg border border-zinc-700'
                  : 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/50'
              }`}
            >
              <Icon size={14} className={isActive ? 'text-orange-500' : ''} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* DYNAMIC TAB CONTENT AREA */}
      <div className="space-y-4">

        {/* TAB 1: MY PRODUCT */}
        {activeTab === 'my_product' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                 <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2">Current Price</p>
                 <h3 className="text-3xl font-black italic text-white">{latest_data?.my_product?.current_price || "N/A"}</h3>
                 <p className="text-xs text-zinc-600 mt-2 line-through">{latest_data?.my_product?.original_price}</p>
              </div>
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                 <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2">{latest_data.my_product?.demand ? 'Published demand' : 'Sales Growth Est.'}</p>
                 {latest_data.my_product?.demand ? <PublishedDemand signals={latest_data.my_product.demand} /> :
                   <h3 className="text-xl font-bold text-white mt-2">{latest_data?.my_product?.sales_growth_estimate || "Unavailable"}</h3>}
              </div>
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                 <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2">New Reviews</p>
                 <h3 className="text-3xl font-black italic text-white">{reviewChange == null ? '—' : `${reviewChange > 0 ? '+' : ''}${reviewChange}`}</h3>
                 <p className="text-[10px] font-bold text-zinc-500 mt-2 uppercase">{latest_data?.my_product?.sentiment_ratio}</p>
              </div>
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6 flex flex-col justify-center items-center text-center">
                 {isDayZero ? (
                   <>
                     <AlertCircle size={24} className="text-zinc-600 mb-2" />
                     <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500">Delta Locked</p>
                     <p className="text-[9px] text-zinc-600 mt-1">Awaiting next update</p>
                   </>
                 ) : (
                   <>
                     <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2">Price Drop / Alert</p>
                     <h3 className="text-xl font-bold text-orange-500">{latest_data?.my_product?.discount_rate || "No verified comparison"}</h3>
                   </>
                 )}
              </div>
            </div>

            {/* Recent Reviews Section */}
            <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
              <h4 className="text-sm font-black uppercase tracking-widest text-zinc-400 mb-4 flex items-center gap-2"><MessageSquare size={16}/> Recent Feedback</h4>
              {latest_data?.my_product?.data_status === 'observed' && (
                <p className="text-sm text-zinc-500 mb-3">{latest_data.my_product.review_count_kind === 'ratings' ? 'Total ratings' : 'Total reviews'}: {latest_data.my_product.total_reviews ?? 'Unavailable'} · Sample: {latest_data.my_product.analyzed_reviews_count} · Rating: {latest_data.my_product.average_rating ?? 'Unavailable'}</p>
              )}
              {latest_data.my_product?.feedback && <ReviewThemes feedback={latest_data.my_product.feedback} />}
              <ul className="space-y-3">
                {latest_data?.my_product?.recent_10_reviews?.map((review: string, i: number) => (
                  <li key={i} className="text-sm text-zinc-300 bg-zinc-900/50 p-4 rounded-2xl border border-zinc-800/50">&ldquo;{review}&rdquo;</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* TAB 2: COMPETITOR PRODUCTS */}
        {activeTab === 'competitors' && (
          <div className="grid grid-cols-1 gap-4">
            {latest_data?.competitor_products?.map((comp, i) => (
               <div key={i} className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6 hover:border-orange-500/30 transition-colors">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-4 pb-4 border-b border-zinc-800/50">
                    <div>
                      <span className="text-[9px] font-black text-zinc-500 uppercase tracking-widest mb-1 block">Rival Asset {i + 1}</span>
                      <h3 className="text-lg font-bold text-white leading-tight">{comp.name}</h3>
                      <PublishedDemand signals={comp.demand} />
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-2xl font-black italic text-white">{comp.current_price ?? 'Unavailable'}</p>
                      {comp.data_status === 'stale' && <p className="text-xs text-amber-400">Previous observation{comp.observed_at ? ` · ${new Date(comp.observed_at).toLocaleDateString()}` : ''}</p>}
                      {comp.delta?.price && <p className="text-xs text-zinc-400">Change: {comp.delta.price.change > 0 ? '+' : ''}{comp.delta.price.change} {comp.currency}</p>}
                      <p className="text-[10px] font-bold text-orange-500 uppercase tracking-widest mt-1">{comp.price_vs_category_avg}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2 flex items-center gap-1"><Award size={12}/> Badges & Campaigns</p>
                      <div className="flex flex-wrap gap-2">
                        {!!comp.badges_and_campaigns?.length ? comp.badges_and_campaigns.map((badge: string, idx: number) => (
                          <span key={idx} className="px-2 py-1 bg-zinc-800 rounded-md text-[10px] font-bold text-zinc-300">{badge}</span>
                        )) : <span className="text-xs text-zinc-600">{comp.demand ? 'No published campaign' : 'No campaign data in this scan'}</span>}
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2">{comp.feedback ? 'Review themes' : 'Sentiment Shift'}</p>
                      {comp.feedback ? <ReviewThemes feedback={comp.feedback} /> : <p className="text-sm text-zinc-300">{comp.sentiment_shift}</p>}
                      <p className="text-xs text-zinc-500 mt-1">Rating: {comp.average_rating ?? 'Unavailable'}</p>
                    </div>
                  </div>
               </div>
            ))}
          </div>
        )}

        {/* TAB 3: COMPETITOR BRANDS */}
        {activeTab === 'brands' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {latest_data?.competitor_brands?.map((brand, i) => (
              <div key={i} className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-xl font-black italic text-white flex items-center gap-2"><Store size={18} className="text-orange-500"/> {brand.name}</h3>
                  <span className="px-3 py-1 bg-zinc-800 rounded-full text-[10px] font-black uppercase text-zinc-300">Rating: {brand.store_rating}</span>
                </div>

                <div className="space-y-4">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-1 flex items-center gap-1"><Users size={12}/> Traffic / Followers</p>
                    <p className="text-sm font-bold text-white">{brand.estimated_traffic_or_followers}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-1 flex items-center gap-1"><Tag size={12}/> Active Campaigns</p>
                    <ul className="list-disc list-inside text-xs text-zinc-400">
                      {brand.general_campaigns?.map((camp: string, idx: number) => <li key={idx}>{camp}</li>)}
                    </ul>
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-1">New Product Variations</p>
                    <ul className="list-disc list-inside text-xs text-zinc-400">
                      {brand.new_product_variations?.map((varItem: string, idx: number) => <li key={idx}>{varItem}</li>)}
                    </ul>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* TAB 4: MARKET INTELLIGENCE */}
        {activeTab === 'market' && (
          <div className="space-y-4">
            {latest_data.category_feedback && <section className="rounded-3xl border border-zinc-800 p-6">
              <h3 className="font-semibold text-white">Category review themes</h3>
              <ReviewThemes feedback={latest_data.category_feedback} />
            </section>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2 flex items-center gap-1"><TrendingUp size={14}/> Market Momentum</p>
                <p className="text-sm text-zinc-300 leading-relaxed">{latest_data?.market_intelligence?.market_momentum}</p>
              </div>
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2 flex items-center gap-1"><Search size={14}/> Top Searched Keywords</p>
                <div className="flex flex-wrap gap-2">
                  {latest_data?.market_intelligence?.top_3_keywords?.map((kw: string, idx: number) => (
                    <span key={idx} className="px-3 py-1.5 bg-zinc-800 border border-zinc-700 rounded-lg text-xs font-bold text-white">{kw}</span>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
               <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-4">Top Customer Complaints & Insights</p>
                <ul className="space-y-3">
                  {latest_data?.market_intelligence?.top_5_complaints_and_insights?.map((insight: string, idx: number) => (
                    <li key={idx} className="text-sm text-zinc-300 flex items-start gap-2">
                      <span className="text-orange-500 mt-1">•</span> {insight}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-3xl p-6">
                <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-4">Market Leaders</p>
                <div className="space-y-3">
                  {latest_data?.market_intelligence?.top_3_market_leaders?.map((leader: string, idx: number) => (
                    <div key={idx} className="flex items-center gap-3 bg-zinc-900/50 p-3 rounded-xl border border-zinc-800/50">
                      <div className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center text-xs font-black text-orange-500 border border-zinc-700">#{idx + 1}</div>
                      <span className="text-sm font-bold text-white">{leader}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

      </div>

      {(latest_data.sources?.length > 0 || latest_data.warnings?.length > 0) && (
        <details className="rounded-xl border border-zinc-800 p-4 text-sm text-zinc-300">
          <summary className="cursor-pointer font-semibold text-white">Arena sources and coverage</summary>
          {latest_data.channelEvidence && <ul className="mt-3 space-y-2">
            {latest_data.channelEvidence.sources.filter(source => source.fields?.length).map(source => {
              const options = channelOptions(latest_data.channelEvidence!.selection.market);
              const label = [...options.online,...options.offline].find(option => option.id === source.channel)?.label;
              return <li key={source.channel}>{label ?? source.channel}<SourceFieldCoverage fields={source.fields} /></li>;
            })}
          </ul>}
          <ul className="mt-3 space-y-2">
            {latest_data.sources?.map((source, index) => {
              const href = publicUrl(source.url);
              return href && <li key={index}><a href={href} target="_blank" rel="noreferrer" className="break-all text-orange-300 underline">{source.title || href}</a></li>;
            })}
            {latest_data.warnings?.map((warning, index) => <li key={'warning-' + index}>{warning}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
