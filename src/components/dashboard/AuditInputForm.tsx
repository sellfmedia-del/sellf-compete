'use client';
import { useState, useRef, useEffect } from 'react';
import { FileUp, ArrowLeft, Zap, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { AUDIT_MARKETS, auditChannels, auditTargetError, findAuditMarket, type AuditChannel, type AuditFormData, type AuditTargetKind } from '@/src/lib/audit-markets';
import { CHANNEL_MARKETS, channelOptions, defaultChannelSelection, hasOfflineChannel, readChannelSelection, savedChannelLocations, type ChannelSelection } from '@/src/lib/channel-selection';
import type { Brand } from '@/src/lib/brand-workspace';
import { canVerifyCompetition, profitScenario, QUICK_AUDIT_FOCUSES, readProfitInput, readQuickAuditFocus, type ProfitInput, type QuickAuditFocus } from '@/src/lib/quick-audit';
import { AUDIT_OBJECTIVES, readAuditObjective, type AuditObjective, type AuditLocale } from '@/src/lib/audit-objectives';
import { publicUrl } from '@/src/lib/input-validation';
import ChannelSelectionFields from './ChannelSelectionFields';
import AuditProductPicker, { type AuditProductOption } from './AuditProductPicker';
import AuditProfitFields from './AuditProfitFields';

interface Props {
  type: AuditTargetKind;
  primaryMarket?: string;
  brand?: Brand;
  demo?: boolean;
  locale?: AuditLocale;
  onBack: () => void;
  onStart: (formData: AuditFormData) => void;
  isLoading: boolean;
}

const selectClass = 'mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white focus:border-orange-500 focus:outline-none disabled:opacity-50';

export default function AuditInputForm({ type, primaryMarket, brand, demo, locale = 'en', onBack, onStart, isLoading }: Props) {
  const [url, setUrl] = useState('');
  const defaultMarket = findAuditMarket(primaryMarket);
  const [marketCode, setMarketCode] = useState(defaultMarket?.code ?? '');
  const [platform, setPlatform] = useState<AuditChannel | ''>(() => defaultMarket ? auditChannels(defaultMarket)[0].id : '');
  const [targetError, setTargetError] = useState('');
  const [objective, setObjective] = useState<AuditObjective | ''>('');
  const [priorities, setPriorities] = useState<Record<string,string>>({});
  const [savedChannels, setSavedChannels] = useState<ChannelSelection | null>(null);
  const [drafts,setDrafts] = useState<Record<string,ChannelSelection>>({});
  const [focus,setFocus] = useState<QuickAuditFocus>('competition');
  const [picked,setPicked] = useState<AuditProductOption | null>(null);
  const [profits,setProfits] = useState<Record<string,ProfitInput>>({});
  const profit = profits[marketCode] ?? {productCost:null,channels:{}};
  const defaultSelection = defaultChannelSelection(brand?.details,marketCode);
  const selection = drafts[marketCode] ?? (savedChannels?.market === marketCode ? savedChannels : defaultSelection);
  const market = findAuditMarket(marketCode);
  const channels = market ? auditChannels(market) : [];
  const scoped = CHANNEL_MARKETS.some(option => option.code === marketCode);
  const offlineOnly = selection.channels.length > 0 && selection.channels.every(id => hasOfflineChannel([id]));
  const marketplaceNeeded = scoped && focus === 'competition' && selection.channels.length > 0 && !canVerifyCompetition(selection);
  const brandId = brand?.id;
  const local = channelOptions(marketCode);
  const options = [...local.online,...local.offline];
  const priority = priorities[marketCode];
  const priorityChannel = selection.channels.includes(priority) ? priority : undefined;
  const tr = locale === 'tr';
  const target = type === 'saved' ? picked?.url ?? '' : url.trim();

  useEffect(() => {
    if (!brandId || demo) return;
    const controller = new AbortController();
    const query = new URLSearchParams({brandId,useCase:'audit',productKey:''});
    void fetch(`/api/channel-preferences?${query}`,{signal:controller.signal,cache:'no-store'}).then(async response => {
      if (response.ok && !controller.signal.aborted) {
        const result = await response.json();
        if (!controller.signal.aborted) setSavedChannels(readChannelSelection(result.selection));
      }
    }).catch(() => { /* Brand defaults are available when preferences cannot load. */ });
    return () => controller.abort();
  }, [brandId,demo]);

  function changeMarket(code: string) {
    const selected = findAuditMarket(code);
    setMarketCode(code);
    setPlatform(selected ? auditChannels(selected)[0].id : '');
    setTargetError('');
  }

  function changeTarget(value: string) {
    setUrl(value);
    setTargetError('');
  }

  function submitAudit() {
    if (!market || (type === 'saved' ? !picked : !target)) return;
    if (scoped) {
      const selected = readChannelSelection(selection,brand?.details);
      if (!selected) { setTargetError('Choose at least one channel and a location for any offline channel.'); return; }
      if (!objective) { setTargetError(tr ? 'Bir analiz amacı seçin.' : 'Choose an audit objective.'); return; }
      if (marketplaceNeeded) { setTargetError('Select a marketplace to verify published sales or best-seller ranks.'); return; }
      if (type === 'product' && !offlineOnly && !publicUrl(target)) { setTargetError('Enter a valid public product link.'); return; }
      const profitInput = focus === 'profitability' ? readProfitInput({...profit,channels:Object.fromEntries(
        selected.channels.map(channel => [channel,profit.channels[channel] ?? {}]))},selected) : null;
      if (focus === 'profitability' && (!profitInput || !selected.channels.some(channel => !profitScenario(profitInput,channel).missing.length))) {
        setTargetError('Enter valid figures for at least one channel. Enter 0 for costs that do not apply.');
        return;
      }
      setTargetError('');
      onStart({url:type === 'saved' ? '' : target, market:market.code, documentContent:profitInput ? '' : documentContent,
        brandId, selection:selected,focus, objectiveSelection:{objective,priorityChannel},productRef:picked?.ref,...(profitInput ? {profit:profitInput} : {})});
      return;
    }
    if (!platform || !target) {setTargetError('Choose a channel and provide a product link or a description.'); return;}
    const error = auditTargetError(type === 'idea' ? 'idea' : 'product', platform, target, market);
    if (error) {
      setTargetError(error);
      return;
    }
    setTargetError('');
    onStart({ url: target, platform, market: market.code, documentContent, brandId });
  }
  
  // YENİ STATES: Dosya yönetimi ve metin çıkarma durumları
  const [documentContent, setDocumentContent] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [fileError, setFileError] = useState('');
  const [fileNotice, setFileNotice] = useState('');
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // YENİ FONKSİYON: PDF ve Word dosyalarından metin okuma motoru
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    e.target.value = '';
    setFileName('');
    setDocumentContent('');
    setFileError('');
    setFileNotice('');
    if (file.size > 10 * 1024 * 1024) { setFileError('Choose a file under 10 MB.'); return; }
    setIsExtracting(true);

    try {
      let extractedText = '';
      const name = file.name.toLowerCase();
      if (name.endsWith('.pdf')) {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
        try {
          const pdf = await task.promise;
          for (let number = 1; number <= pdf.numPages; number++) {
            const page = await pdf.getPage(number);
            const text = await page.getTextContent();
            extractedText += text.items.map(item => 'str' in item ? item.str : '').join(' ') + ' ';
            page.cleanup();
          }
        } finally {
          await task.destroy();
        }
      } else if (name.endsWith('.docx')) {
        const { extractRawText } = await import('mammoth');
        extractedText = (await extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
      } else {
        setFileError('Choose a PDF or Word (.docx) document.');
        return;
      }
      if (!extractedText.trim()) {
        setFileError('This document contains no readable text. Try a text-based PDF or a .docx file.');
        return;
      }
      setDocumentContent(extractedText.slice(0, 100000));
      setFileName(file.name);
      if (extractedText.length > 100000) {
        setFileNotice('Only the first 100,000 characters will be analyzed. Upload a shorter file to include a different section.');
      }
    } catch {
      setFileError('This document could not be read. Try another PDF or .docx file.');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleUploadClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  return (
    <div className="bg-zinc-900/40 backdrop-blur-xl border border-zinc-800 rounded-[3rem] p-5 sm:p-10 relative overflow-hidden">
      <button onClick={onBack} disabled={isLoading} className="absolute left-5 top-6 sm:left-10 sm:top-10 text-zinc-400 hover:text-white transition-colors flex items-center gap-2 text-[10px] font-black uppercase tracking-widest disabled:opacity-20">
        <ArrowLeft size={14} /> Back
      </button>

      <div className="pt-12 space-y-10">
        {type === 'saved' && <AuditProductPicker brand={brand} demo={demo} disabled={isLoading} selected={picked}
          onPick={item => {setPicked(item);setTargetError('');}} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-zinc-200">Target market
            <select className={selectClass} value={marketCode} onChange={e => changeMarket(e.target.value)} disabled={isLoading} required>
              <option value="">Choose a country</option>
              {AUDIT_MARKETS.map(option => <option key={option.code} value={option.code}>{option.label}</option>)}
            </select>
          </label>
          {!scoped && market && <label className="text-sm font-medium text-zinc-200">Audit channel
            <select className={selectClass} value={platform} onChange={e => {
              setPlatform(channels.find(channel => channel.id === e.target.value)?.id ?? '');
              setTargetError('');
            }} disabled={isLoading || !market} required>
              <option value="">Choose a channel</option>
              {channels.map(channel => <option key={channel.id} value={channel.id}>{channel.label}</option>)}
            </select>
          </label>}
        </div>
        {scoped && <ChannelSelectionFields key={marketCode} value={selection} fixedMarket disabled={isLoading}
          savedLocations={savedChannelLocations(marketCode,brand?.details)} update={value => {
            setDrafts({...drafts,[marketCode]:value});setTargetError('');
          }} />}
        {type !== 'saved' && <div className="space-y-4">
          <h3 className="text-3xl font-black tracking-tighter uppercase italic">
            {type === 'product' ? ((scoped ? offlineOnly : platform === 'Physical Store') ? 'Describe the store or product' : 'Product link') : 'Product idea'}
          </h3>
          <div className="relative group">
            {type === 'product' ? (
              <input 
                type="text" 
                value={url}
                onChange={(e) => changeTarget(e.target.value)}
                disabled={isLoading}
                aria-label={(scoped ? offlineOnly : platform === 'Physical Store') ? 'Store or product' : 'Product URL'}
                placeholder={(scoped ? offlineOnly : platform === 'Physical Store') ? 'Store, city or product sold in-store' : 'https://…'}
                className="w-full bg-black/50 border border-zinc-800 rounded-[2rem] py-6 px-8 text-lg focus:outline-none focus:border-orange-500/50 transition-all placeholder:text-zinc-700 disabled:opacity-50"
              />
            ) : (
              <textarea 
                value={url}
                onChange={(e) => changeTarget(e.target.value)}
                disabled={isLoading}
                aria-label="Product idea"
                placeholder="Tell Gem about the product you want to create..." 
                className="w-full bg-black/50 border border-zinc-800 rounded-[2rem] p-8 text-lg focus:outline-none focus:border-orange-500/50 transition-all placeholder:text-zinc-700 min-h-[160px] resize-none disabled:opacity-50"
              />
            )}
          </div>
        </div>}
        {scoped && <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-zinc-200">{tr ? 'Analiz amacı' : 'Audit objective'}
            <select className={selectClass} value={objective} required disabled={isLoading} onChange={event => {
              const next = readAuditObjective(event.target.value);
              setObjective(next ?? '');setTargetError('');
            }}>
              <option value="">{tr ? 'Bir amaç seçin' : 'Choose an objective'}</option>
              {Object.entries(AUDIT_OBJECTIVES).map(([id,item]) => <option key={id} value={id}>{item[locale]}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-zinc-200">{tr ? 'Öncelikli kanal (isteğe bağlı)' : 'Priority channel (optional)'}
            <select className={selectClass} value={priorityChannel ?? ''} disabled={isLoading || selection.channels.length < 2}
              onChange={event => setPriorities({...priorities,[marketCode]:event.target.value})}>
              <option value="">{tr ? 'Tüm seçili kanallar' : 'All selected channels'}</option>
              {selection.channels.map(id => <option key={id} value={id}>{options.find(option => option.id === id)?.label ?? id}</option>)}
            </select>
          </label>
        </div>}
        {scoped && <label className="block text-sm font-medium text-zinc-200">Audit focus
          <select className={selectClass} value={focus} onChange={event => {
            setFocus(readQuickAuditFocus(event.target.value) ?? 'competition');setTargetError('');
          }} disabled={isLoading}>{Object.entries(QUICK_AUDIT_FOCUSES).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select>
        </label>}
        {marketplaceNeeded && <p role="status" className="text-sm text-amber-200">Select a marketplace to verify sales or best-seller ranks for this focus.</p>}
        {scoped && focus === 'profitability' && <AuditProfitFields value={profit} selection={selection} disabled={isLoading}
          onChange={value => {setProfits({...profits,[marketCode]:value});setTargetError('');}} />}
        {targetError && <p role="alert" className="text-sm text-red-400">{targetError}</p>}

        <div className="flex flex-col md:flex-row gap-4 items-center">
          {/* YENİ GİZLİ INPUT: Sadece PDF ve Word */}
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleFileUpload} 
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="hidden" 
          />
          
          {(!scoped || focus !== 'profitability') && <button
            onClick={handleUploadClick}
            disabled={isLoading || isExtracting} 
            className={`flex-1 w-full border py-5 rounded-[2rem] flex items-center justify-center gap-3 transition-all disabled:opacity-20 ${fileName && !isExtracting ? 'bg-orange-500/10 border-orange-500/30 text-orange-500 hover:bg-orange-500/20' : 'bg-zinc-800/50 border-zinc-700/50 text-zinc-400 hover:bg-zinc-800 hover:text-white'}`}
          >
            {isExtracting ? (
              <Loader2 className="animate-spin" size={20} />
            ) : fileName ? (
              <CheckCircle2 size={20} />
            ) : (
              <FileUp size={20} />
            )}
            <span className="text-[10px] font-black uppercase tracking-widest truncate max-w-[200px]">
              {isExtracting ? 'Extracting Text...' : fileName ? fileName : 'Upload Reference (PDF/Word)'}
            </span>
          </button>}
          
          <button 
            onClick={submitAudit}
            disabled={isLoading || isExtracting || marketplaceNeeded || !market || (type === 'saved' ? !picked : !target)}
            className="flex-[0.5] w-full bg-white text-black py-5 rounded-full font-black uppercase italic tracking-tight hover:bg-orange-500 transition-all flex items-center justify-center gap-3 shadow-xl shadow-white/5 disabled:bg-zinc-800 disabled:text-zinc-500 disabled:opacity-50"
          >
            {isLoading ? <Loader2 className="animate-spin" size={20} /> : <>Run Quick Audit <Zap size={18} fill="currentColor" /></>}
          </button>
        </div>

        {fileError && <p role="alert" className="flex items-center gap-2 text-sm text-red-400"><AlertCircle size={16} />{fileError}</p>}
        {fileNotice && <p role="status" className="text-sm text-amber-300">{fileNotice}</p>}

      </div>
    </div>
  );
}
