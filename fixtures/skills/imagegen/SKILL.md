---
name: imagegen
description: Generate and iterate on visual assets, UI mockups, icons, and architecture diagrams using the built-in image_generation capability.
---

# Image Generation Workflow (`imagegen`)

Use this skill when the user requests illustrations, UI mockups, icons, textures, or visual assets for the project.

## Guidelines

1. **Check Policy & Capability**:
   - Verify `builtin.image_generation` is allowed in the project's capabilities before generating assets.
2. **Craft Structured Prompts**:
   - Specify subject, visual style, lighting/palette, composition, and target aspect ratio (`1024x1024`, `1536x1024`, `1024x1536`, or `auto`).
3. **Workspace Asset Placement**:
   - Save or reference generated outputs inside the project's designated asset directory (e.g. `assets/` or `public/images/`) without overwriting unrelated files.
4. **Verify Visual Output**:
   - Inspect generated dimensions and format before reporting completion to the user.
