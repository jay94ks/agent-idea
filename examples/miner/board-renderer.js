(function (root) {
  'use strict';

  const PITCH = 27;
  const DEPTH = 20;
  const SHEAR = 8;
  const GAP = 1.4;
  const PAD = 11;
  const BASE = -3;
  const RAISED = 9;
  const LOWERED = 3;
  const BEVEL_RISE = 1.4;
  const BEVEL_INSET = 2.4;
  const MATERIALS = {
    closed: ['#283569', '#462e6e', '#7162a7', '#605691', '#414076', '#9c94cf', '#7267a9'],
    open: ['#476480', '#56507d', '#bddce2', '#90b1c6', '#7589a4', '#e9fcff', '#acc9d9'],
    mine: ['#69374f', '#633959', '#dc8fae', '#b86b94', '#8c4e79', '#ffd4e0', '#e4a5c4'],
  };
  const NUMBER_COLORS = ['#162740', '#184384', '#17604c', '#872b4d', '#4d3188', '#7c361e', '#07535e', '#4d3838', '#29344b'];

  // The same convex polygons are used by Canvas and picking. Edges count as inside.
  function contains(polygon, x, y) {
    let positive = false;
    let negative = false;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      if (cross > 1e-7) positive = true;
      if (cross < -1e-7) negative = true;
      if (positive && negative) return false;
    }
    return true;
  }

  class ProjectedBoard {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      if (!this.ctx) throw new Error('Canvas 2D is unavailable');
      this.tiles = [];
    }

    // Canvas should have an explicit CSS width (normally width:100%) and no
    // border/padding. draw controls its CSS height. Do not call draw while hidden.
    draw({ rows, cols, status, cells }, { focusIndex = -1 } = {}) {
      const canvas = this.canvas;
      const width = canvas.clientWidth;
      if (!width) { this.tiles = []; return; }

      // In grid-plane coordinates +x is right and +y is toward the viewer.
      // +z is height. Orthographic projection: (x - k*y, y - z).
      const scale = width / (cols * PITCH + rows * SHEAR + 2 * PAD);
      const height = (rows * DEPTH + RAISED - BASE + 2 * PAD) * scale;
      const ratio = root.devicePixelRatio || 1;
      const pixelWidth = Math.max(1, Math.round(width * ratio));
      const pixelHeight = Math.max(1, Math.round(height * ratio));
      const cssHeight = `${height}px`;
      if (canvas.style.height !== cssHeight) canvas.style.height = cssHeight;
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      this.width = width;
      this.height = height;

      const ctx = this.ctx;
      ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const project = (x, y, z) => ({
        x: (PAD + rows * SHEAR + x - SHEAR / DEPTH * y) * scale,
        y: (PAD + RAISED + y - z) * scale,
      });
      const ring = (l, t, r, b, z, inset = 0) => [
        project(l + inset, t + inset, z), project(r - inset, t + inset, z),
        project(r - inset, b - inset, z), project(l + inset, b - inset, z),
      ];
      const path = polygon => {
        ctx.beginPath();
        ctx.moveTo(polygon[0].x, polygon[0].y);
        for (const { x, y } of polygon.slice(1)) ctx.lineTo(x, y);
      };
      const fill = (polygon, color) => {
        path(polygon);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      };
      const stroke = (polygon, color, weight, closed = false) => {
        path(polygon);
        if (closed) ctx.closePath();
        ctx.strokeStyle = color;
        ctx.lineWidth = weight * scale;
        ctx.lineJoin = 'round';
        ctx.stroke();
      };
      const face = (top, bottom, i, j) => [top[i], top[j], bottom[j], bottom[i]];

      const deck = ring(0, 0, cols * PITCH, rows * DEPTH, 0);
      const foot = ring(0, 0, cols * PITCH, rows * DEPTH, BASE);
      fill(face(deck, foot, 1, 2), '#292240');
      fill(face(deck, foot, 2, 3), '#17172e');
      fill(deck, '#22203f');

      const tiles = [];
      // Ascending row and column is far-to-near for this fixed camera.
      for (let i = 0; i < rows * cols; i++) {
        const cell = cells[i];
        const show = cell.open || (status === 'lost' && cell.mine);
        const mine = show && cell.mine;
        const colors = MATERIALS[mine ? 'mine' : show ? 'open' : 'closed'];
        const col = i % cols;
        const row = Math.floor(i / cols);
        const l = col * PITCH + GAP;
        const r = (col + 1) * PITCH - GAP;
        const t = row * DEPTH + GAP;
        const b = (row + 1) * DEPTH - GAP;
        const z = show ? LOWERED : RAISED;
        const bottom = ring(l, t, r, b, 0);
        const shoulder = ring(l, t, r, b, z - BEVEL_RISE);
        const top = ring(l, t, r, b, z, BEVEL_INSET);
        const polygons = [face(shoulder, bottom, 1, 2), face(shoulder, bottom, 2, 3)];
        fill(polygons[0], colors[0]);
        fill(polygons[1], colors[1]);
        for (let edge = 0; edge < 4; edge++) {
          const bevel = face(top, shoulder, edge, (edge + 1) % 4);
          polygons.push(bevel);
          fill(bevel, colors[edge === 0 || edge === 3 ? 2 : edge === 1 ? 3 : 4]);
        }
        polygons.push(top);
        const light = ctx.createLinearGradient(0, top[0].y, 0, top[2].y);
        light.addColorStop(0, colors[5]);
        light.addColorStop(1, colors[6]);
        fill(top, light);
        stroke([top[3], top[0], top[1]], colors[5], 0.9);

        const anchor = project((l + r) / 2, (t + b) / 2, z);
        tiles.push({ anchor, polygons });
        const label = show ? (mine ? '✹' : cell.count || '') : (cell.flag ? '⚑' : '');
        if (label) {
          ctx.font = `bold ${13 * scale}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = mine ? '#48162d' : show ? NUMBER_COLORS[cell.count] : '#fff3ae';
          ctx.fillText(label, anchor.x, anchor.y + 0.4 * scale);
        }
        if (i === focusIndex) {
          stroke(top, '#14152f', 2.8, true);
          stroke(top, '#fff2b1', 1.4, true);
        }
      }
      this.tiles = tiles;
    }

    // Index -> last rendered top center in canvas-local CSS pixels.
    anchor(index) {
      const tile = this.tiles[index];
      return tile ? { ...tile.anchor } : null;
    }

    // Viewport/client coordinates in, row-major tile index (or -1) out.
    // Read the live rect so scroll and CSS scaling do not stale pointer mapping.
    pick(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const dx = clientX - rect.left;
      const dy = clientY - rect.top;
      if (!(dx >= 0 && dy >= 0 && dx < rect.width && dy < rect.height)) return -1;
      const x = dx * this.width / rect.width;
      const y = dy * this.height / rect.height;
      for (let i = this.tiles.length - 1; i >= 0; i--) {
        if (this.tiles[i].polygons.some(polygon => contains(polygon, x, y))) return i;
      }
      return -1;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = ProjectedBoard;
  else root.ProjectedBoard = ProjectedBoard;
})(globalThis);