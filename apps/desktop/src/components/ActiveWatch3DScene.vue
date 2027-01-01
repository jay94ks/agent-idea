<script setup lang="ts">
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import type { SessionTimelineEntry } from '../types/runtime';

const store = useRuntimeStore();
const { t } = useI18n();

const hostEl = ref<HTMLDivElement | null>(null);
const canvas2dEl = ref<HTMLCanvasElement | null>(null);
const renderMode = ref<'webgl' | 'canvas2d'>('webgl');
const autoRotate = ref(true);
const hoveredLabel = ref('');
const selectedNodeInfo = ref('');

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let controls: OrbitControls | null = null;
let dynamicGroup: THREE.Group | null = null;
let kernelMesh: THREE.Mesh | null = null;
let kernelRing: THREE.Mesh | null = null;
let particleSystem: {
  curve: THREE.QuadraticBezierCurve3;
  mesh: THREE.Mesh;
  speed: number;
  offset: number;
}[] = [];
let sessionPickTargets: Array<{ mesh: THREE.Object3D; session: SessionTimelineEntry }> = [];
let resizeObserver: ResizeObserver | null = null;
let rafId: number | null = null;
let raycaster = new THREE.Raycaster();
let pointer = new THREE.Vector2();
let clockAngle = 0;

// Fallback 2D projected orbit state when WebGL is unavailable in headless/GPU-less hosts
let fbYaw = 0.55;
let fbPitch = 0.36;
let fbZoom = 1.0;
let fbDragging = false;
let fbLastX = 0;
let fbLastY = 0;

const proj = computed(() => store.currentProject);

function roleColorHex(role: string): number {
  switch (role) {
    case 'conversation':
      return 0x38bdf8;
    case 'coordinator':
      return 0x818cf8;
    case 'executor':
      return 0xf59e0b;
    case 'reviewer':
      return 0x10b981;
    case 'reporter':
      return 0xec4899;
    default:
      return 0x94a3b8;
  }
}

function stateColorHex(state?: string): number {
  if (!state) return 0x64748b;
  if (state === 'RUNNING' || state === 'EXEC' || state === 'VERIFY' || state === 'VERIFYING') return 0xf59e0b;
  if (state === 'DONE' || state === 'SUCCEEDED' || state === 'PASS') return 0x10b981;
  if (state === 'FAILED' || state === 'FAIL' || state === 'BLOCKED') return 0xef4444;
  return 0x6366f1;
}

function clearDynamicGroup() {
  if (!dynamicGroup) return;
  while (dynamicGroup.children.length > 0) {
    const child = dynamicGroup.children[0]!;
    dynamicGroup.remove(child);
    child.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
        else mesh.material.dispose();
      }
    });
  }
  particleSystem = [];
  sessionPickTargets = [];
}

function makeTextSprite(label: string, sublabel: string, dark: boolean): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = dark ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 255, 255, 0.88)';
    ctx.strokeStyle = dark ? 'rgba(148, 163, 184, 0.4)' : 'rgba(71, 85, 105, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(8, 8, 240, 56, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = dark ? '#f1f5f9' : '#0f172a';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label.slice(0, 18), 128, 33);

    ctx.fillStyle = dark ? '#94a3b8' : '#475569';
    ctx.font = '15px monospace';
    ctx.fillText(sublabel.slice(0, 22), 128, 54);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.5, 0.7, 1);
  return sprite;
}

