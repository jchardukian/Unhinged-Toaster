import { americanize, UK_SLANG } from '@toaster/shared';
import { clampSentence, containsSlur, normaliseHashtags, type Candidate, type CopyResult } from '@toaster/shared';
import { log, type Config } from '../config.js';
import { chatJson } from '../llm.js';

const SYSTEM = `You write on-screen copy for "The Unhinged Toaster", a comedy Shorts channel with an angry toaster mascot.
Voice: loud, deadpan-furious, comic-book energy, wholesome underneath. PG. No slurs, no punching down, no mocking private people's bodies or disabilities.
Audience: English-speaking viewers in the United States. Write every field in natural, casual American English the way a funny American creator talks online: American spelling (color, favorite, mom), American terms, no British slang (no "mate", "bloody", "cheeky", "bloke", "innit"), no translated-sounding or stiff AI phrasing (avoid "Watch as…", "Spoiler:", "epic", "hilarious" filler). Never quote or translate non-English dialogue; describe what happens visually. Hashtags in English.
Output JSON:
{
 "headline": string,     // 3-8 words, ALL CAPS energy not required, max 60 characters, no hashtags, no emojis, no quotes
 "commentary": string,   // exactly ONE short punchy sentence the toaster yells about THIS clip, max 85 characters, must reference something specific in the clip
 "caption": string,      // 1-2 sentence post description, max 180 chars, no hashtags
 "hashtags": string[],   // 5-7 tags without '#', mix of broad (funny, fails, shorts) and specific
 "sticker": string,      // 1-3 word comic reaction that pops on screen at the peak moment, e.g. "NOPE.", "WHY.", "OH NO.", "BONK."
 "freeze_text": string,  // 1-4 words shown on a freeze-frame just before the payoff, e.g. "WAIT FOR IT…", "HE HAS NO IDEA"
 "rating": number,       // the toaster's verdict on THIS clip, integer 1-10 (honest: a weak clip gets a low score; a 10 must be earned)
 "rating_label": string, // 1-2 words naming what is being rated, specific to the clip, e.g. "CHAOS", "COMMITMENT", "DRAMA", "AIRTIME", "BAD DECISIONS"
 "edit_style": "full" | "light",  // light when the clip is dialogue-driven or the joke needs continuous motion (no freeze, no replay)
 "commentary_mode": "outro_voice" | "text_only" | "none",  // none when the clip's own sound IS the joke (screams, crashes, laughter, dialogue payoff); text_only when a silent on-screen line is funnier than a voice; otherwise outro_voice
 "music": "light" | "none"       // light = quiet comedic bed under the clip; none when the clip's own audio (a scream, a crash, dialogue) must stay clean
}`;

/** Hook + storytelling rules: on with the default (clean) presentation; off with TEMPLATE_VARIANT=classic or COPY_STRICT_HOOKS=false. */
const HOOK_RULES = `
Structure every Short as HOOK -> SETUP -> PAYOFF and keep it short:
- "headline" is the HOOK the viewer reads in the first second, and it decides whether they swipe. Build suspense or curiosity about what is ABOUT to happen and never give the outcome away: a countdown, a setup for the coming disaster, a funny contradiction, a question (e.g. "KITTEN SHUTTING DOWN IN 3... 2... 1...", "THE TOY WASN'T READY FOR THIS", "HE THINKS THE LEAVES ARE SOFT", "NOBODY TOLD THE CAT ABOUT GRAVITY"). Never a topic label: no "<THING> IN ACTION", "CUTE <X> ALERT", "<X> TIME!", "<X> MAYHEM/MADNESS/SHENANIGANS/SPECTACULAR", "YES, PLEASE".
- "commentary" is the toaster's ORIGINAL take, shown and often SPOKEN ALOUD by the toaster in the first seconds, over the start of the clip: an opinion, a prediction, a comparison or a toaster's point of view that the viewer cannot see for themselves and that makes them stay for what comes next, without giving the outcome away (e.g. "I give this man four seconds before gravity files a complaint.", "I've burned toast with more commitment than this dog has right now."). Write it to be said out loud: plain words, no emojis, no abbreviations. Never narrate or describe what is on screen; never start with "Look at", "Watch", "Check out", "This little...", "These...". Original commentary is what makes a clip channel worth recommending.
- "caption" reads like a person, not an announcer.
Banned anywhere: "Watch as", "Watch this", "Watch how", "You won't believe", "Spoiler", "takes an unexpected turn", "Things take a turn", "Wait for it" (except freeze_text), "pure chaos", "comedy gold", "epic", "hilarious".`;

