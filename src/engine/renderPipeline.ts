import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ENVIRONMENT_KEY, environmentScene, type EnvironmentLight } from './environment';
import { InkPass } from './inkPass';

/**
 * Draft keeps the editor quick: tone mapping and soft shadows only. High adds ambient occlusion
 * (soft contact shadows where things meet), a gentle glow around lamps and fires, and smoother edges.
 */
export type RenderQuality = 'draft' | 'high';

export const RENDER_QUALITIES: { id: RenderQuality; name: string }[] = [
  { id: 'draft', name: 'Draft (fast)' },
  { id: 'high', name: 'High (as exported)' },
];

/** Colour handling shared by every renderer, so the editor, previews and export look alike. */
export function setUpRenderer(renderer: THREE.WebGLRenderer) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Neutral keeps the colours people pick while rolling off bright highlights softly.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
}

/** Renders a scene through a camera at either quality; the camera may change every frame. */
export class RenderPipeline {
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private aoPass: GTAOPass | null = null;
  private inkPass: InkPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  /** The 2D style: ink outlines, and no contact shadows (they make things look round). */
  private ink = false;
  private width = 1;
  private height = 1;
  private pmrem: THREE.PMREMGenerator | null = null;
  private environment: { key: string; target: THREE.WebGLRenderTarget } | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private quality: RenderQuality = 'draft',
  ) {
    setUpRenderer(renderer);
  }

  setQuality(quality: RenderQuality) {
    if (quality === this.quality) return;
    this.quality = quality;
    this.disposeComposer();
  }

  /** Draws ink outlines (the 2D style), in either quality. */
  setInk(ink: boolean) {
    if (ink === this.ink) return;
    this.ink = ink;
    this.disposeComposer();
  }

  /** Size of the picture in CSS pixels (the renderer's pixel ratio is applied on top). */
  setSize(width: number, height: number) {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.composer?.setSize(w, h);
    this.sizeOcclusion();
  }

  /** Draws into the renderer's current viewport. */
  render(scene: THREE.Scene, camera: THREE.Camera) {
    this.applyEnvironment(scene);
    // A painted background (and the drawings on it) is shown in its own colours, not tone-mapped.
    this.renderer.toneMapping = scene.userData.exactColours ? THREE.NoToneMapping : THREE.NeutralToneMapping;
    if (this.quality === 'draft' && !this.ink) {
      this.renderer.render(scene, camera);
      return;
    }
    const composer = this.composer ?? this.buildComposer(scene, camera);
    this.renderPass!.scene = scene;
    this.renderPass!.camera = camera;
    if (this.aoPass) {
      this.aoPass.scene = scene;
      this.aoPass.camera = camera;
      // A painting and flat drawings have no depth to shade: contact shadows would darken boxes round them.
      this.aoPass.enabled = !scene.userData.exactColours;
    }
    if (this.bloomPass) this.bloomPass.enabled = !scene.userData.exactColours;
    if (this.inkPass) {
      this.inkPass.scene = scene;
      this.inkPass.camera = camera;
    }
    composer.render();
  }

  dispose() {
    this.disposeComposer();
    this.environment?.target.dispose();
    this.environment = null;
    this.pmrem?.dispose();
    this.pmrem = null;
  }

  /**
   * Lights the scene with its sky: builds (once per sky) a blurred environment map from the colours
   * the Stage describes. Set on every render, as each renderer needs its own copy of the map.
   */
  private applyEnvironment(scene: THREE.Scene) {
    const light = scene.userData[ENVIRONMENT_KEY] as EnvironmentLight | undefined;
    if (!light) return;
    if (this.environment?.key !== light.key) {
      this.pmrem ??= new THREE.PMREMGenerator(this.renderer);
      const sky = environmentScene(light);
      const target = this.pmrem.fromScene(sky.scene, 0.02);
      sky.dispose();
      this.environment?.target.dispose();
      this.environment = { key: light.key, target };
    }
    scene.environment = this.environment!.target.texture;
  }

  private buildComposer(scene: THREE.Scene, camera: THREE.Camera): EffectComposer {
    const ratio = this.renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(this.width * ratio, this.height * ratio, {
      type: THREE.HalfFloatType,
      // Smoothed edges, as many samples as the graphics card offers up to 4 (some offer none).
      samples: Math.min(4, this.renderer.capabilities.maxSamples ?? 0),
    });
    const composer = new EffectComposer(this.renderer, target);
    if (this.ink) {
      // The ink is drawn from the depth of the picture itself, so both buffers keep theirs.
      for (const t of [composer.renderTarget1, composer.renderTarget2]) t.depthTexture = new THREE.DepthTexture(t.width, t.height);
    }
    composer.setSize(this.width, this.height);
    this.renderPass = new RenderPass(scene, camera);
    composer.addPass(this.renderPass);
    if (this.ink) {
      this.inkPass = new InkPass(scene, camera, this.width * ratio, this.height * ratio);
      composer.addPass(this.inkPass);
    } else {
      this.aoPass = new GTAOPass(scene, camera, this.width * ratio, this.height * ratio);
      this.aoPass.blendIntensity = 0.75;
      this.aoPass.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.5, thickness: 1, scale: 1 });
      composer.addPass(this.aoPass);
    }
    // Flat 2D colours are bright all over; a glow would haze them, so only 3D glows.
    if (this.quality === 'high' && !this.ink) {
      // Only things brighter than white glow: lamps, fires, lit windows.
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), 0.35, 0.45, 0.92);
      composer.addPass(this.bloomPass);
    }
    composer.addPass(new OutputPass());
    if (this.quality === 'high') composer.addPass(new SMAAPass());
    this.composer = composer;
    this.sizeOcclusion();
    return composer;
  }

  /**
   * The soft contact shadows are worked out at half resolution: they are blurry by nature, so this looks
   * the same and costs a third of the time (the pass was half the cost of a High frame).
   */
  private sizeOcclusion() {
    const ratio = this.renderer.getPixelRatio();
    this.aoPass?.setSize(Math.max(1, Math.round((this.width * ratio) / 2)), Math.max(1, Math.round((this.height * ratio) / 2)));
  }

  private disposeComposer() {
    if (!this.composer) return;
    for (const pass of this.composer.passes) pass.dispose();
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) t.depthTexture?.dispose();
    // Frees both render targets and the composer's own copy pass.
    this.composer.dispose();
    this.composer = null;
    this.renderPass = null;
    this.aoPass = null;
    this.inkPass = null;
    this.bloomPass = null;
  }
}
