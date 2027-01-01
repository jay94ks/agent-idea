import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// This redistributable is never imported by the desktop renderer.
const license = readFileSync('node_modules/three/LICENSE', 'utf8');
export default defineConfig({
  build: {
    outDir: 'dist-electron',
    emptyOutDir: false,
    lib: { entry: 'src/offline-glb.ts', name: 'AgentGLB', formats: ['iife'], fileName: () => 'agent-glb.js' },
    rollupOptions: {
      output: {
        banner: '/*! Includes meshoptimizer, Copyright (C) 2016-2026, by Arseny Kapoulkine\n' + license + '\n*/',
      },
    },
  },
});
