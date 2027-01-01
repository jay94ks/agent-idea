---
name: sound-effects
title: Sound effects and playback verification
description: Design original sound effects, event routing, spatial cues and voice limits. 효과음, 공간 음향, 동시 재생, 중복·잔향 검사.
tags: [sound-effects, sfx, audio, spatial]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Sound effects and playback verification

## Tie audio to a decision

Choose a single source of truth for each cue. A collision and its animation callback can describe the same impact. Use a key containing round, event and source. Suppress repeats of that key while allowing different actors to be heard together. Clear queued callbacks and old generators when the round changes.

## Shape and place the effect

Define the short identifying attack, material-dependent body and environmental tail. Use original or authorized sounds. Seed variation for repeatable tests. Keep a warning recognizable at low levels. A UI confirm can be nonspatial. A world impact needs a defined listener, distance curve and occlusion policy. Compare front, behind, left, right and a moving listener with [3D playback controls](https://docs.godotengine.org/en/stable/classes/class_audiostreamplayer3d.html).

## Budget and listen

Set per-event and global voice caps. Prefer essential warnings over repeated decoration. Check whether stealing a voice cuts a tail audibly. Route effects, music, dialogue and UI separately. Inspect combined bus peaks and mute behavior using [audio buses](https://docs.godotengine.org/en/stable/tutorials/audio/audio_buses.html). Confirm channel count, sample rate, duration, clipping and the intended sound with a listening pass. Measure event-to-audio offset separately from file duration. Keep captions or a visual equivalent for critical cues.

Compare one source, two simultaneous sources, dense repetition and reset. Record requested events, selected voices, actually started voices and heard results independently.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