/** Generic AI openings that read as automated filler (enforced only with the strict hook rules). */
export const GENERIC_COPY = /\b(watch (as|this|these|those|how|what)|watch the \w+ unfold|\w+ unfolds?!?$|just look at|you won'?t believe|spoiler( alert)?|takes? an unexpected turn|things take a turn|pure (chaos|joy|comedy)|comedy gold|epic fail|hilarious)\b/i;
/** Topic-label headlines (no curiosity) that underperformed in the first week of data (deep dive 2026-11-12). */
export const LABEL_HEADLINE = /\b(in action|alert|yes,? please|mayhem|madness|shenanigans|spectacular|unleashed)\b|\b\w+ time!*$/i;
/** Commentary that narrates the clip instead of adding the toaster's own take. */
export const NARRATION_COMMENTARY = /^(look at|watch|check out|here('s| is| comes)|this (little|guy|girl|dog|cat|pup|puppy|kitten|bird|baby)|these|those)\b/i;

/**
 * A caption that still opens generically after the retry is repaired, never published as is: drop the generic sentence
 * when another sentence remains, otherwise fall back to the clip's own hook headline in sentence case.
 */
export function repairCaption(caption: string, headline: string): string {
  if (!GENERIC_COPY.test(caption)) return caption;
  const sentences = caption.match(/[^.!?]+[.!?]*\s*/g)?.map((x) => x.trim()).filter(Boolean) ?? [];
  const kept = sentences.filter((x) => !GENERIC_COPY.test(x));
  if (kept.length) return kept.join(' ');
  const h = headline.trim().toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
  return /[.!?…]$/.test(h) ? h : `${h}.`;
}

/**
 * Deep dive 2026-11-19: comments are ~0 on every post. The caption ends with the toaster's rating and a short question
 * that invites viewers to disagree (no like/follow asks: TikTok's FYF standards exclude engagement bait). The wording
 * rotates per clip so posts do not repeat one template.
 */
export const RATING_QUESTIONS = ['Fair, or way too generous?', 'Your score?', 'Too harsh?', 'Would you go higher?', 'What would you give it?', 'Agree or nah?'];
export function withRatingQuestion<T extends CopyResult>(c: T): T {
  if (!c.rating || !c.rating_label || /toaster rating/i.test(c.caption)) return c;
  let h = 0;
  for (const ch of c.headline) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const q = RATING_QUESTIONS[h % RATING_QUESTIONS.length];
  const base = c.caption.trim().replace(/[\s]+$/, '');
  return { ...c, caption: `${base}${base && !/[.!?…]$/.test(base) ? '.' : ''} Toaster rating: ${c.rating}/10 ${c.rating_label.toLowerCase()}. ${q}`.trim() };
}

export function strictHooksOn(): boolean { return process.env.COPY_STRICT_HOOKS !== 'false' && process.env.TEMPLATE_VARIANT?.trim() !== 'classic'; }

export async function writeCopy(cfg: Config, c: Candidate, transcript?: string | null, framesJpegBase64?: string): Promise<CopyResult> {
  const strict = strictHooksOn();
  const system = SYSTEM + (strict ? HOOK_RULES : '');
  try {
    const r = await chatJson<CopyResult>(cfg, system + (framesJpegBase64 ? '\nA contact sheet of six frames (time order: left-to-right, top-to-bottom) is attached: write about what VISIBLY happens, especially the payoff in the later frames. Never mention watermarks or handles in the copy.' : ''), JSON.stringify({
      original_title: c.title, description: c.description, visual_summary: c.visual_summary ?? null, category: c.category, duration_sec: c.duration_sec, transcript: transcript?.slice(0, 800) ?? null,
    }), { temperature: 0.9, maxTokens: 400, imageJpegBase64: framesJpegBase64 });
    const out = validate(r, { strictHooks: strict });
    if (out) return withRatingQuestion(out);
    log.warn(`copy failed validation for ${c.id} (empty, slur, British, or generic opener), retrying once with the clip context`);
    const r2 = await chatJson<CopyResult>(cfg, system + '\nYour previous attempt was rejected (empty, offensive, not natural American English, a generic opener like "Watch as", a topic-label headline like "LLAMA ZOOMIES IN ACTION!", or commentary that narrates the clip). Keep it clean, American and specific: a suspense hook headline that does not give the outcome away, and a toaster verdict or joke the viewer cannot see for themselves.', JSON.stringify({ original_title: c.title, visual_summary: c.visual_summary ?? null, category: c.category, transcript: transcript?.slice(0, 400) ?? null }), { temperature: 0.6, maxTokens: 350, imageJpegBase64: framesJpegBase64 });
    // a still-generic retry beats the per-category fallback (which is unrelated to the clip), so the retry is judged without the hook rule
    const out2 = validate(r2, { strictHooks: strict }) ?? (strict ? validate(r2) : null);
    if (out2) return withRatingQuestion(strict ? { ...out2, caption: repairCaption(out2.caption, out2.headline) } : out2);
  } catch (e) {
    log.warn(`copywriter LLM failed for ${c.id}: ${(e as Error).message}`);
  }
  return fallback(c);
}

/**
 * Normalise the LLM copy. Length and sentence-count problems are REPAIRED (first sentence, word-boundary cut) rather than
 * rejected: a rejected copy used to fall through to the generic per-category fallback, which produced a Short whose
 * commentary had nothing to do with the clip (1 of 21 in the production test). Only empty text and slurs still reject.
 */
export function validate(r: CopyResult, opts: { strictHooks?: boolean } = {}): CopyResult | null {
  if (!r || typeof r.headline !== 'string' || typeof r.commentary !== 'string') return null;
  let headline = r.headline.replace(/["“”#]/g, '').replace(/\s+/g, ' ').trim();
  if (headline.length > 60) headline = headline.slice(0, 60).replace(/\s+\S*$/, '').replace(/[,:;\-–—]+$/, '').trim();
  let commentary = r.commentary.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
  const firstSentence = commentary.match(/^.*?[.!?]+(?=\s|$)/)?.[0];
  if (firstSentence && firstSentence.length >= 12 && (commentary.match(/[.!?]+/g) ?? []).length > 1) commentary = firstSentence.trim();
  commentary = clampSentence(commentary, 100);
  if (headline.length < 3 || !/[a-z]/i.test(commentary)) return null;
  if (containsSlur(headline) || containsSlur(commentary) || containsSlur(r.caption ?? '')) return null;
  const sticker = cleanShort(r.sticker, 14);
  const freeze = cleanShort(r.freeze_text, 22);
  // American English: repair British spellings everywhere; reject British slang (the caller retries once)
  const caption = americanize(clampSentence(String(r.caption ?? ''), 180));
  headline = americanize(headline); commentary = americanize(commentary);
  if (UK_SLANG.test(headline) || UK_SLANG.test(commentary) || UK_SLANG.test(caption)) return null;
  if (opts.strictHooks && (GENERIC_COPY.test(headline) || GENERIC_COPY.test(commentary) || GENERIC_COPY.test(caption))) return null;
  if (opts.strictHooks && (LABEL_HEADLINE.test(headline) || NARRATION_COMMENTARY.test(commentary))) return null;
  const tags = (Array.isArray(r.hashtags) ? r.hashtags : ['funny', 'shorts', 'fails']).map((t) => americanize(String(t))).filter((t) => /^[#A-Za-z0-9_]+$/.test(t.replace(/\s/g, '')));
  return {
    headline,
    commentary,
    caption,
    hashtags: normaliseHashtags(tags.length ? tags : ['funny', 'shorts', 'fails'], 7),
    sticker: sticker || undefined,
    freeze_text: freeze || undefined,
    ...ratingOf(r),
    edit_style: r.edit_style === 'light' ? 'light' : 'full',
    commentary_mode: r.commentary_mode === 'none' || r.commentary_mode === 'text_only' ? r.commentary_mode : 'outro_voice',
    music: r.music === 'none' ? 'none' : 'light',
  };
}

/** The toaster's end-card verdict: integer 1-10 plus a 1-2 word label; anything else is dropped (no card). */
export function ratingOf(r: Pick<CopyResult, 'rating' | 'rating_label'>): { rating?: number; rating_label?: string } {
  const n = Math.round(Number(r.rating));
  const label = cleanShort(r.rating_label, 16).replace(/[.!?]+$/, '');
  if (!Number.isFinite(n) || n < 1 || n > 10 || !label || label.split(/\s+/).length > 2) return {};
  return { rating: n, rating_label: label };
}

function cleanShort(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const t = v.replace(/["“”#]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  if (!t || t.length > max || containsSlur(t)) return '';
  return t;
}

export function fallback(c: Candidate): CopyResult {
  const byCat: Record<string, { h: string; c: string }> = {
    people_fails: { h: 'That did NOT go to plan', c: 'I have burned toast with more grace than this.' },
    funny_animals: { h: 'This animal has zero chill', c: 'Even my crumb tray is better behaved than that.' },
    unbelievable: { h: 'Wait for it...', c: 'I rewound this five times and I still refuse to believe it.' },
    wholesome_reactions: { h: 'Protect this reaction at all costs', c: 'I am a furious kitchen appliance and even I teared up.' },
  };
  const f = byCat[c.category ?? 'people_fails'] ?? byCat.people_fails;
  return { headline: f.h, commentary: f.c, caption: 'The Unhinged Toaster reacts.', hashtags: ['funny', 'shorts', 'fails', 'viral', 'comedy'], sticker: 'OH NO.', freeze_text: 'WAIT FOR IT…', edit_style: 'full', commentary_mode: 'outro_voice', music: 'light' };
}