function rebuildSceneGraph() {
  if (!scene || !dynamicGroup) return;
  clearDynamicGroup();

  const p = proj.value;
  if (!p) return;
  const dark = store.darkMode;

  scene.background = new THREE.Color(dark ? 0x0b1020 : 0xf1f5f9);

  // Subtle floor grid
  const grid = new THREE.GridHelper(22, 22, dark ? 0x334155 : 0xcbd5e1, dark ? 0x1e293b : 0xe2e8f0);
  grid.position.y = -2.6;
  dynamicGroup.add(grid);

  // Update kernel core color by running/stopped state
  if (kernelMesh && kernelRing) {
    const coreMat = kernelMesh.material as THREE.MeshStandardMaterial;
    const ringMat = kernelRing.material as THREE.MeshStandardMaterial;
    if (p.stopped) {
      coreMat.color.setHex(0xef4444);
      coreMat.emissive.setHex(0x7f1d1d);
      ringMat.color.setHex(0xf87171);
    } else if (store.pipelineRunning) {
      coreMat.color.setHex(0x10b981);
      coreMat.emissive.setHex(0x065f46);
      ringMat.color.setHex(0x34d399);
    } else {
      coreMat.color.setHex(0x6366f1);
      coreMat.emissive.setHex(0x312e81);
      ringMat.color.setHex(0x818cf8);
    }
  }

  // Group sessions into the 5 role lanes along X axis
  const lanes: Array<{ role: SessionTimelineEntry['role']; x: number; title: string }> = [
    { role: 'conversation', x: -6.4, title: 'Front Desk' },
    { role: 'coordinator', x: -3.2, title: 'Coordinator' },
    { role: 'executor', x: 0, title: 'Executor(s)' },
    { role: 'reviewer', x: 3.2, title: 'Reviewer' },
    { role: 'reporter', x: 6.4, title: 'Reporter' },
  ];

  const laneAnchors: THREE.Vector3[] = [];
  const pSessions = p.sessions.filter((s) => !s.archived);
  const allSessions = pSessions.length > 0 ? pSessions : p.sessions.slice(-5);

  for (const lane of lanes) {
    const matches = allSessions.filter((s) => s.role === lane.role);
    const displayList = matches.length > 0 ? matches.slice(0, 4) : [];

    // Role anchor pedestal
    const pedGeo = new THREE.CylinderGeometry(0.65, 0.8, 0.18, 24);
    const pedMat = new THREE.MeshStandardMaterial({
      color: roleColorHex(lane.role),
      transparent: true,
      opacity: 0.25,
    });
    const ped = new THREE.Mesh(pedGeo, pedMat);
    ped.position.set(lane.x, -2.5, 0);
    dynamicGroup.add(ped);

    if (displayList.length === 0) {
      const ghostGeo = new THREE.OctahedronGeometry(0.45, 0);
      const ghostMat = new THREE.MeshStandardMaterial({
        color: roleColorHex(lane.role),
        wireframe: true,
        transparent: true,
        opacity: 0.45,
      });
      const ghost = new THREE.Mesh(ghostGeo, ghostMat);
      ghost.position.set(lane.x, 0.1, 0);
      dynamicGroup.add(ghost);
      const lbl = makeTextSprite(lane.title, 'idle', dark);
      lbl.position.set(lane.x, 1.1, 0);
      dynamicGroup.add(lbl);
      laneAnchors.push(ghost.position.clone());
      continue;
    }

    displayList.forEach((sess, idx) => {
      const zSpread = displayList.length === 1 ? 0 : (idx - (displayList.length - 1) / 2) * 2.4;
      const yPos = sess.state === 'RUNNING' ? 0.8 : 0.2;
      const pos = new THREE.Vector3(lane.x, yPos, zSpread);
      if (idx === 0) laneAnchors.push(pos.clone());

      const color = roleColorHex(sess.role);
      const nodeGeo = new THREE.DodecahedronGeometry(sess.state === 'RUNNING' ? 0.68 : 0.56, 0);
      const nodeMat = new THREE.MeshStandardMaterial({
        color,
        emissive: sess.state === 'RUNNING' ? color : 0x0f172a,
        emissiveIntensity: sess.state === 'RUNNING' ? 0.55 : 0.12,
        roughness: 0.28,
        metalness: 0.35,
      });
      const nodeMesh = new THREE.Mesh(nodeGeo, nodeMat);
      nodeMesh.position.copy(pos);
      dynamicGroup!.add(nodeMesh);
      sessionPickTargets.push({ mesh: nodeMesh, session: sess });

      // Cache hit halo ring (radius/opacity reflect prompt cache hit rate!)
      const hitPct = sess.cacheHitRatePct ?? 0;
      const ringGeo = new THREE.TorusGeometry(0.88 + (hitPct / 100) * 0.25, 0.045, 10, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color: hitPct >= 50 ? 0x10b981 : 0x38bdf8,
        transparent: true,
        opacity: 0.35 + (hitPct / 100) * 0.55,
      });
      const halo = new THREE.Mesh(ringGeo, ringMat);
      halo.position.copy(pos);
      halo.rotation.x = Math.PI / 2;
      dynamicGroup!.add(halo);

      // Vertical context bar next to session node
      const budget = sess.workingBudgetTokens || store.appSessionCompactThresholdTokens || 64_000;
      const ctxRatio = Math.max(0.08, Math.min(1, (sess.lastInputTokens ?? 0) / budget));
      const barH = 1.6 * ctxRatio;
      const barGeo = new THREE.BoxGeometry(0.14, barH, 0.14);
      const barMat = new THREE.MeshStandardMaterial({
        color: ctxRatio > 0.75 ? 0xef4444 : ctxRatio > 0.45 ? 0xf59e0b : 0x22c55e,
      });
      const bar = new THREE.Mesh(barGeo, barMat);
      bar.position.set(pos.x + 0.9, -2.5 + barH / 2 + 0.1, pos.z);
      dynamicGroup!.add(bar);

      // Link down to core pedestal
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(pos.x, -2.4, pos.z),
        pos,
      ]);
      const lineMat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.35,
      });
      dynamicGroup!.add(new THREE.Line(lineGeo, lineMat));

      const sub = `${sess.state} · c:${hitPct}% · r${sess.reuseCount ?? 1}`;
      const lbl = makeTextSprite(lane.title, sub, dark);
      lbl.position.set(pos.x, pos.y + 1.15, pos.z);
      dynamicGroup!.add(lbl);
    });
  }

  // Animated Bezier flow curves & glowing particles between sequential pipeline stages
  for (let i = 0; i < laneAnchors.length - 1; i++) {
    const start = laneAnchors[i]!;
    const end = laneAnchors[i + 1]!;
    const mid = start.clone().lerp(end, 0.5);
    mid.y += 1.4;
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const pts = curve.getPoints(28);
    const curveGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const curveMat = new THREE.LineBasicMaterial({
      color: store.pipelineRunning ? 0x10b981 : dark ? 0x475569 : 0x94a3b8,
      transparent: true,
      opacity: store.pipelineRunning ? 0.8 : 0.45,
    });
    dynamicGroup.add(new THREE.Line(curveGeo, curveMat));

    const particleCount = store.pipelineRunning ? 3 : 1;
    for (let k = 0; k < particleCount; k++) {
      const pGeo = new THREE.SphereGeometry(0.11, 10, 10);
      const pMat = new THREE.MeshBasicMaterial({
        color: store.pipelineRunning ? 0x34d399 : 0x818cf8,
      });
      const pm = new THREE.Mesh(pGeo, pMat);
      dynamicGroup.add(pm);
      particleSystem.push({
        curve,
        mesh: pm,
        speed: store.pipelineRunning ? 0.42 : 0.14,
        offset: k / particleCount,
      });
    }
  }

  // Orbiting Checklists & Milestones satellites on an outer ring
  const satellites = [
    ...p.checklists.map((c) => ({ id: c.id, label: c.subject, state: c.state, kind: 'CHK' as const })),
    ...p.milestones.map((m) => ({ id: m.id, label: m.title || m.id, state: m.state, kind: 'MS' as const })),
  ].slice(0, 18);

  satellites.forEach((sat, idx) => {
    const angle = (idx / Math.max(1, satellites.length)) * Math.PI * 2;
    const rx = 8.4;
    const rz = 4.9;
    const sx = Math.cos(angle) * rx;
    const sz = Math.sin(angle) * rz;
    const sy = sat.kind === 'CHK' ? 2.4 : -1.0;
    const satColor = stateColorHex(sat.state);
    const sGeo = sat.kind === 'CHK' ? new THREE.BoxGeometry(0.42, 0.42, 0.42) : new THREE.SphereGeometry(0.28, 12, 12);
    const sMat = new THREE.MeshStandardMaterial({
      color: satColor,
      emissive: satColor,
      emissiveIntensity: 0.25,
    });
    const sm = new THREE.Mesh(sGeo, sMat);
    sm.position.set(sx, sy, sz);
    dynamicGroup!.add(sm);

    const tetherGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -1.8, 0),
      sm.position,
    ]);
    const tetherMat = new THREE.LineBasicMaterial({
      color: satColor,
      transparent: true,
      opacity: 0.18,
    });
    dynamicGroup!.add(new THREE.Line(tetherGeo, tetherMat));
  });
}

