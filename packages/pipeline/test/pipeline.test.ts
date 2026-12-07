import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAss, assColor, isHallucination, maskProfanity, musicSuspect, muteWindows } from '../src/steps/captions.js';
import { isCreatorHandle } from '../src/steps/frames.js';
import { validate, fallback, strictHooksOn, repairCaption, ratingOf, withRatingQuestion, RATING_QUESTIONS, LABEL_HEADLINE, NARRATION_COMMENTARY } from '../src/steps/copy.js';
import { fmtCount, isoDurationSec, latinRatio, parseRedditCandidate, viewsPerHour, youtubeFetchGuard, ytMetaFromApi, ytViralBucket } from '../src/steps/discover.js';
import { ytdlpCommonArgs } from '../src/steps/media.js';
import { postText } from '../src/steps/publish.js';
import { loadTemplate } from '../src/steps/render.js';
import { leadInTrim } from '../src/steps/analyze.js';
import { statsKnown } from '../src/steps/score.js';
import { deployedWorkerUrl } from '../src/config.js';
import { JsonStore } from '../src/store.js';
import { parseJson } from '../src/llm.js';
import type { Candidate, Production } from '@toaster/shared';

test('buildAss chunks words and emits karaoke tags', () => {
  const words = [
    { word: 'Okay', start: 0.1, end: 0.4 }, { word: 'watch', start: 0.45, end: 0.7 }, { word: 'this', start: 0.72, end: 0.9 },
    { word: 'the', start: 1.3, end: 1.4 }, { word: 'dog', start: 1.45, end: 1.8 },
  ];
  const ass = buildAss(words, { fontName: 'Bangers', fontSize: 66, marginV: 700, primary: assColor('#FFD400'), secondary: assColor('#FFFFFF'), outline: assColor('#111111'), playResX: 1080, playResY: 1920 });
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /\{\\kf30\}OKAY \{\\kf25\}WATCH \{\\kf18\}THIS/);
  assert.match(lines[0], /^Dialogue: 0,0:00:00\.10,0:00:00\.98,Toast/);
  assert.match(ass, /PrimaryColour.*\n.*&H0000D4FF/);
});

test('assColor converts RGB hex to ASS BGR', () => {
  assert.equal(assColor('#FFD400'), '&H0000D4FF');
  assert.equal(assColor('#111111', 0x80), '&H80111111');
});

test('copy validation repairs limits, rejects empty/slur copy, and the fallback stays within limits', () => {
  assert.equal(validate({ headline: 'x'.repeat(61), commentary: 'ok.', caption: '', hashtags: [] })!.headline.length <= 60, true);
  assert.equal(validate({ headline: 'Fine', commentary: 'Two sentences here. Second one.', caption: '', hashtags: [] })!.commentary, 'Two sentences here.');
  assert.equal(validate({ headline: 'Fine', commentary: '', caption: '', hashtags: [] }), null);
  const ok = validate({ headline: '"Wait" for it', commentary: 'This dog just robbed a pizzeria and I respect it!', caption: 'c', hashtags: ['#Funny', 'dogs'] });
  assert.equal(ok?.headline, 'Wait for it');
  assert.deepEqual(ok?.hashtags, ['Funny', 'dogs']);
  const fb = fallback({ category: 'funny_animals' } as Candidate);
  assert.ok(fb.headline.length <= 60 && fb.commentary.length <= 110);
});

test('isoDurationSec and reddit parsing', () => {
  assert.equal(isoDurationSec('PT1M5S'), 65);
  assert.equal(isoDurationSec('PT45S'), 45);
  const rv = { fallback_url: 'https://v.redd.it/abc/DASH_720.mp4?source=fallback', duration: 12, width: 720, height: 1280 };
  const post = { id: 'x1', title: 'Cat vs cucumber', author: 'someone', permalink: '/r/funny/comments/x1/cat_vs_cucumber/', url: '', created_utc: 1762000000, score: 5400, upvote_ratio: 0.97, num_comments: 120, over_18: false, is_video: true, subreddit: 'funny' } as any;
  const c = parseRedditCandidate(post, post, rv, 'funny_animals', '2026-11-02T00:00:00Z');
  assert.equal(c.rights_status, 'transformation_review', 'reddit footage goes to the labelled review path, never cleared');
  assert.equal(c.rights_basis, null);
  assert.equal(c.source_url, 'https://www.reddit.com/r/funny/comments/x1/cat_vs_cucumber/');
  assert.equal(c.likes, 5400);
  assert.equal(c.status, 'discovered');
});

