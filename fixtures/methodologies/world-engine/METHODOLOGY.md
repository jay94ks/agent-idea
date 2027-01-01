---
name: world-engine
title: 3D worlds, procedural generation and traversal
description: Build and audit editable terrain, districts, routes, streaming and scene performance. 3D 월드 엔진, 절차적 도시, 지형, 월드 스트리밍과 보행 검증.
tags: [world, procedural-generation, terrain, traversal, streaming]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# 3D worlds, procedural generation and traversal

## Keep world state independent of presentation

Define world and local transforms, precision, axis conventions, cell extents and boundary ownership. Give terrain patches, roads, blocks, parcels, buildings, openings and props stable IDs. Persist inputs, generator version and authored overrides independently of transient meshes. Split random streams by purpose and stable identity so decoration does not perturb gameplay. Generating chunks in another order should preserve shared edges and IDs.

## Generate by dependency

1. Start with a small area. Establish elevation, drainage assumptions and walkable slope. Blend terrain materials by height, slope and authored masks. Specify mask priority, texture scale and normalized weights. Test seams at tile and level-of-detail boundaries.
2. Build the road graph and intersections. Validate connected components and legal widths. Derive blocks, parcels, entrances, stairs and interiors. Keep parks, locked lots and hand-placed landmarks as explicit constraints. Test doorway sweep, overhead clearance and the approach from the street.
3. Derive meshes, collision, navigation, sound zones and occlusion from the same source revision. Track dependencies in both directions. Rebuild a changed road's dependent region and boundary neighbors. Compare with a full rebuild on a small fixed seed. Preserve unaffected IDs and report override conflicts.
4. Stage each streamed region before publication. Fence asynchronous results by world generation and region identity. Cancel stale loads, release owned resources on unload and preserve persistent changes. Test oscillation at a boundary, a rapid return, a teleport and a save during streaming.

## Prove movement and cost

A graph path is a candidate route. Drive the controller using ordinary speed, steering and time. Use planned heights solely as expected observations. Measure feet against independent support geometry, clearance, wall penetration, step transitions, camera clipping and door state. Walk there and back. A visual doorway without collision clearance fails the route.

Measure frame and simulation times separately from loading, GPU memory and active region counts. Keep the selected actor responsive. If distant simulation is staggered, verify accumulated time, bounded catch-up, immediate promotion and delayed demotion. A visual LOD transition must preserve interaction, contact and identity. See the [world test plan](./examples/streaming.md).

Practice with the [worked case](./examples/case.md) and [verification data](./files/verification.json). Expected values are teaching aids. Record actual observations separately.