function drawCanvas2DFallback() {
  const c = canvas2dEl.value;
  const p = proj.value;
  if (!c || !p) return;
  const ctx = c.getContext('2d');
  if (!ctx) return;

  const w = c.width;
  const h = c.height;
  const dark = store.darkMode;
  ctx.fillStyle = dark ? '#0b1020' : '#f1f5f9';
  ctx.fillRect(0, 0, w, h);

  const cosY = Math.cos(fbYaw);
  const sinY = Math.sin(fbYaw);
  const cosP = Math.cos(fbPitch);
  const sinP = Math.sin(fbPitch);

  const project = (x: number, y: number, z: number) => {
    const x1 = x * cosY - z * sinY;
    const z1 = x * sinY + z * cosY;
    const y2 = y * cosP - z1 * sinP;
    const z2 = y * sinP + z1 * cosP + 16;
    const scale = (340 * fbZoom) / Math.max(2, z2);
    return { sx: w / 2 + x1 * scale, sy: h / 2 - y2 * scale, s: scale, depth: z2 };
  };

  // Grid lines
  ctx.strokeStyle = dark ? 'rgba(71, 85, 105, 0.35)' : 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1;
  for (let gx = -8; gx <= 8; gx += 2) {
    const a = project(gx, -2.5, -5);
    const b = project(gx, -2.5, 5);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }

  // Draw 5-role pipeline nodes + edges
  const roles = ['conversation', 'coordinator', 'executor', 'reviewer', 'reporter'];
  const labels = ['Front Desk', 'Coordinator', 'Executor(s)', 'Reviewer', 'Reporter'];
  const xs = [-6, -3, 0, 3, 6];
  const points = xs.map((x) => project(x, 0.2, 0));

  ctx.strokeStyle = store.pipelineRunning ? '#10b981' : '#6366f1';
  ctx.lineWidth = 2;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.quadraticCurveTo((a.sx + b.sx) / 2, Math.min(a.sy, b.sy) - 34, b.sx, b.sy);
    ctx.stroke();

    const tFlow = (clockAngle * 0.5 + i * 0.2) % 1;
    const mx = (1 - tFlow) ** 2 * a.sx + 2 * (1 - tFlow) * tFlow * ((a.sx + b.sx) / 2) + tFlow ** 2 * b.sx;
    const my = (1 - tFlow) ** 2 * a.sy + 2 * (1 - tFlow) * tFlow * (Math.min(a.sy, b.sy) - 34) + tFlow ** 2 * b.sy;
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(mx, my, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  roles.forEach((role, idx) => {
    const pt = points[idx]!;
    const s = p.sessions.find((x) => x.role === role && !x.archived) ?? p.sessions.find((x) => x.role === role);
    const hex = `#${roleColorHex(role).toString(16).padStart(6, '0')}`;
    const r = Math.max(12, 0.6 * pt.s);

    // Cache hit ring
    ctx.strokeStyle = (s?.cacheHitRatePct ?? 0) >= 50 ? '#10b981' : '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, r + 6, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = dark ? '#e2e8f0' : '#0f172a';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(labels[idx]!, pt.sx, pt.sy - r - 12);
    ctx.font = '10px monospace';
    ctx.fillStyle = dark ? '#94a3b8' : '#475569';
    ctx.fillText(`${s?.state ?? 'IDLE'} · c:${s?.cacheHitRatePct ?? 0}%`, pt.sx, pt.sy + r + 18);
  });

  // Satellites for checklists & milestones
  const sats = [...p.checklists, ...p.milestones].slice(0, 14);
  sats.forEach((sat, idx) => {
    const a = (idx / Math.max(1, sats.length)) * Math.PI * 2 + clockAngle * 0.15;
    const sp = project(Math.cos(a) * 8, 2.0, Math.sin(a) * 4.5);
    ctx.fillStyle = `#${stateColorHex(sat.state).toString(16).padStart(6, '0')}`;
    ctx.beginPath();
    ctx.arc(sp.sx, sp.sy, 6, 0, Math.PI * 2);
    ctx.fill();
  });
}

function initScene() {
  const host = hostEl.value;
  if (!host) return;
  const width = Math.max(300, host.clientWidth);
  const height = Math.max(240, host.clientHeight);

  try {
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 120);
    camera.position.set(0, 6.5, 16.5);

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    host.appendChild(renderer.domElement);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = autoRotate.value;
    controls.autoRotateSpeed = 0.85;
    controls.minDistance = 5;
    controls.maxDistance = 35;

    const ambient = new THREE.AmbientLight(0xffffff, 0.78);
    scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.9);
    keyLight.position.set(10, 14, 10);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x818cf8, 0.45);
    fillLight.position.set(-10, -4, -8);
    scene.add(fillLight);

    // Central Kernel Core
    const kGeo = new THREE.IcosahedronGeometry(0.85, 1);
    const kMat = new THREE.MeshStandardMaterial({
      color: 0x6366f1,
      emissive: 0x312e81,
      emissiveIntensity: 0.45,
      wireframe: false,
      roughness: 0.25,
      metalness: 0.55,
    });
    kernelMesh = new THREE.Mesh(kGeo, kMat);
    kernelMesh.position.set(0, -1.8, 0);
    scene.add(kernelMesh);

    const krGeo = new THREE.TorusGeometry(1.35, 0.06, 12, 48);
    const krMat = new THREE.MeshStandardMaterial({ color: 0x818cf8 });
    kernelRing = new THREE.Mesh(krGeo, krMat);
    kernelRing.position.set(0, -1.8, 0);
    kernelRing.rotation.x = Math.PI / 2;
    scene.add(kernelRing);

    dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('click', onCanvasClick);

    renderMode.value = 'webgl';
    rebuildSceneGraph();
  } catch {
    renderMode.value = 'canvas2d';
    cleanupWebGL();
  }

  resizeObserver = new ResizeObserver(() => {
    const w = Math.max(300, host.clientWidth);
    const h = Math.max(240, host.clientHeight);
    if (renderer && camera) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
    if (canvas2dEl.value) {
      canvas2dEl.value.width = w;
      canvas2dEl.value.height = h;
    }
  });
  resizeObserver.observe(host);

  const animate = () => {
    rafId = requestAnimationFrame(animate);
    clockAngle += 0.016;

    if (renderMode.value === 'webgl' && renderer && scene && camera) {
      if (controls) {
        controls.autoRotate = autoRotate.value;
        controls.update();
      }
      if (kernelMesh) {
        kernelMesh.rotation.y += store.pipelineRunning ? 0.025 : 0.008;
        kernelMesh.rotation.x += 0.004;
      }
      if (kernelRing) {
        kernelRing.rotation.z -= store.pipelineRunning ? 0.02 : 0.006;
      }
      for (const pItem of particleSystem) {
        const u = (clockAngle * pItem.speed + pItem.offset) % 1;
        pItem.curve.getPointAt(u, pItem.mesh.position);
      }
      renderer.render(scene, camera);
    } else {
      if (autoRotate.value && !fbDragging) fbYaw += 0.005;
      drawCanvas2DFallback();
    }
  };
  animate();
}