test('postText: creator credit, source URL, edit summary, contact e-mail, hashtags, AI disclosure; never internal review text', () => {
  const p: Production = { id: 'p', candidate_id: 'c', headline: 'H', commentary: 'C', caption_text: 'Caption.', hashtags: JSON.stringify(['funny', 'dogs']), voice_id: 'v', music_track: null, r2_key: null, public_url: null, thumbnail_url: null, duration_sec: 10, render_log: '{"vo":true}', created_at: '', updated_at: '' };
  const review = { author: 'poster1', source_url: 'https://www.reddit.com/r/funny/comments/abc/x/', source_platform: 'reddit', rights_status: 'transformation_review', rights_basis: null, copyright_risk: 'medium', copyright_risk_reasons: '["x"]' } as Candidate;
  const t = postText(p, review, 'tiktok');
  assert.match(t, /🎬 Original clip: u\/poster1 — https:\/\/www\.reddit\.com\/r\/funny\/comments\/abc\/x\//);
  assert.match(t, /✂️ Edited by The Unhinged Toaster: original comedic commentary, cuts, zooms/);
  assert.match(t, /📩 Copyright inquiries, credit corrections or removal requests: theunhingedtoaster@gmail\.com/);
  assert.match(t, /#funny #dogs/);
  assert.match(t, /AI-generated/);
  assert.doesNotMatch(t, /fair use|licen[cs]ed|authori[sz]ed|REVIEW|transformation review|copyright risk/i, 'no authorisation claim and no internal review text');
  assert.ok(t.length <= 2100);
  const cleared = { ...review, rights_status: 'cleared', rights_basis: 'cc_by', source_platform: 'youtube', author: 'Jess & Biscuit' } as Candidate;
  assert.match(postText(p, cleared, 'youtube'), /Creative Commons Attribution/);
  assert.match(postText(p, cleared, 'youtube'), /Original clip: Jess & Biscuit/);
  const noVoice = { ...p, voice_id: null, render_log: '{"vo":false}' };
  assert.doesNotMatch(postText(noVoice, cleared, 'youtube'), /AI-generated/);
  assert.throws(() => postText({ ...p, caption_text: 'x ⚠️ REVIEW BEFORE APPROVING y' }, cleared, 'youtube'), /never reach a public caption/);
});

test('JsonStore round-trips candidates, patches, posts and weights', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toaster-'));
  const s = new JsonStore(path.join(dir, 'db.json'));
  const c = { id: 'A', source_platform: 'reddit', source_id: 'r1', source_url: 'https://reddit.com/r/x/comments/r1', title: 't', status: 'discovered', rights_status: 'unknown', updated_at: '', discovered_at: '' } as Candidate;
  await s.upsertCandidates([c]);
  await s.upsertCandidates([{ ...c, id: 'B', title: 'renamed' }]); // same source id -> update, keep id
  const all = await s.listCandidates();
  assert.equal(all.length, 1);
  assert.equal(all[0].id, 'A');
  assert.equal(all[0].title, 'renamed');
  await s.patchCandidate('A', { status: 'scored', final_score: 70 });
  assert.equal((await s.listCandidates({ status: ['scored'] })).length, 1);
  const w = await s.weights();
  assert.equal(w.length, 4);
  const s2 = new JsonStore(path.join(dir, 'db.json'));
  assert.equal((await s2.getCandidate('A'))?.final_score, 70);
});

test('parseJson tolerates code fences and prose', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('Sure! {"a":2} hope that helps'), { a: 2 });
});

test('isHallucination drops Whisper artefacts and keeps real speech', () => {
  const w = (n: number) => Array.from({ length: n }, (_, i) => ({ word: 'x', start: i * 0.4, end: i * 0.4 + 0.3 }));
  assert.equal(isHallucination('ぽんぽこ ぽんぽこ ぽんぽこ ぽんぽこ', w(4)), 'repetitive');
  assert.equal(isHallucination('これは本当に面白い犬の動画です', w(4)), 'non_latin_script', 'real non-Latin speech still reaches the language gate');
  assert.equal(isHallucination('Thanks for watching!', w(3)), 'stock_phrase');
  assert.equal(isHallucination('More videos available from our channel.', w(6)), 'stock_phrase');
  assert.equal(isHallucination('no no no no no no no no', w(8)), 'repetitive');
  assert.equal(isHallucination('Okay watch this, the dog is about to steal the pizza', w(10)), null);
});

