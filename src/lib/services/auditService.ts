// Dosya Yolu: src/lib/services/auditService.ts (Projene göre yolu teyit et)
import { GoogleGenerativeAI } from "@google/generative-ai";
import { amazonMarketplace, publicUrl } from '../input-validation';
import { normalizeMarketplaceDataset, normalizeMarketplaceItem } from '../arena-data';
import type { AuditChannel, AuditMarket, AuditType } from '../audit-markets';

const genAI = new GoogleGenerativeAI(process.env.GOOGLE_GENERATIVE_AI_API_KEY!);

export class AuditSourceError extends Error {}

// YENİ ÖZELLİK: documentContent ve language (TR/EN) parametreleri eklendi
export async function runAuditEngine(url: string, type: AuditType, platform: AuditChannel, market: AuditMarket, documentContent: string = "", language: string = "English") {
  let scrapedData = "";
  let searchResearch = "";
  
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentDate = now.toDateString();

  const model = genAI.getGenerativeModel({ model: "gemini-2.5-pro" });

  // 0. ADIM: KATEGORİ VE ARAMA KELİMESİ KEŞFİ (The Brain Step)
  // Gemini'ye linki veya fikri verip, pazardaki "anahtar kelimesini" bulduruyoruz.
  const targetInput = url || type || ""; // HATA ÇÖZÜMÜ: Sadece url değil, type (prompt) da gelebilir
  let searchQuery = "bestseller"; // Fallback kelime
  const isUrl = type === 'product' && platform !== 'Physical Store' && publicUrl(targetInput) !== null;
  const safePlatform = platform.toLowerCase();
  const amazonHost = platform === 'Amazon' ? market.amazonHost : undefined;
  if (platform === 'Amazon' && !amazonHost) throw new AuditSourceError('Amazon audits are unavailable in this market.');
  const targetMarket = market.code === 'TR' ? 'Türkiye (Turkey)' : market.label;
  
  try {
    const prePrompt = `
      Analyze this user input: "${targetInput}". It is either a specific product URL or a product idea/prompt.
      Determine the best search keyword used by local shoppers to find this product and its main competitors on ${amazonHost ?? platform} in ${targetMarket}.
      Return ONLY a raw JSON object with no markdown.
      Structure: {"searchQuery": "string"}
    `;
    const preResult = await model.generateContent(prePrompt);
    const preText = preResult.response.text().replace(/```json|```/g, "").trim();
    const keyword = JSON.parse(preText).searchQuery;
    if (typeof keyword === 'string' && keyword.trim()) searchQuery = keyword.trim();
  } catch (e) {
    console.error("Category Discovery Error:", e);
  }

  // 1. ADIM: SCRAPER ROUTER & APIFY (Hibrit Çalışma)
  let actorId = "";
  let inputPayload = {};

  switch (safePlatform) { // safePlatform kullanıyoruz
    case 'trendyol':
      actorId = "fatihtahta~trendyol-scraper";
      // Dinamik Kategori URL'si oluşturma
      const trendyolSearchUrl = `https://www.trendyol.com/sr?q=${encodeURIComponent(searchQuery)}`;
      
      // LİNK VARSA: Hem ürünü hem kategoriyi çek. LİNK YOKSA (FİKİR): Sadece kategoriyi çek.
      // HATA ÇÖZÜMÜ: Trendyol JSON yapısı object değil, direkt string dizisi (array of strings) ister.
      const trendyolUrls = isUrl 
        ? [targetInput, trendyolSearchUrl] 
        : [trendyolSearchUrl];

      inputPayload = {
        "startUrls": trendyolUrls,
        "limit": 20, // HATA ÇÖZÜMÜ: 10 kaliteli rakip bulabilmek için havuzu 30'a çıkardık
        "getReviews": true, // Sentiment analizi için açtık
        "getQna": false,
        "couponsOnly": false
      };
      break;
    
    case 'amazon':
      actorId = "junglee~free-amazon-product-scraper"; 
      const amazonSearchUrl = `https://www.${amazonHost}/s?k=${encodeURIComponent(searchQuery)}`;
      
      // Amazon scraper nesne dizisi (array of objects) ister.
      const amazonUrls = isUrl 
        ? [{ "url": targetInput }, { "url": amazonSearchUrl }] 
        : [{ "url": amazonSearchUrl }];
      
      inputPayload = { 
        "categoryUrls": amazonUrls,
        "ensureLoadedProductDescriptionFields": false,
        "maxItemsPerStartUrl": 30, // HATA ÇÖZÜMÜ: Havuzu 30'a çıkardık
        "maxProductVariantsAsSeparateResults": 0,
        "maxSearchPagesPerStartUrl": 1, // Restricted to first page only
        "scrapeProductDetails": true,
        "scrapeProductVariantPrices": false,
        "useCaptchaSolver": false
      };
      break;

    default:
      console.log(`${platform} için özel scraper tanımlı değil.`);
      break;
  }

  if (actorId) {
    try {
      const apifyResponse = await fetch(`https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.APIFY_API_TOKEN}` },
        signal: AbortSignal.timeout(100000),
        body: JSON.stringify(inputPayload)
      });

      // HATA ÇÖZÜMÜ: Sessiz hata (Silent Failure) yakalayıcı eklendi
      if (!apifyResponse.ok) {
        console.error('Audit source returned an error', { status: apifyResponse.status });
      } else {
        const apifyData = await apifyResponse.json();
        // HATA ÇÖZÜMÜ: Apify binlerce veri getirse bile, Vercel çökmesin diye sadece ilk 20'sini alıyoruz
        const rows: unknown[] = Array.isArray(apifyData) ? apifyData : [];
        const observedAt = now.toISOString();
        const marketRows = amazonHost ? rows.filter(row => {
          const product = normalizeMarketplaceItem(row, observedAt);
          return product && amazonMarketplace(product.source_url) === amazonHost;
        }) : rows;
        const products = normalizeMarketplaceDataset(marketRows, observedAt);
        if (products.some(product => product.name !== product.source_url || product.price_amount !== null || product.total_reviews !== null || product.analyzed_reviews_count > 0)) {
          scrapedData = JSON.stringify(marketRows.slice(0, 20));
        }
      }
    } catch (error) {
      console.error("Apify Fetch Error:", error);
    }
  }

  // 2. ADIM: TAVILY - Pazar araştırması (Akıllı Yönlendirme)
  try {
    let tavilyQuery = "";
    let includeAnswer = false;

    if (platform === 'Trendyol' || platform === 'Amazon' || platform === 'N11') {
      // Pazar yerleri için makro ekonomi ve kullanıcı talepleri (feature requests) eklendi
      const searchContext = isUrl ? `${searchQuery} category market analysis` : `${searchQuery} product market trends`;
      const marketplace = platform === 'N11' ? 'n11.com' : amazonHost ?? platform;
      tavilyQuery = `${marketplace} ${targetMarket} ${searchContext} top selling specific competitor products, annual sales volume, category growth, customer feature requests and complaints ${currentYear}`;
    } else if (platform === 'Physical Store') {
      // Fiziksel Mağaza İçin: Kapsamlı yerel perakende analizi, maliyetler, karlı lokasyonlar ve rakiplerin mağaza sayısı
      tavilyQuery = `"${searchQuery}" physical retail competitors and specific competing products in ${targetMarket}, local retail market size, customer requests, shop locations, retail feasibility, rent and operating costs ${currentYear}`;
      includeAnswer = true;
    } else {
      // My Website / Diğer İçin: Markayı/Ürünü anlama, genel internet karşılaştırması ve en çok trafik alan rakipler
      tavilyQuery = `"${searchQuery}" online retail in ${targetMarket}, competing websites and specific products, market size, category growth, customer feature requests and digital market share ${currentYear}. Target for context: "${targetInput}".`;
      includeAnswer = true;
    }

    const tavilyResponse = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: process.env.TAVILY_API_KEY,
        query: tavilyQuery,
        country: market.code === 'TR' ? 'turkey' : market.label.toLowerCase(),
        search_depth: "advanced",
        include_answer: includeAnswer // Gemini'ye yardımcı olmak için Tavily'den bir AI özeti istiyoruz
      })
    });
    if (!tavilyResponse.ok) throw new Error('Web research is unavailable.');
    const tavilyData = await tavilyResponse.json();
    const results = (Array.isArray(tavilyData.results) ? tavilyData.results as Record<string, unknown>[] : [])
      .filter(result => {
        if (!result || typeof result.url !== 'string' || !publicUrl(result.url) || typeof result.content !== 'string' || !result.content.trim()) return false;
        const host = amazonMarketplace(result.url);
        return !host || host === market.amazonHost;
      });
    if (results.length) searchResearch = JSON.stringify(results);

    // Eğer Tavily bir özet (answer) ürettiyse onu da araştırmanın sonuna ekliyoruz
    if (searchResearch && includeAnswer && typeof tavilyData.answer === 'string') {
      searchResearch += `\n\nAI Web Summary: ${tavilyData.answer}`;
    }
  } catch (error) {
    console.error("Tavily Error:", error);
  }

  if (!scrapedData && !searchResearch) {
    throw new AuditSourceError('No market data was available for this audit. Please try again later.');
  }

  // 3. ADIM: GEMINI - Verileri Rapor Formatına Dönüştürme (ENTERPRISE ŞEMASI)
  const prompt = `
    Current System Date: ${currentDate}
    You are the Master Intelligence Engine for SellfCompete.
    
    RAW DATA SOURCES:
    - Marketplace Scrape (${platform}): ${scrapedData || "No direct link provided"}
    - Web Research: ${searchResearch}
    - Target: ${amazonHost ?? platform} (${targetInput}), ${targetMarket} (${market.code})
    - User Uploaded Internal Documents: ${documentContent || "None provided by user"}

    CRITICAL RULES:
    1. EXCLUDE TARGET: Under no circumstances should the target brand/URL ("${targetInput}") appear in the 'topSellers' list.
    2. List up to 10 distinct competing products supported by the supplied data in the "${searchQuery}" category and the specified market. Format each as "Brand Name - Exact Product Name". Do not invent entries to fill the list.
    3. DEEP SENTIMENT: Extract "feature_requests" (e.g., "Keşke pompalı şişede olsa", "Seyahat boyu lazım"). This is highly valuable data.
    4. STRATEGIC GAPS & INTERNAL DATA: If "User Uploaded Internal Documents" are provided, you MUST cross-reference them with the web research to find strategic gaps. Provide actionable business advice on pricing, product features, and marketing.
    5. SPECIFICS: If Web, focus on traffic leaders. If Physical, focus on store costs, feasibility, and locations.
    6. LANGUAGE (CRITICAL): The JSON structure and keys MUST remain in English to prevent frontend crashes. However, all string VALUES (analysis, product names, strategic advice, feature requests, sentiment) MUST be generated entirely in ${language}.
    7. MARKET: Use only offers, prices, competitors and market figures supported for ${targetMarket}. A listing in another country is not evidence for the selected market. Treat unsupported market claims as unavailable.

    TASK:
    Analyze the raw data above. Cross-reference marketplace facts, web research, and user documents.
    Return a CLEAN JSON. No markdown.
    
    Structure:
    {
      "topSellers": [ 
        // Array of up to 10 objects:
        { "rank": 1, "brand_product": "string", "est_market_share": "string", "price": "string", "key_advantage": "string" }
      ],
      "deepSentiment": { 
        "overall_score": "string", 
        "top_praises": ["string", "string", "string"], 
        "critical_pain_points": ["string", "string", "string"], 
        "feature_requests": ["string", "string", "string"] 
      },
      "marketEconomics": { 
        "category_trend": "string", 
        "est_annual_volume": "string", 
        "barrier_to_entry": "string", 
        "average_commission": "string" 
      },
      "strategicGaps": { 
        "pricing_opportunity": "string", 
        "product_improvement": "string", 
        "marketing_angle": "string" 
      }
    }
  `;

  // YENİ: Katı Fallback Mekanizması
  let text = "";
  const maxRetries = 3;
  let currentModelName = "gemini-2.5-pro"; // Ana model

  for (let i = 0; i < maxRetries; i++) {
    try {
      // Sadece 3. ve son denemede Flash'a geç
      if (i === maxRetries - 1) {
        currentModelName = "gemini-3-flash-preview";
        console.warn(`[System Alert] Primary model unavailable. Engaging fallback: ${currentModelName}`);
      }

      const finalModel = genAI.getGenerativeModel({ model: currentModelName });
      const result = await finalModel.generateContent(prompt);
      const response = await result.response;
      text = response.text();
      break; 
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 503 && i < maxRetries - 1) {
        const waitTime = (i + 1) * 2000; 
        console.warn(`[API Traffic] 503 High Demand on ${currentModelName}. Retrying in ${waitTime}ms... (Attempt ${i + 1} of ${maxRetries})`);
        await new Promise(res => setTimeout(res, waitTime));
      } else {
        throw error; 
      }
    }
  }
  
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}