function onPointerMove(e: PointerEvent) {
  if (!renderer || !camera) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(sessionPickTargets.map((t) => t.mesh), false);
  if (hits.length > 0) {
    const found = sessionPickTargets.find((t) => t.mesh === hits[0]!.object);
    if (found) {
      hoveredLabel.value = `${found.session.role} (${found.session.sessionId}) · ${found.session.state} · cache ${found.session.cacheHitRatePct ?? 0}%`;
      renderer.domElement.style.cursor = 'pointer';
      return;
    }
  }
  hoveredLabel.value = '';
  renderer.domElement.style.cursor = 'grab';
}

function onCanvasClick() {
  if (!renderer || !camera) return;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(sessionPickTargets.map((t) => t.mesh), false);
  if (hits.length > 0) {
    const found = sessionPickTargets.find((t) => t.mesh === hits[0]!.object);
    if (found) {
      selectedNodeInfo.value = `${found.session.sessionId} · ${found.session.modelId}`;
      store.openObserverForSession(found.session.sessionId);
    }
  }
}

function setCameraPreset(preset: 'orbit' | 'top' | 'side') {
  if (preset === 'orbit') {
    fbYaw = 0.55;
    fbPitch = 0.36;
    fbZoom = 1.0;
    camera?.position.set(0, 6.5, 16.5);
  } else if (preset === 'top') {
    fbYaw = 0;
    fbPitch = 1.35;
    fbZoom = 0.95;
    camera?.position.set(0, 19, 0.5);
  } else {
    fbYaw = 0;
    fbPitch = 0.05;
    fbZoom = 1.05;
    camera?.position.set(0, 1.5, 18);
  }
  controls?.target.set(0, -0.4, 0);
  controls?.update();
}

