# A readable moving character and cut surfaces

## Light the silhouette at the size the player sees

Compare a single camera and pose under flat albedo, a two- or three-band diffuse ramp and the final material. Keep the original texture in linear color during lighting. Normalize deformed normals. Smooth each band edge over at least the local derivative footprint to suppress flicker while rotating. Give the shadow band a slightly cooler hue. Keep an accent highlight masked to the intended material. Without an authored hair mask, label any texture or height heuristic as an approximation.

Use an edge term based on one minus the clamped view-normal dot product. Gate it by the direction of a back light. Clamp bright regions before display conversion. Avoid a uniform glowing border that merges with the selection ring. Compare rim off and on at the same exposure. If using inverted hull outlines, deform the hull with the same bones and constrain width in screen pixels. Inspect thin strands, concave edges and transparent sorting. Preserve clue and marker order.

## Freeze a pose and split real triangles

1. Capture the current posed character once when the loss event starts. Update skin matrices, transform each vertex into a single coordinate space and resolve indexed geometry. Keep the source geometry and board immutable.
2. Classify vertices by signed distance to a normalized plane with an epsilon scaled to the object. For a crossed edge use the ratio of the first distance to the difference of the two distances. Interpolate UVs and normals at that same fraction. Clip into both half-spaces and triangulate the surviving polygons. Reject nonfinite and zero-area output.
3. Retain intersection segments, weld near-coincident endpoints and assemble closed loops per connected component on the plane. Triangulate in plane coordinates, handling concavity and holes. Give the two caps opposite winding. A convex hull can bridge empty space between arms and torso. Flag unsupported topology and test it separately.
4. Use a second material with a distinct roughness, hue and narrow edge accent on the caps. Render the exterior from the source material where available. Do not expose a second intact model during fracture. Keep an intact fallback for missing render features.
5. Recenter around each piece's pivot. Apply radial impulses and angular velocity. Use fixed substeps, gravity, normal impulses, friction and damping. Keep floor samples aligned to the occupied tiles and resolve fragment contacts. Allow a sleeping piece to support another. Clamp to the board footprint, avoid tunnelling, and release buffers on restart. Reduced motion can draw the final settled layout once.

## Evidence

Use a closed cube, separate components, a plane through an edge and a degenerate face. Compare exterior area and closed volume within a declared tolerance. Verify caps on both sides, finite bounds, one capture per loss, no floor penetration and at least one supported pair. Test camera rotation after settling, restart while airborne and a second loss. Compare board topology, positions and picking before and after. Check pixels within a small radius of the projected foot position after a long walk and zoom. Animated bones alone cannot detect root drift.
