# Deep-dive change log (measure each change in later dives)

| Date | Change | Why | Measure | Result |
|---|---|---|---|---|
| 2026-11-08 | Clean template (B) + strict hook rules | owner "Adopt B" | TikTok avg watch / % watched, clean vs classic | 2026-11-23 (n=32 vs 11): median views 144 vs 52, avg watch 7.8 s vs 4.6 s, 38% vs 18% watched — better |
| 2026-11-12 | Ban label headlines + narrating commentary; repair generic captions | dive 2026-11-12 | headline style vs avg watch; YouTube views | pending (videos produced from 2026-11-13) |
| 2026-11-12 | Toaster verdict end card ("TOASTER RATING 9/10 COMMITMENT") on every clip >= 6 s, last 2.2 s, no extra length | owner-approved proposal; YouTube 2026-10-01 originality guidance; comment/loop hook | YouTube views, TikTok comments per 1k, % watched | 2026-11-30 (n=19 vs 28): median views 228 vs 182, 42% vs 37% watched; likes/1k 64 vs 78; comments too rare to read |
| 2026-11-13 | Mute songs detected from Whisper signals | Content ID claim (SME) on a dog clip | new Content ID claims | pending |
| 2026-11-16 | Dead lead-in trim (still + quiet opening, max 3 s) | owner priority: swipe rate | TikTok avg watch and % watched on trimmed clips | pending (videos produced from 2026-11-16) |
| 2026-11-16 | Song-driven clips are skipped instead of muted | a muted song clip rendered as a 58 s silent video | no silent renders; no new Content ID claims | pending |
| 2026-11-19 | Preflight Reddit check is a warning (3 feeds) | three daily runs blocked by one 404 feed | no blocked runs | 2026-12-03: no run blocked by Reddit since the change |
| 2026-11-19 | Caption ends with the toaster rating + rotating question | comments ~0; research (impression) | comments per 1k views | 2026-12-07: 17 TikTok posts, 0 comments (vs 2 in 24 before) — no effect; kept (harmless) |
| 2026-11-23 | Retrying ffmpeg/yt-dlp install in production workflows | two runs lost to a hung apt-get | no install timeouts | 2026-11-26: 4 runs, 0 install failures |
| 2026-11-26 | Season filter + broadcast filter (championships, licensed wildlife) | Halloween clips and broadcast/wildlife footage in the queue | no out-of-season or broadcast clips queued | pending |
| 2026-12-03 | Generic-opener filter also catches "Watch these/those …" | queued captions still opened "Watch these chickens…", "Watch these performers…" | share of captions opening with a narrating "Watch …" | pending (videos produced from 2026-12-03) |
| 2026-12-03 | 30-day voice trial: the toaster speaks its opening line (pinned voice "Callum"; text when people talk in the first 5 s) | owner: no growth on any platform; final format test before quitting | TikTok median views and share of posts >1,000 views, voiced vs earlier | pending (first voiced posts ~Dec 14; owner bar (supersedes): >= 5 posts published Dec 4–31 reach 1,000 views by Dec 31; verdict at the Dec 31 dive) |
| 2026-12-03 | Funny narration: 5 drafted lines from different comic angles, a comedy-editor pass (gpt-5.5) and a spoken verdict quip over the rating card; stricter spoken-profanity and lazy-joke filters | owner: funny, not generic, nothing that risks strikes | same as the voice trial (TikTok median views, share >1,000) plus comments per 1k | pending (first posts ~Dec 14) |
| 2026-12-07 | Voice only on clips without dialogue (< 6 words and <= 2 in the first 5 s) | 4 of 14 renders in the first narrated run failed QC caption accuracy (0–17 %) | share of voiced renders rejected by caption accuracy (target 0) | pending |
| 2026-12-07 | 3 PM CT slot → 9 PM CT from Dec 17 (11 AM / 7 PM / 9 PM) | owner-approved; 3 PM median 74 TikTok views vs 208 / 330 (n = 13–14 each) | median views per slot after Dec 17 | pending |
| 2026-12-07 | Shorter clips first (≤ 25 s, then ≤ 40 s); skip clips > 30 s whose payoff peak is after 15 s | owner-approved; competitors' medians 12–21 s; our average watch 5–8 s | median published duration, average watch, % watched | pending (videos produced from Dec 8) |