function cleanupWebGL() {
  if (renderer) {
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('click', onCanvasClick);
    renderer.dispose();
    if (renderer.domElement.parentElement) {
      renderer.domElement.parentElement.removeChild(renderer.domElement);
    }
    renderer = null;
  }
  controls?.dispose();
  controls = null;
  clearDynamicGroup();
  scene = null;
  camera = null;
  dynamicGroup = null;
  kernelMesh = null;
  kernelRing = null;
}

onMounted(() => {
  initScene();
});

onUnmounted(() => {
  if (rafId !== null) cancelAnimationFrame(rafId);
  resizeObserver?.disconnect();
  cleanupWebGL();
});

watch(
  () => [
    store.lastPushSeq,
    store.darkMode,
    store.pipelineRunning,
    proj.value?.projectId,
    proj.value?.stopped,
    proj.value?.sessions.length,
    proj.value?.checklists.length,
    proj.value?.milestones.length,
  ],
  () => {
    if (renderMode.value === 'webgl') rebuildSceneGraph();
  },
);

function onFbDown(e: MouseEvent) {
  fbDragging = true;
  fbLastX = e.clientX;
  fbLastY = e.clientY;
}
function onFbMove(e: MouseEvent) {
  if (!fbDragging) return;
  fbYaw += (e.clientX - fbLastX) * 0.01;
  fbPitch = Math.max(-1.2, Math.min(1.4, fbPitch + (e.clientY - fbLastY) * 0.01));
  fbLastX = e.clientX;
  fbLastY = e.clientY;
}
function onFbUp() {
  fbDragging = false;
}
function onFbWheel(e: WheelEvent) {
  fbZoom = Math.max(0.5, Math.min(2.0, fbZoom - e.deltaY * 0.001));
}
</script>

