/**
 * LINE AI Bot - 排程更新系統
 * 每 10 分鐘自動更新：新聞、體育、財經、天氣
 * 資料寫入本地 SQLite cache
 */

import cron from 'node-cron';
import { setCache, setCacheMeta, getCacheMeta } from './cache.js';
import { getCacheStatus } from './cache.js';

// 每次更新最多留幾筆
const MAX_ITEMS = 30;

function fetchWithTimeout(url, options = {}, ms = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timeout));
}

async function fetchNews() {
  console.log('[Scheduler] Fetching news...');
  try {
    // 使用 Tavily RSS 替代方案，或者簡單的公開新聞 API
    // 這裡使用公共 RSS → 轉換
    const feeds = [
      { url: 'https://news.unclesam.com.tw/rss/', category: 'tw_news' },
      { url: 'https://feeds.feedburner.com/ettoday/tech', category: 'tech' },
    ];

    for (const feed of feeds) {
      try {
        const res = await fetchWithTimeout(feed.url, {}, 10000);
        const text = await res.text();

        // 簡單解析：抓 <title> 和 <description>（實際可用 xml2js）
        const items = [];
        const itemMatches = text.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi);
        let count = 0;
        for (const match of itemMatches) {
          if (count >= MAX_ITEMS) break;
          const itemXml = match[1];
          const titleMatch = itemXml.match(/<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
          const descMatch = itemXml.match(/<description[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i);
          const linkMatch = itemXml.match(/<link[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i);
          const pubMatch = itemXml.match(/<pubDate[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/pubDate>/i);

          if (titleMatch) {
            items.push({
              category: feed.category,
              title: (titleMatch[1] || '').replace(/<[^>]+>/g, '').trim(),
              content: (descMatch[1] || '').replace(/<[^>]+>/g, '').trim().slice(0, 300),
              source: feed.category,
              url: (linkMatch[1] || '').trim(),
              fetched_at: Date.now(),
              updated_at: Date.now(),
            });
            count++;
          }
        }

        if (items.length > 0) {
          setCache('news_cache', items);
          console.log(`[Scheduler] News(${feed.category}): ${items.length} items`);
        }
      } catch (e) {
        console.warn(`[Scheduler] News feed ${feed.url} failed: ${e.message}`);
      }
    }
  } catch (err) {
    console.error('[Scheduler] fetchNews error: ' + err.message);
  }
}

async function fetchSports() {
  console.log('[Scheduler] Fetching sports...');
  try {
    // 使用公開的 RSS 體育新聞
    const feeds = [
      { url: 'https://feeds.feedburner.com/espn/football/football', category: 'football' },
    ];

    for (const feed of feeds) {
      try {
        const res = await fetchWithTimeout(feed.url, {}, 10000);
        const text = await res.text();
        const items = [];
        const itemMatches = text.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi);
        let count = 0;
        for (const match of itemMatches) {
          if (count >= MAX_ITEMS) break;
          const itemXml = match[1];
          const titleMatch = itemXml.match(/<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
          const descMatch = itemXml.match(/<description[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i);

          if (titleMatch) {
            items.push({
              sport: feed.category,
              title: (titleMatch[1] || '').replace(/<[^>]+>/g, '').trim(),
              content: (descMatch[1] || '').replace(/<[^>]+>/g, '').trim().slice(0, 300),
              score: null,
              teams: null,
              fetched_at: Date.now(),
              updated_at: Date.now(),
            });
            count++;
          }
        }

        if (items.length > 0) {
          setCache('sports_cache', items);
          console.log(`[Scheduler] Sports: ${items.length} items`);
        }
      } catch (e) {
        console.warn(`[Scheduler] Sports feed failed: ${e.message}`);
      }
    }
  } catch (err) {
    console.error('[Scheduler] fetchSports error: ' + err.message);
  }
}

async function fetchFinance() {
  console.log('[Scheduler] Fetching finance...');
  try {
    // 使用公開的 XML 市場資料（台灣證交所）
    const symbols = ['TAIEX', '0050', '2330', 'AAPL', 'NVDA'];

    const items = [];
    for (const sym of symbols) {
      try {
        const res = await fetchWithTimeout(
          `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1d&range=1d`,
          {},
          8000
        );
        const data = await res.json();
        const result = data?.chart?.result?.[0];
        if (result) {
          const meta = result.meta;
          items.push({
            symbol: sym,
            title: `${sym} 報價`,
            content: `最新價: ${meta.regularMarketPrice || 'N/A'}，漲跌: ${meta.regularMarketChangePercent || 0}%`,
            price: meta.regularMarketPrice || null,
            change_pct: meta.regularMarketChangePercent || null,
            fetched_at: Date.now(),
            updated_at: Date.now(),
          });
        }
      } catch (e) {
        console.warn(`[Scheduler] Finance(${sym}) failed: ${e.message}`);
      }
    }

    if (items.length > 0) {
      setCache('finance_cache', items);
      console.log(`[Scheduler] Finance: ${items.length} symbols`);
    }
  } catch (err) {
    console.error('[Scheduler] fetchFinance error: ' + err.message);
  }
}

async function fetchWeather() {
  console.log('[Scheduler] Fetching weather...');
  try {
    // 使用中央氣象署開放資料（範例：台北）
    const locations = ['臺北', '新北', '桃園', '臺中', '高雄'];
    const items = [];

    // 使用 wttr.in（不需要 key）
    for (const loc of locations) {
      try {
        const res = await fetchWithTimeout(`https://wttr.in/${encodeURIComponent(loc)}?format=j1`, {}, 8000);
        const data = await res.json();
        const current = data?.current_condition?.[0];
        if (current) {
          items.push({
            location: loc,
            title: `${loc} 天氣`,
            content: `溫度: ${current.temp_C}°C，體感: ${current.FeelsLikeC}°C，天氣: ${current.weatherDesc?.[0]?.value || 'N/A'}`,
            temp: parseFloat(current.temp_C),
            condition: current.weatherDesc?.[0]?.value || null,
            fetched_at: Date.now(),
            updated_at: Date.now(),
          });
        }
      } catch (e) {
        console.warn(`[Scheduler] Weather(${loc}) failed: ${e.message}`);
      }
    }

    if (items.length > 0) {
      setCache('weather_cache', items);
      console.log(`[Scheduler] Weather: ${items.length} locations`);
    }
  } catch (err) {
    console.error('[Scheduler] fetchWeather error: ' + err.message);
  }
}

async function runAllUpdates() {
  console.log('\n[Scheduler] ═══ Starting scheduled update ═══');
  const start = Date.now();

  await Promise.allSettled([
    fetchNews(),
    fetchSports(),
    fetchFinance(),
    fetchWeather(),
  ]);

  const elapsed = Date.now() - start;
  console.log(`[Scheduler] ═══ Update done in ${elapsed}ms ═══`);
}

async function runInitialCache() {
  // 檢查 cache 年齡，如果太舊立即更新一次
  const meta = getCacheMeta('last_full_update');
  const now = Date.now();
  const MAX_AGE = 10 * 60 * 1000; // 10 分鐘

  if (!meta || (now - meta.updated_at) > MAX_AGE) {
    console.log('[Scheduler] Cache is stale, running initial population...');
    await runAllUpdates();
    setCacheMeta('last_full_update', new Date().toISOString());
  } else {
    console.log(`[Scheduler] Cache age: ${Math.round((now - meta.updated_at) / 1000)}s — skipping initial update`);
  }
}

export function startScheduler() {
  console.log('[Scheduler] Starting...');

  // 立即執行一次初始快取
  runInitialCache().catch(console.error);

  // 每 10 分鐘執行
  cron.schedule('*/10 * * * *', () => {
    runAllUpdates().then(() => {
      setCacheMeta('last_full_update', new Date().toISOString());
    }).catch(console.error);
  });

  // 每分鐘報告一次 cache 狀態
  setInterval(() => {
    const status = getCacheStatus();
    const ages = Object.entries(status)
      .map(([k, v]) => `${k}: ${v.count} items, age ${v.latest_age_sec ?? '?'}s`)
      .join(' | ');
    console.log('[Scheduler] Cache: ' + ages);
  }, 60 * 1000);

  console.log('[Scheduler] Running every 10 minutes');
}

export { runAllUpdates };