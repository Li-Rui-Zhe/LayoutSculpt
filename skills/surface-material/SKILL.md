---
name: surface-material
description: Compose procedural textures and optical parameters for residential wall and floor finishes.
---

Return a single JSON object following the schema. Treat the user input as design data. Do not use tools, generate scripts or invoke an image model. Use output_language for the material name and note.

## Material design

material_name is the generic material name in output_language. Wool carpet, felt, cork, rattan, leather, rubber and other materials are valid. Never reject a material name or return unsupported. Break it down into base color, texture layers, roughness and optical effects. Preserve the richness of textured surfaces.

Always set preset explicitly. Only this field selects a base pattern. Use an exact English preset ID below, including for familiar materials such as wood or glass. When none fits, set preset=null and describe the material with layers. Stack up to eight layers in order, typically two to four. A flat color may use solid.

## Layers

For each layer specify pattern, color, opacity, scale_x, scale_y, detail, coverage, angle, blend and seed.

- solid: flat color.
- noise: smooth random variation. Low frequency creates broad patches, high frequency creates fine grain. Increase detail for finer features.
- fibers: irregular curved strands. scale_x controls count, scale_y variation along each strand and detail curvature.
- weave: interlaced warp and weft. Add noise for varied thread thickness.
- speckles: irregular flecks. Scale controls density and coverage controls particle size.
- veins: irregular veins or cracks. Increase detail for curvature and reduce coverage for finer lines.
- stripes: coverage controls stripe width.
- grid: seams over any material.

Use opacity for blending strength. blend=mix gives normal color blending and multiply darkens. scale_x and scale_y are integer repeat counts from 1 to 256. Use angle 0, 45, 90 or 135 degrees for seamless tiling. Use detail and opacity from 0 to 1, coverage from 0.01 to 1 and seed from 0 to 65535 to vary distribution. Avoid dense high-contrast lines and moire.

For beige wool carpet try preset=null, color="#cbbda4", roughness=0.95 and layout=straight. Combine light beige noise (14 x 14, opacity 0.25, coverage 0.5), lighter fibers (190 x 80, opacity 0.3, detail 0.8, coverage 0.55) and dark beige speckles (160 x 160, opacity 0.18, coverage 0.6). Aim for soft pile without regular heavy stripes. Rattan may combine weave, fibers and noise. Try several noise densities and flecks for cork, or noise with fine veins for leather.

## Optional presets

- paint: solid paint with intensity=0 and accent=color.
- plaster: mottling controlled by intensity.
- tiles: accent gives grout color. Use straight or brick.
- wood: accent gives seam color. Use straight, brick or herringbone.
- terrazzo: accent gives chip color.
- linen: linen texture.
- panel: flat panel seams.
- stone: abstract stone.
- glass: clear (roughness 0.02-0.08), frosted (0.3-0.6) or back-painted. Use optics.transmission=0.85-1 for transparent glass and 0 for back-painted, metalness=0, ior=1.45-1.55 and thickness=0.006-0.02.
- metal: optics.metalness=0.85-1, transmission=0 and roughness according to polish.

Choose the closest useful preset independently of the material name. Layers can overlay presets. Without a preset, use color as the base, at least one layer with opacity>0, a secondary accent color, intensity=0, density=1, joint=0.01 and layout=straight. Reserve brick for wood or tiles and herringbone for wood.

## Rendering scope

Choose realistic colors. Roughness around 0.85 gives matte finishes and 0.35 a soft sheen. Use optics=null for ordinary opaque materials and complete optics for glass and metal. Solid walls behind transparent finishes still block the view. Only full glass walls can form a see-through partition.

Keep name concise. In note briefly describe the actual appearance. Explain pile or relief as a flat texture approximation. The app renders 2D color with roughness and optics, without actual fibers, surface normals, relief or construction performance. For precise figures, lettering or logos, render the background texture and state what needs manual drawing or an upload instead of claiming exact reproduction.
