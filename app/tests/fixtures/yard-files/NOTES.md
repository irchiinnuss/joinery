# Yard Day — design notes

Decisions as of 2026-11-15. The Joinery project exists; see CLAUDE.md, ROADMAP.md and BACKLOG.md.

## Core idea
First-person, goofy-realistic yard cleanup for 1–4 players. Mow, trim, wash, fix and clean up overgrown yards. Every surface has a "% fixed" meter; every job ends with a before/after replay.

## Platform and modes
- PC on Steam; controller and Steam Deck supported.
- **Relaxed:** everything unlocked, no money, no timer.
- **Progression:** job board, pay, buy gear, cosmetics and lobby decor; 5 neighbourhoods unlock over time (starter suburb, leafy terraces, newer estate, old village, hillside villas).
- **Speedrun:** random preset yard, timed, solo Steam leaderboards only.
- Mid-job saving: yes.

## Co-op
- Up to 4 players, all in the same yard. Everything goes through Steam (friend invites, join in progress); no direct-IP LAN for now.
- No roles; anyone uses any tool.
- More players means faster, not bigger yards.
- Voice: proximity chat plus an "everyone" channel, each switchable.

## Jobs and scoring
- A job board lists yards by area and what each needs fixing. No van: you spawn straight at the yard.
- Score: percentage of things fixed.
- Scope for the first release: up to 5 hand-made yards plus a random yard generator, with a difficulty setting for size and how overgrown it is.

## The mess (what a yard can contain)
- **Grass:** normal, overgrown, weeds, bare patches to reseed, edges.
- **Hedges and bushes:** shape, trim, cut back.
- **Trees:** trim overgrown branches, cut down whole trees, grind stumps; ladders for high work.
- **Hard surfaces:** dirty walls, fences, patio, decking, paths, driveway.
- **Pool:** skim, scrub algae, simple chemistry (test strips; chlorine, pH up/down, algaecide).
- **Mud and debris:** leaves, twigs, litter, mud.
- **Broken things:** fence boards, gate, bench, shed door, pots, sprinkler heads. Hammer to fix, brush to paint; both fix automatically.
- **Garden beds:** weed, mulch, deadhead, plant.
- **Fire:** the flamethrower can set things alight by mistake; the hose or pressure washer puts it out, and burnt spots then need cleaning or fixing.

## Tools
- Never wear out; bought with money in progression.
- Mowers: push, gas push, ride-on, and a robot mower you steer by holding a remote.
- String trimmer with a switchable bladed head for small woody growth; a scythe.
- Hedge trimmer, pressure washer (nozzles), hose, leaf blower or rake, tree saw, stump grinder, ladder, hammer, paint brush, pool test kit and chemicals, flamethrower/weed burner.
- Tools snap to surfaces (point at the mess); physics is realistic.

## Hangout (lobby yard, available any time)
- The lobby yard is home base; decorate it with items bought in progression. No mini-games.
- **Grill:** eat too much and you're full and must rest on a chair.
- **Beers:** too many and you get dizzy and black out on the ground for a few seconds.
- **Smoking:** too much and you're dizzy and fatigued for a while.
- Burping and farting.
- A speaker with a mic: plays songs, and whoever holds the mic is heard through it. Songs are the user's MP3 files in `audio/songs/`, recorded with their real origin.

## Look, characters, comedy
- Goofy-realistic: believable textures and daylight, deliberately a bit janky (ragdoll, stiff animations, exaggerated reactions). Our own style, not a copy of any game.
- Daytime only: morning, midday, golden hour. No story.
- Humans only, with cosmetics: hat, beard, glasses, hair, body colour and shirt.
- Ragdoll: players can knock each other over, and get launched by mowers, hose blasts or slipping.

## Audio
- Ambience −22 LUFS; SFX loops −18 LUFS; one-shots peak-normalised to −3 dBFS.
- Menu: an ambient soundscape (birds, a distant lawnmower or chainsaw drone) made in SuperCollider; no menu music.

## Settings
- Graphics: presets Low / Medium / High / Ultra / Steam Deck plus individual options (render scale with FSR, texture quality, shadows, LOD bias, grass density and distance, view distance, anti-aliasing, SSAO, SSR, GI, FPS cap, vsync). Auto-detect picks a preset on first launch. Art keeps its authored quality; the presets scale it down for low-end PCs.
- Streamer mode: one switch turns off the crude jokes, the blackouts and the player music; each can also be toggled alone.
- Accessibility: no motion blur, hold/toggle options, colour-blind mess highlighting, subtitles, full remapping.

## Lessons from other lawn games (researched, not copied)
- Liked: good-looking grass, realistic sound, calm.
- Disliked: stuck on the ride-on, no push mower or trimmer, repetitive jobs, thin business layer, bugs and performance.
- For Yard Day: walk-behind tools, mixed tasks per yard, yards that vary, performance first (Steam Deck).
