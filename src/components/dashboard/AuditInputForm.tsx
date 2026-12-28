'use client';
import { useState, useRef, useCallback } from 'react';
import { FileUp, ArrowLeft, Zap, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { AUDIT_MARKETS, auditChannels, auditTargetError, findAuditMarket, type AuditChannel, type AuditFormData, type AuditType } from '@/src/lib/audit-markets';
import { CHANNEL_MARKETS, type ChannelSelection } from '@/src/lib/channel-selection';
import type { Brand } from '@/src/lib/brand-workspace';
import ChannelPreferences from './ChannelPreferences';

interface Props {
  type: AuditType;
  primaryMarket?: string;
  brand?: Brand;
  demo?: boolean;
  onBack: () => void;
  onStart: (formData: AuditFormData) => void;
  isLoading: boolean;
}

const selectClass = 'mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white focus:border-orange-500 focus:outline-none disabled:opacity-50';

export default function AuditInputForm({ type, primaryMarket, brand, demo, onBack, onStart, isLoading }: Props) {
  const [url, setUrl] = useState('');
  const defaultMarket = findAuditMarket(primaryMarket);
  const [marketCode, setMarketCode] = useState(defaultMarket?.code ?? '');
  const [platform, setPlatform] = useState<AuditChannel | ''>(() => defaultMarket ? auditChannels(defaultMarket)[0].id : '');
  const [targetError, setTargetError] = useState('');
  const [savedChannels, setSavedChannels] = useState<ChannelSelection>();
  const selection = savedChannels?.market === marketCode ? savedChannels : undefined;
  const market = findAuditMarket(marketCode);
  const channels = market ? auditChannels(market) : [];

  const applySavedSource = useCallback((selection: ChannelSelection) => {
    setSavedChannels(selection);
  }, []);

  function changeMarket(code: string) {
    const selected = findAuditMarket(code);
    setMarketCode(code);
    if (!selected || !auditChannels(selected).some(channel => channel.id === platform)) setPlatform('');
    setTargetError('');
  }

  function changeTarget(value: string) {
    setUrl(value);
    setTargetError('');
  }

  function submitAudit() {
    const target = url.trim();
    if (!market || !platform || !target) return;
    const error = auditTargetError(type, selection && platform !== 'Physical Store' ? 'My Website' : platform, target, market);
    if (error) {
      setTargetError(error);
      return;
    }
    setTargetError('');
    onStart({ url: target, platform, market: market.code, documentContent, brandId: brand?.id, selection });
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
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-zinc-200">Target market
            <select className={selectClass} value={marketCode} onChange={e => changeMarket(e.target.value)} disabled={isLoading} required>
              <option value="">Choose a country</option>
              {AUDIT_MARKETS.map(option => <option key={option.code} value={option.code}>{option.label}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-zinc-200">Current audit source
            <select className={selectClass} value={platform} onChange={e => {
              setPlatform(channels.find(channel => channel.id === e.target.value)?.id ?? '');
              setTargetError('');
            }} disabled={isLoading || !market} required>
              <option value="">Choose a channel</option>
              {channels.map(channel => <option key={channel.id} value={channel.id}>{channel.label}</option>)}
            </select>
          </label>
        </div>
        {CHANNEL_MARKETS.some(option => option.code === marketCode) && <ChannelPreferences key={marketCode}
          brand={brand} useCase="audit" title="Quick Audit channels" market={marketCode} demo={demo} onSavedSelection={applySavedSource} />}
        <div className="space-y-4">
          <h3 className="text-3xl font-black tracking-tighter uppercase italic">
            {type === 'product' ? (platform === 'Physical Store' ? 'Describe the Store or Product' : 'Paste Product URL') : 'Describe Your Vision'}
          </h3>
          <div className="relative group">
            {type === 'product' ? (
              <input 
                type="text" 
                value={url}
                onChange={(e) => changeTarget(e.target.value)}
                disabled={isLoading}
                aria-label={platform === 'Physical Store' ? 'Store or product' : 'Product URL'}
                placeholder={platform === 'Physical Store' ? 'Store, city or product sold in-store' : 'https://…'}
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
        </div>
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
          
          <button 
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
          </button>
          
          <button 
            onClick={submitAudit}
            disabled={isLoading || isExtracting || !market || !platform || !url.trim()}
            className="flex-[0.5] w-full bg-white text-black py-5 rounded-full font-black uppercase italic tracking-tight hover:bg-orange-500 transition-all flex items-center justify-center gap-3 shadow-xl shadow-white/5 disabled:bg-zinc-800 disabled:text-zinc-500 disabled:opacity-50"
          >
            {isLoading ? <Loader2 className="animate-spin" size={20} /> : <>Start Deep Audit <Zap size={18} fill="currentColor" /></>}
          </button>
        </div>

        {fileError && <p role="alert" className="flex items-center gap-2 text-sm text-red-400"><AlertCircle size={16} />{fileError}</p>}
        {fileNotice && <p role="status" className="text-sm text-amber-300">{fileNotice}</p>}

      </div>
    </div>
  );
}