test('parseRedditAtom extracts post id, author, permalink and v.redd.it media id from the public feed', async () => {
  const { parseRedditAtom } = await import('../src/steps/discover.js');
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><author><name>/u/someone</name></author>
<content type="html">&lt;a href="https://v.redd.it/abc123xyz"&gt;[link]&lt;/a&gt;</content><id>t3_1xhqbt0</id>
<link href="https://www.reddit.com/r/Unexpected/comments/1xhqbt0/either_way_counts/" /><published>2026-11-01T10:00:00+00:00</published>
<title>Either way counts &amp; more</title></entry><entry><title>Text post</title><link href="https://www.reddit.com/r/x/comments/zzz/t/" /><content type="html">no video</content></entry></feed>`;
  const e = parseRedditAtom(xml);
  assert.equal(e.length, 2);
  assert.equal(e[0].postId, '1xhqbt0');
  assert.equal(e[0].author, 'someone');
  assert.equal(e[0].mediaId, 'abc123xyz');
  assert.equal(e[0].title, 'Either way counts & more');
  assert.equal(e[1].mediaId, null);
});

test('parseRedditMpd picks the highest video rendition and audio from the DASH manifest', async () => {
  const { parseRedditMpd } = await import('../src/steps/media.js');
  const mpd = `<MPD><Period><AdaptationSet><Representation bandwidth="230432" height="390" width="220"><BaseURL>CMAF_220.mp4</BaseURL></Representation>
<Representation bandwidth="1712576" height="1280" width="720"><BaseURL>CMAF_720.mp4</BaseURL></Representation>
<Representation bandwidth="712576" height="638" width="360"><BaseURL>CMAF_360.mp4</BaseURL></Representation></AdaptationSet>
<AdaptationSet><Representation bandwidth="69121"><BaseURL>CMAF_AUDIO_64.mp4</BaseURL></Representation><Representation bandwidth="134591"><BaseURL>CMAF_AUDIO_128.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>`;
  const r = parseRedditMpd(mpd);
  assert.equal(r.video[0].file, 'CMAF_720.mp4');
  assert.equal(r.video[0].height, 1280);
  assert.equal(r.audio[0], 'CMAF_AUDIO_128.mp4');
});

test('youtube viral: a clip lands in the freshest window it qualifies for', () => {
  const all: ('today' | 'week' | 'month' | 'alltime')[] = ['today', 'week', 'month', 'alltime'];
  assert.equal(ytViralBucket(all, 10, 25_000), 'today');
  assert.equal(ytViralBucket(all, 10, 5_000), null);          // fresh but not viral yet; alltime needs 1M
  assert.equal(ytViralBucket(all, 5 * 24, 150_000), 'week');
  assert.equal(ytViralBucket(all, 20 * 24, 900_000), 'month');
  assert.equal(ytViralBucket(all, 200 * 24, 40_000_000), 'alltime');
  assert.equal(ytViralBucket(['alltime'], 10, 25_000), null);   // window not requested
  assert.equal(ytViralBucket(['week'], 5 * 24, 2_000_000), 'week');
  assert.equal(ytViralBucket(['today'], null, 2_000_000), null); // no upload date => cannot claim fresh
});

test('youtube viral: non-Latin titles are skipped, velocity is views per hour, counts format', () => {
  assert.ok(latinRatio('He Copied the Door Prank… Instant Karma 😂🚪 #shorts') > 0.9);
  assert.ok(latinRatio('ลำไยทำไมขายแพงกว่าคนอื่น #funny') < 0.6);
  assert.equal(latinRatio('😂😂 #1'), 1);
  const now = new Date('2026-11-04T12:00:00Z');
  assert.equal(viewsPerHour(240000, new Date('2026-11-03T12:00:00Z'), now), 10000);
  assert.equal(viewsPerHour(500, new Date('2026-11-04T11:59:00Z'), now), 500); // never divides by less than an hour
  assert.equal(viewsPerHour(null, now, now), null);
  assert.equal(fmtCount(23475026), '23M'); assert.equal(fmtCount(1_500_000), '1.5M'); assert.equal(fmtCount(2300), '2.3k'); assert.equal(fmtCount(42), '42');
});

test('yt-dlp args: node runtime registered for YouTube, default player clients unless overridden, cookies only when exported', () => {
  const yt = ytdlpCommonArgs(true, {});
  assert.ok(yt.includes('--js-runtimes') && yt[yt.indexOf('--js-runtimes') + 1].startsWith('node:'));
  assert.ok(!yt.some((a) => a.startsWith('youtube:player_client=')));
  assert.ok(yt.includes('youtubetab:approximate_date'));
  const pinned = ytdlpCommonArgs(true, { YTDLP_YOUTUBE_CLIENTS: 'android,web' });
  assert.ok(pinned.includes('youtube:player_client=android,web'));
  assert.deepEqual(ytdlpCommonArgs(false, {}), []);
  assert.deepEqual(ytdlpCommonArgs(true, { YTDLP_JS_RUNTIME: 'none' }).filter((a) => a === '--js-runtimes'), []);
});

test('youtube viral: Data API items map onto the yt-dlp field names; GitHub runners need cookies', () => {
  const m = ytMetaFromApi({ id: 'abc', snippet: { title: 'T', description: 'D', channelTitle: 'Chan', channelId: 'UC1', publishedAt: '2026-10-20T10:00:00Z' },
    statistics: { viewCount: '1200000', likeCount: '50000', commentCount: '300' }, contentDetails: { duration: 'PT27S', contentRating: {} }, status: { license: 'youtube' } });
  assert.equal(m.duration, 27); assert.equal(m.view_count, 1200000); assert.equal(m.channel_url, 'https://www.youtube.com/channel/UC1'); assert.equal(m.license, 'youtube'); assert.equal(m.age_limit, 0);
  assert.equal(new Date(Number(m.timestamp) * 1000).toISOString(), '2026-10-20T10:00:00.000Z');
  const cc = ytMetaFromApi({ id: 'x', snippet: { title: 'T', channelTitle: 'C', channelId: 'U', publishedAt: '2026-01-01T00:00:00Z' }, statistics: {}, contentDetails: { duration: 'PT1M2S', contentRating: { ytRating: 'ytAgeRestricted' } }, status: { license: 'creativeCommon' } });
  assert.equal(cc.duration, 62); assert.match(String(cc.license), /Creative Commons/); assert.equal(cc.age_limit, 18);
  assert.equal(youtubeFetchGuard({ ytdlpCookiesB64: undefined }, { GITHUB_ACTIONS: 'true' }).blocked, true);
  assert.equal(youtubeFetchGuard({ ytdlpCookiesB64: 'abc' }, { GITHUB_ACTIONS: 'true' }).blocked, false);
  assert.equal(youtubeFetchGuard({ ytdlpCookiesB64: undefined }, { GITHUB_ACTIONS: 'true', YTDLP_ASSUME_FETCHABLE: 'true' }).blocked, false);
  assert.equal(youtubeFetchGuard({ ytdlpCookiesB64: undefined }, {}).blocked, false);
});

test('scoring: feeds without real stats are judged by the LLM rubric alone', () => {
  assert.equal(statsKnown({ views: null, comments: null, shares: null }), false);  // Reddit RSS (rank proxy in likes)
  assert.equal(statsKnown({ views: 1200, comments: null, shares: null }), true);
  assert.equal(statsKnown({ views: null, comments: 3, shares: null }), true);
});

test('PG: profanity is masked in captions and silenced in the source audio; brand watermarks are never credited', () => {
  assert.equal(maskProfanity('fucked'), 'f****d');
  assert.equal(maskProfanity('Shit!'), 'S**t!');
  assert.equal(maskProfanity('assistant'), 'assistant');   // no false positives on substrings
  assert.equal(maskProfanity('dog'), 'dog');
  assert.deepEqual(muteWindows([{ word: 'he', start: 1, end: 1.2 }, { word: 'fucked', start: 1.3, end: 1.7 }]), [{ from: 1.25, to: 1.75 }]);
  assert.equal(isCreatorHandle('blink', 'other'), false);
  assert.equal(isCreatorHandle('great_dane_whispers', 'instagram'), true);
  assert.equal(isCreatorHandle('gopro', 'instagram'), false);
  assert.equal(isCreatorHandle('someone', 'other'), false);  // device/app overlay, not a social watermark
});

test('produceUntil: 720p-class sources held in the first pass stay eligible, interrupted runs are recovered', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toaster-held-'));
  const store = new JsonStore(path.join(dir, 'db.json'));
  const base = { source_platform: 'reddit', source_url: 'https://www.reddit.com/r/funny/comments/a/x/', title: 't', rights_status: 'transformation_review', rights_basis: null, copyright_risk: 'low', final_score: 70, discovered_at: '', updated_at: '' } as Partial<Candidate>;
  await store.upsertCandidates([{ ...base, id: 'A', source_id: 'a', status: 'producing' } as Candidate]);
  const { produceUntil } = await import('../src/steps/produce.js');
  // target 0: nothing is rendered, but the stale 'producing' row must come back as 'scored'
  await produceUntil({ workDir: dir, transformationReview: true, maxCopyrightRisk: 'medium' } as never, store, 0);
  assert.equal((await store.getCandidate('A'))!.status, 'scored');
});

test('copy validate repairs length and sentence count instead of falling back to generic copy', () => {
  const r = validate({ headline: 'THIS HEADLINE IS WAY TOO LONG FOR THE TOP OF A SHORT AND KEEPS GOING ON', commentary: 'That cat just launched itself into the toy like a stunt double. Then it looked at me. Twice!', caption: 'c', hashtags: ['funny'] } as never)!;
  assert.ok(r.headline.length <= 60 && !/\s$/.test(r.headline));
  assert.equal(r.commentary, 'That cat just launched itself into the toy like a stunt double.');
  assert.equal(validate({ headline: 'X', commentary: '', caption: '', hashtags: [] } as never), null);
});

test('worker URL falls back to config/worker-url.txt written by the deploy workflow', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toaster-root-'));
  assert.equal(deployedWorkerUrl(root), undefined);
  fs.mkdirSync(path.join(root, 'config'));
  fs.writeFileSync(path.join(root, 'config', 'worker-url.txt'), 'https://toaster-api.someone.workers.dev\n');
  assert.equal(deployedWorkerUrl(root), 'https://toaster-api.someone.workers.dev');
  fs.writeFileSync(path.join(root, 'config', 'worker-url.txt'), 'javascript:alert(1)');
  assert.equal(deployedWorkerUrl(root), undefined);
});

test('Whisper hallucinations in other languages are not treated as foreign dialogue', () => {
  const w = (n: number) => Array.from({ length: n }, (_, i) => ({ word: 'x', start: i, end: i + 0.5 }));
  assert.equal(isHallucination('Subtítulos por la comunidad de Amara.org', w(6)), 'stock_phrase');
  assert.equal(isHallucination('清單 抖音 抖音', w(3)), 'stock_phrase');
  assert.equal(isHallucination('Untertitel im Auftrag des ZDF', w(5)), 'stock_phrase');
});

test('buildAss word mode: one event per spoken word, only that word in the accent colour', () => {
  const words = [{ word: 'he', start: 0, end: 0.3 }, { word: 'thinks', start: 0.35, end: 0.7 }, { word: 'leaves', start: 0.75, end: 1.1 }, { word: 'are', start: 2, end: 2.2 }];
  const ass = buildAss(words, { fontName: 'Inter Display Black', fontSize: 76, marginV: 560, primary: assColor('#FFB300'), secondary: assColor('#FFFFFF'), outline: assColor('#000000'), playResX: 1080, playResY: 1920, highlight: 'word', activeScale: 1.12, outlineWidth: 7 });
  const ev = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.equal(ev.length, 4, 'one event per word');
  assert.match(ev[1], /HE \{\\c&H0000B3FF&?\\fscx112\\fscy112\}THINKS\{/i, 'second word is highlighted while the phrase stays');
  assert.ok(!/\\kf/.test(ass), 'no karaoke sweep in word mode');
  assert.match(ass, /Style: Toast,Inter Display Black,76,.*,1,7,3,2,60,60,560,1/);
});

test('strict hook rules reject generic AI openers; default validation is unchanged', () => {
  const r = { headline: 'He thinks the leaves are soft', commentary: 'That leaf pile has a body count now.', caption: 'Watch as this pup dives into the leaves!', hashtags: ['funny'] };
  assert.ok(validate(r), 'the validator alone does not apply the hook rule');
  assert.equal(validate(r, { strictHooks: true }), null, 'strict mode rejects "Watch as"');
  assert.ok(validate({ ...r, caption: 'He committed to the leap. The leaves did not.' }, { strictHooks: true }));
  assert.equal(validate({ ...r, headline: "You won't believe this dog" }, { strictHooks: true }), null);
});

test('template variants: clean presentation is the default; classic stays available', () => {
  const root = path.resolve(import.meta.dirname, '..', '..', '..');
  const cfg = { templateDir: path.join(root, 'template'), assetsDir: path.join(root, 'assets') } as unknown as Parameters<typeof loadTemplate>[0];
  const live = loadTemplate(cfg, 'classic');
  assert.equal(live.clip.fill, undefined, 'classic keeps the brand burst background');
  assert.equal(live.font, 'fonts/Bangers-Regular.ttf');
  const clean = loadTemplate(cfg, null);
  assert.equal(clean.clip.fill, 'blur');
  assert.equal(clean.captions.highlight, 'word');
  assert.ok(fs.existsSync(path.join(cfg.templateDir, clean.font)), 'clean font is vendored in the repo');
  assert.ok(clean.mascot.width < live.mascot.width && (clean.watermark.wordmarkWidth ?? 0) < (live.watermark.wordmarkWidth ?? 330));
  assert.ok(clean.border!.enabled && clean.border!.px < live.border!.px, 'border kept, thinner');
});

test('strict hook rules are on by default and off only for the classic template or COPY_STRICT_HOOKS=false', () => {
  const save = { v: process.env.TEMPLATE_VARIANT, h: process.env.COPY_STRICT_HOOKS };
  delete process.env.TEMPLATE_VARIANT; delete process.env.COPY_STRICT_HOOKS;
  assert.equal(strictHooksOn(), true);
  process.env.TEMPLATE_VARIANT = 'classic'; assert.equal(strictHooksOn(), false);
  delete process.env.TEMPLATE_VARIANT; process.env.COPY_STRICT_HOOKS = 'false'; assert.equal(strictHooksOn(), false);
  if (save.v === undefined) delete process.env.TEMPLATE_VARIANT; else process.env.TEMPLATE_VARIANT = save.v;
  if (save.h === undefined) delete process.env.COPY_STRICT_HOOKS; else process.env.COPY_STRICT_HOOKS = save.h;
});

test('deep dive 2026-11-12: label headlines and narrating commentary are rejected under the hook rules', () => {
  const ok = { headline: "THE TOY WASN'T READY FOR THIS", commentary: "I've burned toast with more commitment than that jump.", caption: 'He committed. The pumpkin did not.', hashtags: ['funny'] };
  assert.ok(validate(ok, { strictHooks: true }));
  for (const h of ['LLAMA ZOOMIES IN ACTION!', 'CUTE PUPPY ALERT!', 'KIDS SHOWING RESPECT? YES, PLEASE!', 'DOGGO TREAT TIME!', 'WATER BOTTLE MAYHEM!']) {
    assert.ok(LABEL_HEADLINE.test(h), h);
    assert.equal(validate({ ...ok, headline: h }, { strictHooks: true }), null, h);
  }
  for (const h of ['KITTEN SHUTTING DOWN IN 3... 2... 1...', 'HE THINKS THE LEAVES ARE SOFT', 'NOBODY TOLD THE CAT ABOUT GRAVITY']) assert.ok(!LABEL_HEADLINE.test(h), h);
  for (const c of ['Look at those fluffy speedsters go!', 'This little guy is really trying to break free!', 'Check out this pup!']) {
    assert.ok(NARRATION_COMMENTARY.test(c), c);
    assert.equal(validate({ ...ok, commentary: c }, { strictHooks: true }), null, c);
  }
  assert.ok(validate({ ...ok, headline: 'LLAMA ZOOMIES IN ACTION!' }), 'the validator alone (classic template) is unchanged');
});

test('repairCaption never publishes a generic opener', () => {
  assert.equal(repairCaption('Watch this pup dive into the leaves! The leaves lost.', 'X'), 'The leaves lost.');
  assert.equal(repairCaption('Watch as first responders turn off their siren.', 'FIRST RESPONDERS MUTED THE SIREN FOR HER'), 'First responders muted the siren for her.');
  assert.equal(repairCaption('He committed. The pumpkin did not.', 'X'), 'He committed. The pumpkin did not.');
  assert.equal(repairCaption('Watch this kitten shut down.', 'KITTEN SHUTTING DOWN IN 3... 2... 1...'), 'Kitten shutting down in 3... 2... 1...');
});

test('toaster verdict: integer 1-10 with a 1-2 word label, otherwise no card', () => {
  assert.deepEqual(ratingOf({ rating: 9, rating_label: 'commitment' }), { rating: 9, rating_label: 'COMMITMENT' });
  assert.deepEqual(ratingOf({ rating: 7.6, rating_label: 'BAD DECISIONS!' }), { rating: 8, rating_label: 'BAD DECISIONS' });
  assert.deepEqual(ratingOf({ rating: 11, rating_label: 'CHAOS' }), {});
  assert.deepEqual(ratingOf({ rating: 5, rating_label: 'way too many words here' }), {});
  assert.deepEqual(ratingOf({ rating: undefined, rating_label: 'CHAOS' }), {});
  const v = validate({ headline: 'HE THINKS THE LEAVES ARE SOFT', commentary: 'Ten out of ten, would malfunction again.', caption: 'He committed.', hashtags: ['funny'], rating: 9, rating_label: 'airtime' });
  assert.equal(v?.rating, 9); assert.equal(v?.rating_label, 'AIRTIME');
});

test('musicSuspect: music notes, [Music] tags or a repetitive sung chorus mean a song is in the source', () => {
  assert.equal(musicSuspect({ text: '\u266A \u266A \u266A', discarded: 'no_letters', wordCount: 0 }), 'music_notes');
  assert.equal(musicSuspect({ text: '[Music]', discarded: 'stock_phrase', wordCount: 0 }), 'music_tag');
  assert.equal(musicSuspect({ text: "don't stay awake for too long don't go to bed don't stay awake for too long don't go to bed", discarded: 'repetitive', wordCount: 0 }), 'repetitive_lyrics');
  assert.equal(musicSuspect({ text: 'oh my god he actually jumped into the pool', discarded: null, wordCount: 9 }), null);
  assert.equal(musicSuspect(null), null);
});

test('leadInTrim: trims a still, quiet opening; never cuts setup, motion-from-frame-0 or short clips', () => {
  const frames = (fn: (t: number) => number, dur = 20) => Array.from({ length: dur * 30 }, (_, i) => ({ t: i / 30, score: fn(i / 30) }));
  const audio = (fn: (t: number) => number, dur = 20) => Array.from({ length: dur * 10 }, (_, i) => ({ t: i / 10, db: fn(i / 10) }));
  const base = { duration: 20, loudnessDb: -25, peak: { t: 12, method: 'x' } };
  // 2 s still + silent, then motion and sound -> trim to ~0.5 s before the motion (window looks ahead)
  const still = leadInTrim({ ...base, sceneScores: frames((t) => (t < 2 ? 0.001 : 0.03)), audioRms: audio((t) => (t < 2 ? -70 : -22)) });
  assert.ok(still > 1.2 && still < 2, String(still));
  // motion from the first frame -> no trim
  assert.equal(leadInTrim({ ...base, sceneScores: frames(() => 0.03), audioRms: audio((t) => (t < 2 ? -70 : -22)) }), 0);
  // talking from the start (setup dialogue) -> no trim
  assert.equal(leadInTrim({ ...base, sceneScores: frames((t) => (t < 2 ? 0.001 : 0.03)), audioRms: audio(() => -24) }), 0);
  // long dead opening is capped at 3 s
  assert.ok(leadInTrim({ ...base, sceneScores: frames((t) => (t < 6 ? 0.001 : 0.03)), audioRms: audio((t) => (t < 6 ? -70 : -22)) }) <= 3);
  // an early peak keeps 1 s before it: peak at 1.5 s -> at most 0.5 s, under the minimum -> 0
  assert.equal(leadInTrim({ ...base, peak: { t: 1.5, method: 'x' }, sceneScores: frames((t) => (t < 2 ? 0.001 : 0.03)), audioRms: audio((t) => (t < 2 ? -70 : -22)) }), 0);
  // short clip keeps at least 6 s
  assert.equal(leadInTrim({ ...base, duration: 6.5, peak: null, sceneScores: frames((t) => (t < 2 ? 0.001 : 0.03), 7), audioRms: audio((t) => (t < 2 ? -70 : -22), 7) }), 0);
});

test('caption ends with the toaster rating and a rotating question (no like/follow bait)', () => {
  const c = { headline: 'HE THINKS THE LEAVES ARE SOFT', commentary: 'x', caption: 'He committed. The leaves did not', hashtags: ['funny'], rating: 9, rating_label: 'COMMITMENT' };
  const out = withRatingQuestion(c);
  assert.match(out.caption, /^He committed\. The leaves did not\. Toaster rating: 9\/10 commitment\. /);
  assert.ok(RATING_QUESTIONS.some((q) => out.caption.endsWith(q)));
  assert.ok(!/\b(like|follow|subscribe)\b/i.test(RATING_QUESTIONS.join(' ')));
  assert.equal(withRatingQuestion(out).caption, out.caption, 'idempotent');
  assert.equal(withRatingQuestion({ ...c, rating: undefined }).caption, c.caption, 'no rating, no question');
  const qs = new Set(['A', 'B HEADLINE', 'CAT VS GRAVITY', 'DOG DOES A THING', 'X Y Z'].map((h) => withRatingQuestion({ ...c, headline: h }).caption.split('. ').pop()));
  assert.ok(qs.size > 1, 'wording rotates');
});

test('generic copy filter also catches "watch the chaos unfold" and "just look at"', () => {
  const ok = { headline: "THE TOY WASN'T READY FOR THIS", commentary: "I've burned toast with more commitment than that jump.", caption: 'He committed.', hashtags: ['funny'] };
  assert.equal(validate({ ...ok, caption: 'When your plan meets reality! Watch the chaos unfold.' }, { strictHooks: true }), null);
  assert.equal(validate({ ...ok, caption: 'Just look at this little cutie!' }, { strictHooks: true }), null);

  assert.equal(validate({ ...ok, caption: 'Watch these chickens lose their minds over a food dispenser!' }, { strictHooks: true }), null);
  assert.equal(validate({ ...ok, caption: 'Watch those two go at it.' }, { strictHooks: true }), null);
  assert.equal(repairCaption('Watch these performers dive in. Total chaos on stage!', 'DUMB WAYS TO DIE'), 'Total chaos on stage!');
});

test('voice trial: the toaster speaks only when the model chose a voice and nobody talks at the start', async () => {
  const { resolveCommentaryMode } = await import('../src/steps/produce.js');
  const quiet = [{ start: 6.2 }, { start: 6.5 }, { start: 7 }];
  const laterDialogue = [8, 8.4, 8.9, 9.3, 9.8, 10.2, 10.6].map((start) => ({ start }));
  const talky = [{ start: 0.4 }, { start: 0.8 }, { start: 1.3 }, { start: 2 }];
  assert.equal(resolveCommentaryMode('voice', 'outro_voice', null), 'outro_voice');
  assert.equal(resolveCommentaryMode('voice', 'outro_voice', quiet), 'outro_voice');
  assert.equal(resolveCommentaryMode('voice', 'outro_voice', talky), 'text_only', 'never talks over people');
  assert.equal(resolveCommentaryMode('voice', 'outro_voice', laterDialogue), 'text_only', 'dialogue later in the clip also keeps the line as text (caption accuracy)');
  assert.equal(resolveCommentaryMode('voice', 'none', null), 'text_only', 'the on-screen line always stays');
  assert.equal(resolveCommentaryMode('voice', 'text_only', null), 'text_only');
  assert.equal(resolveCommentaryMode('text_only', 'outro_voice', null), 'text_only', 'COMMENTARY_MODE=text_only switches the trial off');
  assert.equal(resolveCommentaryMode('never', 'outro_voice', null), 'none');
});

test('the toaster voice is pinned, never auto-picked from the shared account', async () => {
  const { loadConfig, TOASTER_VOICE_ID } = await import('../src/config.js');
  const prev = process.env.ELEVENLABS_VOICE_ID; delete process.env.ELEVENLABS_VOICE_ID;
  try { assert.equal(loadConfig().elevenVoiceId, TOASTER_VOICE_ID); } finally { if (prev !== undefined) process.env.ELEVENLABS_VOICE_ID = prev; }
});

test('funny narration: lazy or unclean spoken lines are never used; the spoken verdict matches the card', async () => {
  const { spokenLine, spokenVerdict, LAZY_JOKE } = await import('../src/steps/copy.js');
  assert.equal(spokenLine('My crumb tray is braver than that dog.', 100), 'My crumb tray is braver than that dog.');
  assert.equal(spokenLine("This dog thinks it's a ninja, but it's just a thief!", 100), null);
  assert.equal(spokenLine('Who needs a gym? Not this cat.', 100), null);
  assert.equal(spokenLine('Talk about commitment.', 100), null);
  assert.equal(spokenLine('That bowl is the real MVP.', 100), null);
  assert.equal(spokenLine('What the freaking heck, buddy.', 100), null);
  assert.equal(spokenLine('This is shit.', 100), null);
  assert.equal(spokenLine('That jump was a damn crime.', 100), null);
  assert.equal(spokenLine('What a jackass move, buddy.', 100), null);
  assert.equal(spokenLine('Hello there, shell collector.', 100), 'Hello there, shell collector.', 'no false positives inside ordinary words');
  assert.equal(spokenLine('As a toaster, I respect anyone who commits to a bad idea at full heat', 100), 'As a toaster, I respect anyone who commits to a bad idea at full heat.');
  assert.equal(spokenLine('x'.repeat(120), 100), null, 'too long to say in the window');
  assert.ok(LAZY_JOKE.test('living its best life'));
  assert.equal(spokenVerdict({ rating: 7, verdict_quip: 'That dog owes me rent.' }), 'Seven out of ten. That dog owes me rent.');
  assert.equal(spokenVerdict({ rating: 7 }), null);
  const v = validate({ headline: "THE TOY WASN'T READY FOR THIS", commentary: 'I have burned toast with more grace than this.', caption: 'He committed.', hashtags: ['funny'], rating: 8, rating_label: 'CHAOS', verdict_quip: 'Who needs a couch?', commentary_options: ['Talk about drama.', 'As a toaster, I respect that jump.'] } as never, { strictHooks: true });
  assert.equal(v?.verdict_quip, undefined, 'lazy quip dropped, so no spoken verdict');
  assert.deepEqual(v?.commentary_options, ['As a toaster, I respect that jump.']);
  assert.equal(validate({ headline: 'THE TOY WAS NOT READY', commentary: 'That was some bullshit jump.', caption: 'x', hashtags: ['funny'] } as never), null, 'no profanity in a spoken line');
});

test('the spoken score always matches the card: a score inside the quip is removed', async () => {
  const { stripScore } = await import('../src/steps/copy.js');
  const { isReasoningModel } = await import('../src/llm.js');
  assert.equal(stripScore('Six out of ten. That splash needs its own ZIP code.'), 'That splash needs its own ZIP code.');
  assert.equal(stripScore('Eight out of ten! That box needs a sign.'), 'That box needs a sign.');
  assert.equal(stripScore('7/10, would nap again.'), 'would nap again.');
  assert.equal(stripScore('That cat earned a 9/10 nap.'), undefined, 'a number left inside the joke is dropped, not spoken twice');
  assert.equal(stripScore('That dog owes me rent.'), 'That dog owes me rent.');
  assert.ok(isReasoningModel('gpt-5.5') && !isReasoningModel('gpt-4o-mini'));
});

test('a good draft is rescued instead of re-asked: generic caption repaired, narrating line swapped for a drafted alternative', async () => {
  const { rescue } = await import('../src/steps/copy.js');
  const r = rescue({ headline: 'DIRTY DOGGY DELICACIES', commentary: 'These dogs are on the gourmet dirt diet.', caption: 'Dirt is on the menu. Watch these pups go to town!', hashtags: ['funny'], commentary_options: ['Talk about taste.', 'My crumb tray has a cleaner diet than these two.'] } as never);
  assert.equal(r.commentary, 'My crumb tray has a cleaner diet than these two.');
  assert.equal(r.caption, 'Dirt is on the menu.');
  assert.ok(validate(r, { strictHooks: true }));
});

test('shorter clips first, and long clips with a late payoff are skipped', async () => {
  const { byLength, latePayoff } = await import('../src/steps/produce.js');
  const order = byLength([{ id: 'a', duration_sec: 55 }, { id: 'b', duration_sec: null }, { id: 'c', duration_sec: 12 }, { id: 'd', duration_sec: 30 }, { id: 'e', duration_sec: 20 }] as never[]) as { id: string }[];
  assert.deepEqual(order.map((x) => x.id), ['c', 'e', 'b', 'd', 'a']);
  assert.equal(latePayoff(45, 22), 'payoff too late for a Short (peak at 22.0 s of 45 s)');
  assert.equal(latePayoff(45, 9), null, 'early payoff in a long clip is fine');
  assert.equal(latePayoff(25, 20), null, 'short clips are never skipped for this');
  assert.equal(latePayoff(45, null), null, 'no detected peak: no guess');
});
