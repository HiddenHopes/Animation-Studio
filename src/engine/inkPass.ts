import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * Ink lines for the 2D style, as a cartoon is outlined: round every shape and along its folds.
 * It reads the depth of the picture just rendered (so leaves cut from cards, wind-blown trees and
 * moving bodies are outlined exactly as drawn) and inks where the depth bends sharply: a jump at an
 * outline, a corner at a fold. Flat ground sloping away does not bend, so it stays clean. Lines keep
 * one width on screen whatever the distance, and fade out far away, where painted backdrops have none.
 */
export class InkPass extends Pass {
  private readonly quad: FullScreenQuad;
  private readonly material: THREE.ShaderMaterial;
  private height = 1;

  constructor(
    public scene: THREE.Scene,
    public camera: THREE.Camera,
    width: number,
    height: number,
  ) {
    super();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        resolution: { value: new THREE.Vector2(width, height) },
        near: { value: 0.1 },
        far: { value: 100 },
        pixelAngle: { value: 0.001 },
        fadeFrom: { value: 60 },
        thickness: { value: 1 },
        ink: { value: new THREE.Color('#1b1712') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform vec2 resolution;
        uniform float near;
        uniform float far;
        uniform float pixelAngle;
        uniform float fadeFrom;
        uniform float thickness;
        uniform vec3 ink;
        varying vec2 vUv;

        // Distance from the camera, in metres.
        float distanceAt(vec2 uv) {
          float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
          return 2.0 * near * far / (far + near - z * (far - near));
        }

        void main() {
          vec4 color = texture2D(tColor, vUv);
          vec2 step = thickness / resolution;
          float d0 = distanceAt(vUv);
          // How big a pixel is out there, so a bend is measured in pixels, the same near and far.
          float pixel = max(d0 * pixelAngle * thickness, 1e-4);
          float bend = 0.0;
          for (int i = 0; i < 4; i++) {
            float a = float(i) * 0.785398;
            vec2 o = vec2(cos(a), sin(a)) * step;
            bend = max(bend, abs(distanceAt(vUv + o) + distanceAt(vUv - o) - 2.0 * d0) / pixel);
          }
          float line = smoothstep(0.9, 2.2, bend) * (1.0 - smoothstep(fadeFrom, fadeFrom * 1.6, d0));
          gl_FragColor = vec4(mix(color.rgb, ink, line * 0.9), color.a);
        }`,
    });
    this.quad = new FullScreenQuad(this.material);
    this.setSize(width, height);
  }

  setSize(width: number, height: number) {
    this.height = height;
    this.material.uniforms.resolution.value.set(width, height);
    // About one pixel at 720p, a little more at 1080p.
    this.material.uniforms.thickness.value = Math.max(1, height / 900);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const camera = this.camera as THREE.PerspectiveCamera;
    const u = this.material.uniforms;
    u.tColor.value = readBuffer.texture;
    u.tDepth.value = readBuffer.depthTexture;
    u.near.value = camera.near;
    u.far.value = camera.far;
    u.pixelAngle.value = (2 * Math.tan(((camera.fov ?? 45) * Math.PI) / 360)) / this.height;
    // Beyond about twice the distance of what the camera looks at, lines fade away.
    u.fadeFrom.value = (camera.userData.focusDistance as number | undefined) ? camera.userData.focusDistance * 2 : 60;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}
