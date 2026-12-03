import { americanize, UK_SLANG } from '@toaster/shared';
import { clampSentence, containsSlur, normaliseHashtags, type Candidate, type CopyResult } from '@toaster/shared';
import { log, type Config } from '../config.js';
import { isProfane } from './captions.js';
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
 "commentary_options": string[], // 4 MORE candidate commentary lines, each from a different comic angle (see the comedy rules), same limits as commentary
 "verdict_quip": string, // the toaster says its score out loud at the very end ("Seven out of ten.") and then this: ONE short clean joke about THIS clip, max 60 characters, WITHOUT the score or any number, e.g. "That dog owes me rent.", "The couch has filed a police report."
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

/**
 * Voice trial (owner 2026-12-03): "something funny instead of generic narration", clean, nothing that risks the channel.
 * The copywriter drafts several lines from different comic angles and a separate comedy-editor pass picks the funniest.
 */
const COMEDY_RULES = `
COMEDY (the commentary and verdict_quip are SPOKEN by the toaster, so they must be genuinely funny out loud):
- Persona: a furious, petty, deeply judgmental kitchen toaster that sees the whole world through toast, crumbs, kitchens, warranties and appliance drama. It takes tiny things personally and holds grudges. Wholesome underneath.
- Each of the 5 lines (commentary + 4 commentary_options) uses a DIFFERENT angle: (1) toaster point of view ("As a toaster, I respect anyone who commits to a bad idea at full heat."), (2) absurdly specific comparison, (3) fake expert / sports-commentator analysis of something trivial, (4) affectionate roast of the animal or object (never of a private person's body, looks or intelligence), (5) petty personal grudge or over-the-top dramatic stakes.
- Specific beats generic: name the exact thing in the clip (the bowl, the slide, the left paw), and put the funny word last.
- Clean: no swearing, not even bleeped or implied (no "freaking", "WTF", "a**"), no sexual jokes, no violence beyond cartoon slapstick, nothing about real tragedies, politics or religion.
- Lazy templates are banned: "X thinks it's Y", "Who needs X?", "Talk about X", "living its best life", "We've all been there", "That's one way to…", "Just another day", "is a mood", "goals", "level: expert", "nailed it", "the real MVP".`;
/** Stricter than the caption filter: no swearing at all in a line the toaster says out loud, embedded or mild ("bullshit", "damn"). */
export const SPOKEN_PROFANITY = /\w*(fuck|shit|bitch|cunt|bastard|asshole)\w*|\b(damn\w*|hell|crap\w*|piss\w*|ass|asses|jackass|dumbass|badass|dick|dicks|wtf|stfu|omfg|freaking|frickin\w*|effing|sucks)\b|\*/i;
/** Lazy joke templates the comedy rules ban; a line that matches is never picked. */
export const LAZY_JOKE = /\b(thinks? (it'?s|he'?s|she'?s|they'?re) an? |who needs (an?|the)? ?\w+\?|talk about|living (its|his|her|their) best life|we'?ve all been there|that'?s one way to|just another day|is a mood|goals\b|level:? expert|nailed it|the real mvp|freaking|wtf)/i;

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
  const system = SYSTEM + (strict ? HOOK_RULES + COMEDY_RULES : '');
  try {
    const r = await chatJson<CopyResult>(cfg, system + (framesJpegBase64 ? '\nA contact sheet of six frames (time order: left-to-right, top-to-bottom) is attached: write about what VISIBLY happens, especially the payoff in the later frames. Never mention watermarks or handles in the copy.' : ''), JSON.stringify({
      original_title: c.title, description: c.description, visual_summary: c.visual_summary ?? null, category: c.category, duration_sec: c.duration_sec, transcript: transcript?.slice(0, 800) ?? null,
    }), { temperature: 0.9, maxTokens: 650, imageJpegBase64: framesJpegBase64 });
    const out = validate(strict ? rescue(r) : r, { strictHooks: strict });
    if (out) return withRatingQuestion(strict ? await punchUp(cfg, c, out, transcript) : out);
    log.warn(`copy failed validation for ${c.id} (empty, slur, British, or generic opener), retrying once with the clip context`);
    const r2 = await chatJson<CopyResult>(cfg, system + '\nYour previous attempt was rejected (empty, offensive, not natural American English, a generic opener like "Watch as", a topic-label headline like "LLAMA ZOOMIES IN ACTION!", or commentary that narrates the clip). Keep it clean, American and specific: a suspense hook headline that does not give the outcome away, and a toaster verdict or joke the viewer cannot see for themselves.', JSON.stringify({ original_title: c.title, visual_summary: c.visual_summary ?? null, category: c.category, transcript: transcript?.slice(0, 400) ?? null }), { temperature: 0.6, maxTokens: 650, imageJpegBase64: framesJpegBase64 });
    // a still-generic retry beats the per-category fallback (which is unrelated to the clip), so the retry is judged without the hook rule
    const out2 = validate(strict ? rescue(r2) : r2, { strictHooks: strict }) ?? (strict ? validate(r2) : null);
    if (out2) return withRatingQuestion(strict ? await punchUp(cfg, c, { ...out2, caption: repairCaption(out2.caption, out2.headline) }, transcript) : out2);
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
  if (commentary.split(/\s+/).some(isProfane) || SPOKEN_PROFANITY.test(commentary)) return null; // the toaster may say it out loud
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
    verdict_quip: spokenLine(stripScore(typeof r.verdict_quip === 'string' ? r.verdict_quip : undefined), 70, opts.strictHooks) ?? undefined,
    commentary_options: Array.isArray(r.commentary_options) ? r.commentary_options.map((x) => spokenLine(x, 100, opts.strictHooks)).filter((x): x is string => !!x).slice(0, 6) : undefined,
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

/**
 * Keep a good draft instead of re-asking: a generic caption opener is repaired, and a narrating or lazy opening line is
 * swapped for the first clean alternative the copywriter drafted (the comedy editor still sees all of them).
 */
export function rescue(r: CopyResult): CopyResult {
  if (!r || typeof r !== 'object') return r;
  const out = { ...r };
  if (typeof out.caption === 'string' && GENERIC_COPY.test(out.caption)) out.caption = repairCaption(out.caption, String(out.headline ?? ''));
  if (typeof out.commentary === 'string' && !spokenLine(out.commentary, 100)) {
    const alt = (Array.isArray(out.commentary_options) ? out.commentary_options : []).map((x) => spokenLine(x, 100)).find((x): x is string => !!x);
    if (alt) out.commentary = alt;
  }
  return out;
}

/** A line the toaster may say out loud: one clean sentence, American, no slurs/profanity, no generic or lazy opener. */
export function spokenLine(v: unknown, max: number, strict = true): string | null {
  if (typeof v !== 'string') return null;
  let t = americanize(v.replace(/["“”#*]/g, '').replace(/\s+/g, ' ').trim());
  if (t.length < 8) return null;
  if (t.length > max) return null;
  if (containsSlur(t) || t.split(/\s+/).some(isProfane) || SPOKEN_PROFANITY.test(v) || UK_SLANG.test(t)) return null;
  if (strict && (GENERIC_COPY.test(t) || NARRATION_COMMENTARY.test(t) || LAZY_JOKE.test(t))) return null;
  if (!/[.!?…]$/.test(t)) t += '.';
  return t;
}

const EDITOR = `You are the head writer of a comedy Shorts channel whose star is "The Unhinged Toaster": a furious, petty, deeply judgmental kitchen toaster that sees everything through toast, crumbs, kitchens and appliance drama, and is wholesome underneath.
The toaster SAYS two lines out loud on every clip:
1. "line": the opening line, spoken over the first seconds. It must make an American viewer laugh AND want to keep watching: specific to this clip, surprising, the funny word last, natural when spoken, and it never gives away the ending.
2. "quip": the closing joke, said right after the toaster reads its score aloud ("Eight out of ten.") over the rating card. Max 60 characters. Do NOT include the score, a number or "out of ten" in it.
You get the copywriter's drafts. Pick the funniest, tighten it, or, if none is genuinely funny, write a better one yourself. Kill anything generic that could fit any clip, explains its own joke, or is mean about a real person.
Clean, always: no swearing (not even mild, bleeped or implied), nothing sexual, no politics, religion or real tragedies, cartoon slapstick only.
Output JSON: {"best": number (index of the draft you started from), "line": string (max 90 characters, one sentence), "quip": string, "why": string (max 12 words)}`;

/** Drop a score the model put inside the quip ("Six out of ten. That splash…" / "7/10!") so the spoken score always matches the card. */
export function stripScore(q: string | undefined): string | undefined {
  if (!q) return q;
  const t = q.replace(/^\s*(\w+|\d+)\s*(out of (ten|10)|\/\s*10)\s*[.!,:;-]*\s*/i, '').trim();
  return t && !/\bout of (ten|10)\b|\d+\s*\/\s*10/i.test(t) ? t : undefined;
}

/** The comedy-editor pass: choose, tighten or rewrite the spoken lines; on any failure the copywriter's own lines stay. */
export async function punchUp(cfg: Config, c: Candidate, copy: CopyResult, transcript?: string | null): Promise<CopyResult> {
  const lines = [copy.commentary, ...(copy.commentary_options ?? [])].filter((x, i, a) => a.indexOf(x) === i);
  const base = { ...copy, verdict_quip: stripScore(copy.verdict_quip) };
  try {
    const r = await chatJson<{ best?: number; line?: string; quip?: string; why?: string }>(cfg, EDITOR, JSON.stringify({
      clip: { title: c.title, visual_summary: c.visual_summary ?? null, transcript: transcript?.slice(0, 300) ?? null }, headline: copy.headline,
      score: copy.rating ?? null, rated_for: copy.rating_label ?? null, drafts: lines.map((x, i) => ({ i, x })), draft_quip: base.verdict_quip ?? null,
    }), { temperature: 0.4, maxTokens: 220, model: cfg.comedyModel });
    const picked = lines[Math.round(Number(r.best))];
    const line = spokenLine(r.line, 100) ?? (picked && !LAZY_JOKE.test(picked) ? picked : null) ?? copy.commentary;
    const quip = spokenLine(stripScore(r.quip), 70) ?? base.verdict_quip;
    log.info(`comedy editor: "${line}" / "${quip ?? '-'}"${r.why ? ` (${String(r.why).slice(0, 80)})` : ''}`);
    return { ...base, commentary: line, verdict_quip: quip };
  } catch (e) {
    log.warn(`comedy editor failed for ${c.id}: ${(e as Error).message}`);
    return base;
  }
}

const NUMBER_WORDS = ['zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
/** What the toaster says over the rating card: the score (matching the card) and its quip. */
export function spokenVerdict(copy: Pick<CopyResult, 'rating' | 'verdict_quip'>): string | null {
  if (!copy.rating || !copy.verdict_quip) return null;
  return `${NUMBER_WORDS[copy.rating]} out of ten. ${copy.verdict_quip}`;
}
