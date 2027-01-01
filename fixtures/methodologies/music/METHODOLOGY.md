---
name: music
title: Original music direction and interactive playback
description: Plan original cues, musical structure, looping and state transitions. 음악 기획, 박자, 루프와 전환, 청취 검수.
tags: [music, timing, interactive-audio, production]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Original music direction and interactive playback

## Define musical function

Describe pacing, instrumentation, register, density, silence and the desired change in tension. Keep creative work original. Use references for broad descriptive qualities. Avoid reconstructing existing hooks, melodies, arrangements or recordings. For edits, document the supplied material and permitted scope. Keep unapproved media out of delivery.

## Map a clock to the arrangement

Name the tempo unit. For a quarter-note pulse in 4/4, seconds per bar equal four times 60 divided by BPM. In compound meter the beat may group subdivisions differently. See [Open Music Theory on meter](https://viva.pressbooks.pub/openmusictheory/chapter/simple-meter-and-time-signatures/). Calculate sample positions from absolute time and round once per boundary. Include pickup, codec delay, decay and tail policy. Keep compatible layers aligned at a common origin.

## Define transitions and verify

For each pair of states specify trigger, earliest valid boundary, maximum response delay, transition length and who owns playback. [Godot's interactive audio model](https://docs.godotengine.org/en/stable/classes/class_audiostreaminteractive.html) illustrates clip and transition tables. A critical warning can play immediately on its own bus even while a musical transition waits for the next bar.

Inspect the rendered loop across repeated seams, stem changes and abrupt interruption. Check phase, clicks, tails and the combined mix under dialogue. Record sample rate, channels, loudness measurement method, peak headroom, speaker or headphone check and game build. An expected sample count does not establish a seamless loop. Treat missing audio tools as a production limitation and deliver the brief without claiming a render.

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
