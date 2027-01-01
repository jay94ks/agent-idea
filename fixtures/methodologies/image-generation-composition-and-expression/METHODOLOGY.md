---
name: image-generation-composition-and-expression
title: Image Generation Composition & Visual Expression
description: Structure image-generation prompts with intentional framing, lens/perspective, visual hierarchy, lighting mood, color harmony, expressive pose/storytelling, and negative constraints.
tags: [image-generation, composition, prompt-design, lighting, art-direction]
recommendedRoles: [conversation, coordinator, executor, reviewer]
---

# Image Generation Composition & Visual Expression

Use this methodology whenever generating illustrations, game characters, UI backgrounds, product visuals, or concept art via `builtin.image_generation` (paired with `skill.imagegen`).

## Phase 1 — Analysis & Intent
1. Clarify **purpose & target slot**: hero banner (`16:9`/`1536x1024`), character portrait (`3:4`/`1024x1536`), square icon/card (`1024x1024`), or transparent-style sprite/asset with clean silhouette.
2. Identify the **single focal story** in one sentence (who/what, action/emotion, setting, mood).

## Phase 2 — Prompt Decomposition (Layered Blueprint)
Assemble prompts in crisp visual order rather than keyword soup using [Prompt Blueprint Schema](./files/prompt-blueprint-schema.json):
1. **Framing & Shot Type** (extreme close-up, bust portrait, medium three-quarter, wide establishing shot, isometric).
2. **Composition & Eye Flow** — see [Composition & Camera Patterns](./examples/composition-and-camera-patterns.md).
3. **Subject, Pose & Expression** (specific gaze direction, hand/shoulder gesture, micro-expression, silhouette props).
4. **Environment & Depth Planes** (foreground framing element, crisp midground subject, softer background atmosphere).
5. **Lighting, Palette & Medium** — see [Lighting, Mood & Style Prompts](./examples/lighting-mood-and-style-prompts.md).
6. **Clean Constraints / Exclusions** (no extra text/watermarks, clean negative space for UI overlay, consistent line weight).

## Phase 3 — Phased Generation & Iteration

For a playable RPG, define one visual language for portrait, environment and real-time materials. Establish a shared light direction and costume motifs. Give each character a distinct silhouette. Place bright environmental detail outside the interaction zone. Review the artwork in its actual crop with a busy board, flags, numbers and touch controls visible. Compare the original, generated file and integrated screenshot. Preserve readable live text and record any missing visual review.
1. Generate a **composition exploration** first verifying framing, negative space, and silhouette readability.
2. Refine **one axis per iteration** (e.g., pose/expression → lighting warmth → micro-detail/texture), keeping unchanged constraints explicit.
3. For character sets or multi-state assets (idle/win/lose), lock shared anchor descriptors (hair hue, eye shape, outfit trim, line thickness, background tone).

## Phase 4 — Verification & Pitfalls
- Inspect actual output pixels/preview: check cropped heads/hands, muddy focal contrast, unreadable UI overlay regions, inconsistent anatomy, and accidental embedded text.
- Inspect transparent portraits over dark and light backgrounds. Count clear and opaque regions and compare the visible bounds with the intended headroom. For landscapes compare central brightness with the edges and verify that the live board remains legible.
- A small fallback may decode when a full illustration was omitted from a preview or package. Check the active source, decoded width and height, and load errors in each delivery path. Check the stale-load case by switching away before an earlier request fails.
- Avoid contradictory cues (e.g., asking for both "flat minimal vector" and "hyper-detailed volumetric raytracing").
