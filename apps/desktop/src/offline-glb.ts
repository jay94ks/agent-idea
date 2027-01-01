import { LoadingManager } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export { WebGLRenderer, Scene, OrthographicCamera, PerspectiveCamera, Group, Box3, Vector3,
  HemisphereLight, DirectionalLight, AmbientLight, AnimationMixer, Clock, SRGBColorSpace } from 'three';

/** Resolve a self-contained binary asset from its generated classic script, even on file://. */
export async function load(path: string) {
  const encoded = (globalThis as typeof globalThis & { __agentModels?: Record<string, string> }).__agentModels?.[path];
  if (!encoded) throw new Error('OFFLINE_MODEL_MISSING');
  const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
  const manager = new LoadingManager().setURLModifier(url => {
    if (!/^(blob:|data:image\/)/i.test(url)) throw new Error('EXTERNAL_GLB_RESOURCE');
    return url;
  });
  return new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes.buffer, '');
}
