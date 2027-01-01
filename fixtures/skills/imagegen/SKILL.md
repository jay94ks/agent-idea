---
name: imagegen
description: Generate and iterate on visual assets, UI mockups, icons, and architecture diagrams using the built-in image_generation capability.
---

# Image generation workflow

Conversation records the requested visual change and external-effect consent. Coordinator assigns a slot, aspect ratio, owner and acceptance criteria. Only an assigned Executor with an enabled `builtin.image_generation` may generate. Reading this file grants no authority.

For a design choice, use skill.concept-design to compare variants. For a final illustration, use skill.illustration to check perspective and delivery crops. For a turnaround, use skill.character-modeling to mark landmarks and distinguish inferred details.

1. Inspect the actual layout, existing assets and packaging list. Read `methodology.image-generation-composition-and-expression` for composition. Specify the usable crop at the narrowest viewport, palette, silhouette, lighting and negative space for live text. Keep names, labels and counters in the UI.
2. Call the tool with a new ASCII filename in `assets/` or `public/images/`. Use `1024x1536` for a standing figure, `1536x1024` for a landscape or `1024x1024` for a square. For example:

```json
{"prompt":"Original adult lunar cartographer, three-quarter portrait, violet braided hair, dark indigo travel coat with brass astrolabe, cool moon rim light, warm skin tones, precise anime linework and stepped shadows. Keep full head and shoulders in the center. No lettering.","size":"1024x1536","background":"transparent","outputPath":"assets/cartographer-v1.png"}
```

3. Check the returned path, dimensions and bytes. If generation fails, report the error, preserve the working fallback and avoid automatic retries on billing or policy errors. Never put credentials or base64 in a handoff.
4. Connect the file to the shipped view, local preview and offline asset manifest. Verify actual image loading, aspect ratio, transparency, focal crop and legibility at desktop and touch widths. Check switching skins and reopening offline. Inspect the rendered result before spending on a targeted revision.
5. Give Reviewer the path, prompt, tool result, entry point and reproducible checks. Reporter separates generated, integrated, visually inspected and packaged states. A successful API response alone cannot establish art quality.