<template>
  <section class="three-card">
    <div class="three-head">
      <div>
        <strong>{{ t('watch.threeTitle') }}</strong>
        <span class="pill pill-info" style="margin-left: 8px; font-size: 10px;">
          {{ renderMode === 'webgl' ? t('watch.webglMode') : t('watch.fallbackMode') }}
        </span>
        <div class="muted-text" style="font-size: 11px;">{{ t('watch.threeSubtitle') }}</div>
      </div>
      <div class="three-controls">
        <button class="btn-xs" @click="setCameraPreset('orbit')">{{ t('watch.cameraOrbit') }}</button>
        <button class="btn-xs" @click="setCameraPreset('top')">{{ t('watch.cameraTop') }}</button>
        <button class="btn-xs" @click="setCameraPreset('side')">{{ t('watch.cameraSide') }}</button>
        <label class="rot-toggle">
          <input v-model="autoRotate" type="checkbox" />
          {{ t('watch.autoRotate') }}
        </label>
        <button class="btn-xs" @click="setCameraPreset('orbit')">{{ t('watch.resetCam') }}</button>
      </div>
    </div>

    <div ref="hostEl" class="three-viewport">
      <canvas
        v-if="renderMode === 'canvas2d'"
        ref="canvas2dEl"
        width="800"
        height="310"
        style="width: 100%; height: 100%; display: block; cursor: grab;"
        @mousedown="onFbDown"
        @mousemove="onFbMove"
        @mouseup="onFbUp"
        @mouseleave="onFbUp"
        @wheel.prevent="onFbWheel"
      />
      <div v-if="hoveredLabel" class="three-hover-chip">{{ hoveredLabel }}</div>
      <div v-if="selectedNodeInfo" class="three-selected-chip">{{ selectedNodeInfo }}</div>
    </div>
  </section>
</template>

<style scoped>
.three-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.three-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.three-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.rot-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--ink-muted);
  cursor: pointer;
}
.three-viewport {
  position: relative;
  width: 100%;
  height: 310px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--border);
  background: #0b1020;
}
.three-hover-chip {
  position: absolute;
  left: 10px;
  bottom: 10px;
  background: rgba(15, 23, 42, 0.85);
  color: #f8fafc;
  font-size: 11px;
  padding: 4px 10px;
  border-radius: 999px;
  pointer-events: none;
}
.three-selected-chip {
  position: absolute;
  right: 10px;
  bottom: 10px;
  background: rgba(16, 185, 129, 0.22);
  border: 1px solid #10b981;
  color: #d1fae5;
  font-size: 10px;
  padding: 3px 8px;
  border-radius: 999px;
  pointer-events: none;
}
</style>
