import { createHash } from 'node:crypto';
import process from 'node:process';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, type DocumentReference } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';

const DATABASE_ID = 'ai-studio-gradflow-2c503e72-6238-4477-8b1a-74fb303db1b4';
const MAX_SOURCE_ITEMS = 18;

interface RawListing {
  source: string;
  title: string;
  link: string;
  text: string;
}

export interface ScrapeResult {
  fetched: number;
  added: number;
  skipped: number;
  expiredDeleted: number;
}

interface OpportunityRecord {
  title: string;
  provider: string;
  type: 'Internship' | 'Hackathon' | 'Competition' | 'Job';
  link: string;
  deadline: string;
  location: string;
  requiredSkills: string[];
  descriptionSummary: string;
  stipendOrPrize: string;
}

function getAdminApp(): App {
  const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (!serviceAccountKey) throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY is required.');

  const serviceAccount = JSON.parse(serviceAccountKey);
  return getApps()[0] || initializeApp({
    credential: cert(serviceAccount),
    projectId: serviceAccount.project_id
  });
}

export function getAdminFirestore() {
  return getFirestore(getAdminApp(), DATABASE_ID);
}

export function getAdminAuth() {
  return getAuth(getAdminApp());
}

function sourceUrl(url: string): string {
  const apiKey = process.env.SCRAPER_API_KEY;
  if (!apiKey) return url;
  const proxy = new URL('https://api.scraperapi.com/');
  proxy.searchParams.set('api_key', apiKey);
  proxy.searchParams.set('url', url);
  return proxy.toString();
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(sourceUrl(url), {
    headers: {
      'User-Agent': 'GradFlowOpportunityRadar/1.0 (+https://gradflow.app)',
      Accept: 'text/html,application/json,application/rss+xml'
    },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`Source request failed (${response.status}): ${url}`);
  return response.text();
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractListings(source: string, html: string, baseUrl: string): RawListing[] {
  const found: RawListing[] = [];
  const seen = new Set<string>();
  const anchorPattern = /<a\b[^>]*href=(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorPattern.exec(html)) && found.length < MAX_SOURCE_ITEMS) {
    const href = match[1] || match[2] || match[3];
    const title = decodeHtml(match[4]);
    if (!href || title.length < 8 || title.length > 200) continue;

    let link: URL;
    try {
      link = new URL(href, baseUrl);
    } catch {
      continue;
    }

    if (link.protocol !== 'https:' || !/(hackathon|internship|competition|challenge|job|opportunit)/i.test(`${link.pathname} ${title}`)) continue;
    if (seen.has(link.href)) continue;
    seen.add(link.href);

    const start = Math.max(0, match.index - 500);
    const end = Math.min(html.length, anchorPattern.lastIndex + 700);
    found.push({
      source,
      title,
      link: link.href,
      text: decodeHtml(html.slice(start, end)).slice(0, 1200)
    });
  }
  return found;
}

async function fetchAdzunaListings(): Promise<RawListing[]> {
  const appId = process.env.ADZUNA_APP_ID;
  const apiKey = process.env.ADZUNA_API_KEY;
  if (!appId || !apiKey) return [];

  const url = new URL(`https://api.adzuna.com/v1/api/jobs/in/search/1`);
  url.searchParams.set('app_id', appId);
  url.searchParams.set('app_key', apiKey);
  url.searchParams.set('results_per_page', '20');
  url.searchParams.set('what', 'intern software engineering');
  url.searchParams.set('where', 'Bengaluru');
  url.searchParams.set('content-type', 'application/json');
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Adzuna request failed (${response.status}).`);

  const payload = await response.json() as { results?: Array<{ title?: string; company?: { display_name?: string }; redirect_url?: string; description?: string; location?: { display_name?: string } }> };
  return (payload.results || []).flatMap(item => {
    if (!item.title || !item.redirect_url) return [];
    return [{
      source: `Adzuna${item.company?.display_name ? ` - ${item.company.display_name}` : ''}`,
      title: item.title,
      link: item.redirect_url,
      text: `${item.description || ''} Location: ${item.location?.display_name || 'Not specified'}`.slice(0, 1200)
    }];
  });
}

async function collectRawListings(): Promise<RawListing[]> {
  const sources = [
    { name: 'Devpost', url: 'https://devpost.com/hackathons' },
    { name: 'Unstop', url: 'https://unstop.com/hackathons' },
    { name: 'Internshala', url: 'https://internshala.com/internships/' }
  ];

  const results = await Promise.allSettled(sources.map(async source => ({
    source: source.name,
    html: await fetchText(source.url),
    url: source.url
  })));
  const successfulPages = results.filter(result => result.status === 'fulfilled').length;
  const listings = results.flatMap(result => {
    if (result.status === 'rejected') {
      console.warn('[SCRAPER] Source unavailable:', result.reason);
      return [];
    }
    return extractListings(result.value.source, result.value.html, result.value.url);
  });

  let adzuna: RawListing[] = [];
  let adzunaSucceeded = false;
  if (process.env.ADZUNA_APP_ID && process.env.ADZUNA_API_KEY) {
    try {
      adzuna = await fetchAdzunaListings();
      adzunaSucceeded = true;
    } catch (error) {
      console.warn('[SCRAPER] Adzuna source unavailable:', error);
    }
  }
  if (successfulPages === 0 && !adzunaSucceeded) {
    throw new Error('All configured opportunity sources failed. No listing data was ingested.');
  }
  const deduplicated = new Map<string, RawListing>();
  for (const listing of [...listings, ...adzuna]) {
    deduplicated.set(listing.link.replace(/\/+$/, '').toLowerCase(), listing);
  }
  return [...deduplicated.values()].slice(0, 40);
}

function validateOpportunity(value: unknown): OpportunityRecord | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const allowedTypes = ['Internship', 'Hackathon', 'Competition', 'Job'];
  if (
    typeof item.title !== 'string' || !item.title.trim() || item.title.length > 200 ||
    typeof item.provider !== 'string' || !item.provider.trim() || item.provider.length > 100 ||
    typeof item.link !== 'string' || item.link.length > 500 ||
    typeof item.type !== 'string' || !allowedTypes.includes(item.type) ||
    typeof item.deadline !== 'string' ||
    (item.deadline !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(item.deadline)) ||
    typeof item.location !== 'string' || item.location.length > 100 ||
    typeof item.descriptionSummary !== 'string' || item.descriptionSummary.length > 2000 ||
    !Array.isArray(item.requiredSkills) ||
    !item.requiredSkills.every(skill => typeof skill === 'string' && skill.length <= 80)
  ) return null;

  if (item.deadline !== '') {
    const deadlineDate = new Date(`${item.deadline}T00:00:00.000Z`);
    if (!Number.isFinite(deadlineDate.getTime()) || deadlineDate.toISOString().slice(0, 10) !== item.deadline) return null;
  }

  try {
    if (new URL(item.link).protocol !== 'https:') return null;
  } catch {
    return null;
  }

  return {
    title: item.title.trim(),
    provider: item.provider.trim(),
    type: item.type as OpportunityRecord['type'],
    link: item.link,
    deadline: item.deadline.trim(),
    location: item.location.trim(),
    requiredSkills: item.requiredSkills.slice(0, 20) as string[],
    descriptionSummary: item.descriptionSummary.trim(),
    stipendOrPrize: typeof item.stipendOrPrize === 'string' ? item.stipendOrPrize.slice(0, 100) : ''
  };
}

function normalize(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function documentId(link: string): string {
  return createHash('sha256').update(link.replace(/\/+$/, '').toLowerCase()).digest('hex');
}

function deadlineHasPassed(value: unknown, now: Date): boolean {
  if (typeof value !== 'string') return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value < now.toISOString().slice(0, 10);
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.getTime() < now.getTime();
}

export async function runOpportunityScrape(): Promise<ScrapeResult> {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is required.');

  const rawListings = await collectRawListings();
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const structured: Array<OpportunityRecord | null> = [];
  for (let offset = 0; offset < rawListings.length; offset += 5) {
    const batch = await Promise.all(rawListings.slice(offset, offset + 5).map(async listing => {
      const prompt = `Extract a single real opportunity from the source listing below. Return JSON matching this schema exactly:
{"title":"string","provider":"string","type":"Internship|Hackathon|Competition|Job","link":"https URL","deadline":"YYYY-MM-DD or empty string if not stated","location":"string","requiredSkills":["string"],"descriptionSummary":"under 50 words","stipendOrPrize":"string or empty"}
Do not invent missing facts. Preserve the supplied link exactly. Set provider to the hiring organization/event organizer when clear, otherwise the source platform.
Source: ${listing.source}
Title: ${listing.title}
URL: ${listing.link}
Listing text: ${listing.text}`;
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: prompt,
          config: { responseMimeType: 'application/json' }
        });
        const opportunity = validateOpportunity(JSON.parse(response.text || 'null'));
        return opportunity?.link === listing.link ? opportunity : null;
      } catch (error) {
        console.warn(`[SCRAPER] Could not summarize ${listing.link}:`, error);
        return null;
      }
    }));
    structured.push(...batch);
  }
  const opportunities = structured.filter((item): item is OpportunityRecord => item !== null);
  const firestore = getAdminFirestore();
  const collection = firestore.collection('opportunities');
  const existingDocs = await collection.get();
  const existingLinks = new Set<string>();
  const existingTitles = new Set<string>();
  const expiredRefs: DocumentReference[] = [];
  let expiredDeleted = 0;
  const now = new Date();

  for (const document of existingDocs.docs) {
    const data = document.data();
    if (deadlineHasPassed(data.deadline, now)) {
      expiredRefs.push(document.ref);
      expiredDeleted++;
      continue;
    }
    if (typeof data.link === 'string') existingLinks.add(data.link.replace(/\/+$/, '').toLowerCase());
    if (typeof data.title === 'string' && typeof data.provider === 'string') {
      existingTitles.add(`${normalize(data.title)}|${normalize(data.provider)}`);
    }
  }

  const additions: Array<{ id: string; opportunity: OpportunityRecord }> = [];
  let skipped = 0;
  for (const opportunity of opportunities) {
    const normalizedLink = opportunity.link.replace(/\/+$/, '').toLowerCase();
    const normalizedTitle = `${normalize(opportunity.title)}|${normalize(opportunity.provider)}`;
    if (existingLinks.has(normalizedLink) || existingTitles.has(normalizedTitle)) {
      skipped++;
      continue;
    }
    existingLinks.add(normalizedLink);
    existingTitles.add(normalizedTitle);
    additions.push({ id: documentId(opportunity.link), opportunity });
  }

  for (let offset = 0; offset < expiredRefs.length; offset += 400) {
    const batch = firestore.batch();
    for (const reference of expiredRefs.slice(offset, offset + 400)) batch.delete(reference);
    await batch.commit();
  }
  for (let offset = 0; offset < additions.length; offset += 400) {
    const batch = firestore.batch();
    for (const { id, opportunity } of additions.slice(offset, offset + 400)) {
      batch.set(
        collection.doc(id),
        {
          ...opportunity,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    }
    await batch.commit();
  }

  return { fetched: rawListings.length, added: additions.length, skipped, expiredDeleted };
}
