# Playtest log: 16 December 2026

Played in headless Chromium with real key presses. The "player" read the HUD and the blue
power hint, then pressed Space with human-ish timing error (power about ±3%, snap about ±5%).
Clock set to Pacific/Auckland. Also checked with Node scripts over 182 generated holes
(days −6 to 84) and 2,400 simulated rounds.

## What was played

| Run | Result |
| --- | --- |
| First visit: title, how-to-play, menu, ranked round, Day #2 | E, then −1 on a replay of the flow |
| Ranked, 7 days in a row (16–22 Dec) | −2, −1, +5, +2, +1, E, +1. Streak reached 7, weekly card filled in |
| Ranked, quit mid-hole and reload the page | "Resume your ranked round" picked up at the right shot |
| Pause mid-swing (Esc), wait, resume | Meter held still while paused and carried on afterwards |
| Practice: today's holes again, restart hole, yesterday, archive back 3 days, random day | All loaded the right holes |
| The Back 18 (18 holes, 68 shots, 69 = −3), then its FL18 challenge code | Code round-tripped into a challenge round |
| Stats screen | Streak, best, average and weekly totals matched the rounds |
| Browser replays sent through `server/src/verify.js` | Server score matched the game's |

No console errors in any run.

## Fixed

1. **The driver flew 45 yards past its label.** The HUD said "Driver 235 yd carry", but off the
   tee it carried 280 and finished near 330, because the driver was calibrated with the 10%
   off-the-deck penalty applied. Short par 4s were a drive and a flick. It is now calibrated off the
   tee: 235 carry, about 280 with roll. **Physics change.**
2. **Wind hardly moved a drive.** A 14 mph crosswind moved a drive 9 yards and a sand wedge 15, the
   wrong way round. Each club now has a wind factor: at 14 mph a drive drifts about 17 yards, a 7 iron
   12, a sand wedge 8. Headwinds now cost a drive about 11 yards. **Physics change.**
3. **Monday's par 4 was too easy and its check was wasted.** The 2nd Monday hole failed the bot
   check on all 8 re-rolls (bot average 3.3 on a par 4), and the game then kept the 8th candidate,
   whatever it was like. Par 4s now start at 335 yards, and when nothing passes, the candidate closest to
   the target band is kept. Holes that fail every re-roll fell from 5 to 4 in 182, and all of those
   are near misses (bot average 3.6 on an easy Monday par 4). **Hole generation change.**
4. **Stuck in the trees.** After a drive pushed deep into the trees, the game kept picking a 5 iron
   aimed at the pin through the forest. Low shots through trees stop after 15 yards, so the ball crept
   forward 15 yards a shot and the hole ended in a pick-up (8 shots in the trees). Now, in the trees,
   the game aims at the shortest way back out (leaning toward the hole), picks a 9 iron hit hard when
   the trees are deep or a wedge punch near the edge, and the power hint matches. The same push now
   costs one or two shots. (Interface only.)
5. **Putts from the fringe came up 1.5 yards short.** The fringe slows the ball about 2.7 times as
   much as the green, but the power hint and the meter's scale ignored it. Both now count the
   fringe along the line. Tested on 14 fringe putts: all short before, all holed after on a flat
   green. (Interface only.)
6. **Challenge codes could preview future holes.** A hand-made FL18 code with a later start day
   let you practise holes days ahead, including today's before your ranked round. Codes that
   reach past today, or include today before you've played, are now refused with a message.
7. **"0 yd to go".** Distances under 5 yards now show one decimal ("0.7 yd").
8. **"Flat, strong break left to right"** now reads "Level, strong break…".
9. **The menu flyover started inside the trees** behind the tee, so big tree blobs filled the view.
   Trees right by the flyover camera are skipped. In play, a tree just behind the ball no longer
   hides the golfer.
10. **Pressing Space to skip the flyover could start a swing** if the flyover ended at that
    moment. Presses within 0.35 s of the flyover ending are ignored.
11. **Share card said "Top 100% vs bots"** for a bad round. Above the middle it now says "Beat N% of
    bots".

## Physics version: web-3 to web-4

Items 1 to 3 change shot results and hole layouts, so `PHYS_VERSION` is now `web-4`.

- Determinism: a fingerprint of 48 holes, their bot fields and 432 shots is identical in Node 22
  and Chromium.
- The server tests in `server/` (PR #3) pass 17 of 17 against this `core.js`, including the
  check that the server agrees with `web/tools/verify-replay.js`.
- A round played in the browser on web-4 verified on the server with the same score.
- **Deploy note:** ship the game and the server together. Every day's holes change with this
  version, so a player whose ranked round started on web-3 starts afresh on web-4, and a server on
  web-3 rejects web-4 rounds (422). Best done before launch, or when holes reset.

## Noticed, not changed

- Pre-launch archive days show the date twice ("Sat, Dec 12 / Sat, Dec 12 · par 9"), and Stats shows
  "Avg-1.0" with a hyphen instead of a minus sign. These are for the menus and UX pass.
- Short putts break a lot: a 2-yard putt on a strong slope can move half a yard. The info line reads
  the break, so this feels fair, but it is the main way strokes are lost on good days.
- A drive pushed 80 yards into the trees is still worse than out of bounds would be (two shots to get
  out). Making deep trees out of bounds would be a bigger rules change, so it's left as is.
- The bot field averages about level par on Monday to Thursday and +0.3 to +0.5 at the weekend. A
  human using the hint scored about the same.
