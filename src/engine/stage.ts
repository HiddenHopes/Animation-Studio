import * as THREE from 'three';
import { isSpeaking } from './acting';
import { CameraActor, CharacterActor, PrimitiveActor, actorSignature, type Actor, type AssetLoader } from './actors';
import { characterLook, getLook } from './characters';
import { ENVIRONMENT_KEY, type EnvironmentLight } from './environment';
import { evaluateTransform } from './evaluate';
import { OUTPUT_ASPECT, activeCameraId } from './shots';
import { settingAt, settingSpans } from './setting';
import { loadPlaceModel, loadedPlaceModel } from './placeModel';
import { drawBackdrops, hasBackdrop } from './motionGraphics';
import { getProp } from './props';
import type { DrawStyle, Entity, Graphic, HeldSpan, PrimitiveEntity, Scene, TimeSpan } from './types';
import { testCharacter, type RigTest } from './rigTest';
import { flatCamera, FLAT_LIGHT, shotFraming } from './flat';
import { drawingTint, imageTexture, whenImagesReady } from './images2d';
import { WindowCamera, pictureEditorWindow, pictureShotWindow, pictureView, type PictureBody, type PictureView } from './pictureStage';
import { WIND_STRENGTH, WeatherEffect, lightningFlash, sceneLook, type SceneLook } from './weather';
import { Sky } from './sky';
import { STUDIO, WorldKit, buildWorld, getWorld, type WorldDef } from './worlds';

const DEG = Math.PI / 180;
/** In 2D, scenery wholly this far in front of what the camera looks at is left out. */
const FLAT_FRONT = 3.5;
/** How the soft light from all around (the environment map) and the hemisphere fill share the ambient light. */
const ENVIRONMENT_SHARE = 0.4;
const HEMISPHERE_SHARE = 0.4;

/**
 * The 3D world of a scene: lights, ground and one actor per entity, posed for a given time.
 * Shared by the editor viewport and the video exporter so both show exactly the same thing.
 */
export class Stage {
  readonly scene = new THREE.Scene();
  private readonly actors = new Map<string, { actor: Actor; signature: string }>();
  private readonly grid: THREE.GridHelper;
  private readonly fallbackCamera = new THREE.PerspectiveCamera(45, OUTPUT_ASPECT, 0.05, 500);
  private readonly ambient = new THREE.HemisphereLight('#ffffff', '#444455', 1.2);
  private readonly sun = new THREE.DirectionalLight('#ffffff', 2);
  private readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private readonly groundDetail = groundDetail();
  private world: { def: WorldDef; kit: WorldKit; sky: Sky | null; lamps: THREE.PointLight[]; markers: THREE.Group | null; complete: boolean } | null = null;
  private lookKey = '';
  private look: SceneLook = sceneLook(getWorld(STUDIO), 'day', 'clear');
  private readonly weather = new WeatherEffect();
  private readonly stars = starField();
  private editing = true;
  private style: DrawStyle = '3d';
  /** A background picture being shown: how its camera is matched, and the painting itself. */
  private picture: { view: PictureView; backdrop: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> } | null = null;
  private readonly pictureShot = new WindowCamera();
  private readonly pictureEditor = new WindowCamera();
  /** Scenery left out of the 2D picture just now, to show again. */
  private readonly culled = new Set<THREE.Object3D>();
  /**
   * A motion graphics background on screen: painted on a canvas shown behind everything, in place
   * of the world, with a shadow catcher so characters still stand on a floor.
   */
  private backdrop: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; catcher: THREE.Mesh } | null = null;
  private backdropOn = false;
  /** The camera of the 2D style: flat, side-on, framing what the shot's camera frames. */
  private readonly flat = new THREE.PerspectiveCamera(14, OUTPUT_ASPECT, 0.1, 500);

  constructor(
    private readonly loadAsset: AssetLoader,
    private readonly onAssetLoaded: () => void = () => {},
  ) {
    this.scene.add(this.ambient);

    this.sun.position.set(5, 10, 4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -15, right: 15, top: 15, bottom: -15 });
    this.scene.add(this.sun);

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshStandardMaterial({ roughness: 1 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(60, 60, '#5a606b', '#3a3f48');
    this.grid.position.y = 0.001;
    this.scene.add(this.grid);

    this.fallbackCamera.position.set(5, 3.5, 9);
    this.fallbackCamera.lookAt(0, 1, 0);
    this.scene.add(this.weather.root, this.stars);
    this.show({ world: STUDIO }, 0);
  }

  /** Shows the world, light and weather of `scene` at `time`, with rain, snow, lightning and wind. */
  show(scene: Pick<Scene, 'world' | 'light' | 'weather' | 'wind' | 'changes' | 'style' | 'graphics'>, time: number) {
    const setting = settingAt(scene, time);
    this.style = scene.style ?? '3d';
    this.setWorld(setting.world);
    const world = this.world!;
    const key = `${setting.world}|${setting.light}|${setting.weather}|${this.style}`;
    if (key !== this.lookKey) {
      this.lookKey = key;
      this.applyLook(sceneLook(world.def, setting.light, setting.weather));
    }
    const outdoors = !world.def.indoor;
    // Drawings (pictures, drawn characters and objects) are not lit: they take the colour of the light.
    drawingTint.copy(tintFor(setting.light, outdoors ? setting.weather : 'clear'));
    this.picture?.backdrop.material.color.copy(drawingTint);
    const wind = outdoors ? WIND_STRENGTH[setting.wind] : 0;
    this.weather.update(outdoors ? setting.weather : 'clear', wind, time);
    world.sky?.update(time, wind);
    const flash = outdoors && setting.weather === 'storm' ? lightningFlash(time) : 0;
    // 2D is lit flat, as a cartoon is coloured: mostly even light, a little sun for a soft shade side.
    const light = this.style === '2d' ? FLAT_LIGHT : { ambient: 1, sun: 1 };
    this.ambient.intensity = this.look.ambient * HEMISPHERE_SHARE * light.ambient * (1 + flash * 3);
    this.scene.environmentIntensity = this.look.ambient * ENVIRONMENT_SHARE * light.ambient * (1 + flash * 3);
    this.sun.intensity = this.look.sun * light.sun * (1 + flash * 2);
    for (const { object, amount, phase } of world.kit.swaying) {
      const sway = 0.55 * Math.sin(time * 1.6 + phase) + 0.45 * Math.sin(time * 2.7 + phase * 1.9);
      object.rotation.z = -amount * wind * (0.8 + sway);
      object.rotation.x = amount * wind * 0.3 * Math.sin(time * 1.1 + phase * 0.7);
    }
    world.kit.uniforms.uTime.value = time;
    world.kit.uniforms.uWind.value = wind;
    for (const move of world.kit.movers) move(time, wind);
    this.showBackdrop(scene.graphics, time);
  }

  /**
   * While a motion graphics background is showing, it replaces the world: the place, sky, weather
   * and lamps are hidden and the background is painted behind the characters, in its own colours.
   */
  private showBackdrop(graphics: Graphic[] | undefined, time: number) {
    const on = hasBackdrop(graphics, time);
    if (!on && !this.backdropOn) return;
    const world = this.world!;
    if (on) {
      if (!this.backdrop) {
        const canvas = document.createElement('canvas');
        canvas.width = 1600;
        canvas.height = Math.round(1600 / OUTPUT_ASPECT);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        const catcher = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.22 }));
        catcher.rotation.x = -Math.PI / 2;
        catcher.position.y = 0.002;
        catcher.receiveShadow = true;
        this.scene.add(catcher);
        this.backdrop = { canvas, texture, catcher };
      }
      const { canvas, texture } = this.backdrop;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      drawBackdrops(ctx, graphics, time, canvas.width, canvas.height);
      texture.needsUpdate = true;
      this.scene.background = texture;
      this.scene.fog = null;
    }
    world.kit.root.visible = !on;
    for (const lamp of world.lamps) lamp.visible = !on;
    if (world.sky) world.sky.mesh.visible = !on && !this.picture;
    this.stars.visible = !on && this.look.stars && !this.picture;
    this.ground.visible = !on && !this.picture;
    this.weather.root.visible = !on;
    if (this.picture) this.picture.backdrop.visible = !on;
    if (this.backdrop) this.backdrop.catcher.visible = on;
    this.scene.userData.exactColours = on || !!this.picture;
    // Back to the world: its own sky colour and haze.
    if (!on) this.applyLook(this.look);
    this.backdropOn = on;
  }

  /** Builds a world's scenery; does nothing if it is already shown. */
  private setWorld(id: string) {
    const def = getWorld(id);
    if (this.world?.def === def) return;
    this.disposeWorld();
    const kit = new WorldKit();
    buildWorld(def, kit);
    // An imported scene's model loads from the asset store; the world is built again once it has.
    const complete = !def.place || !!loadedPlaceModel(def.place.assetId);
    if (def.place && !complete) {
      void loadPlaceModel(def.place.assetId, this.loadAsset).then((model) => {
        if (model && this.world?.def === def && !this.world.complete) {
          this.disposeWorld();
          this.onAssetLoaded();
        }
      });
    }
    const markers = def.place ? spotMarkers(def) : null;
    if (markers) {
      markers.visible = this.editing;
      this.scene.add(markers);
    }
    // The model has its own floor: the stage's ground stays just below it.
    this.ground.position.y = def.place ? -0.03 : 0;
    const picture = def.place?.picture;
    if (picture) {
      const view = pictureView(picture);
      const backdrop = new THREE.Mesh(
        new THREE.PlaneGeometry(view.backdrop.width, view.backdrop.height),
        new THREE.MeshBasicMaterial({ map: imageTexture(def.place!.assetId), toneMapped: false, fog: false, depthWrite: false }),
      );
      backdrop.position.copy(view.backdrop.centre);
      backdrop.renderOrder = -10;
      this.scene.add(backdrop);
      this.picture = { view, backdrop };
    }
    // The painting is the ground and the sky; its colours are shown as painted.
    this.ground.visible = !picture;
    this.scene.userData.exactColours = !!picture;
    const lamps = kit.glows.map(({ position, color }) => {
      const lamp = new THREE.PointLight(color, 0, 9, 1.6);
      lamp.position.set(...position);
      return lamp;
    });
    this.scene.add(kit.root, ...lamps);
    this.world = { def, kit, sky: null, lamps, markers, complete };
    this.lookKey = '';
    this.grid.visible = this.editing && def.grid;
    // Outdoors and in rooms the floor gets a gentle mottling; the studio floor stays clean.
    this.ground.material.map = def.grid ? null : this.groundDetail;
    this.ground.material.needsUpdate = true;
  }

  private applyLook(look: SceneLook) {
    const world = this.world!;
    if (world.sky) this.disposeSky(world.sky);
    world.sky = new Sky(look);
    this.scene.add(world.sky.mesh);
    this.look = look;
    this.scene.background = new THREE.Color(look.horizon);
    // A flat 2D picture has no haze: the far camera would also fog everything.
    this.scene.fog = look.fog && this.style !== '2d' ? new THREE.Fog(look.horizon, ...look.fog) : null;
    this.ground.material.color.set(look.ground);
    for (const m of world.kit.groundTinted) m.color.set(look.ground);
    this.ambient.color.set(look.ambientSky);
    this.ambient.groundColor.set(look.ground).multiplyScalar(0.6);
    this.sun.color.set(look.sunColor);
    this.sun.position.set(...look.sunPosition);
    for (const lamp of world.lamps) lamp.intensity = look.lamps * 7;
    // Lit bulbs and flames shine brighter than white, so the High quality glow picks them up.
    for (const { material, color } of world.kit.glowing) material.color.copy(color).multiplyScalar(0.85 + 2.6 * look.lamps);
    this.stars.visible = look.stars && !this.picture;
    world.sky!.mesh.visible = !this.picture;
    const environment: EnvironmentLight = {
      key: [look.ambientSky, look.horizon, look.ground, look.sunColor, ...look.sunPosition].join('|'),
      sky: look.ambientSky,
      horizon: look.horizon,
      ground: look.ground,
      sunColor: look.sunColor,
      sunPosition: look.sunPosition,
    };
    this.scene.userData[ENVIRONMENT_KEY] = environment;
  }

  private disposeSky(sky: Sky) {
    this.scene.remove(sky.mesh);
    sky.dispose();
  }

  private disposeWorld() {
    if (!this.world) return;
    this.culled.clear();
    if (this.picture) {
      this.scene.remove(this.picture.backdrop);
      this.picture.backdrop.geometry.dispose();
      this.picture.backdrop.material.dispose();
      this.picture = null;
    }
    this.scene.remove(this.world.kit.root, ...this.world.lamps);
    this.world.kit.dispose();
    if (this.world.markers) {
      this.scene.remove(this.world.markers);
      disposeMarkers(this.world.markers);
    }
    if (this.world.sky) this.disposeSky(this.world.sky);
    this.world = null;
  }
  /**
   * Poses every entity for `time`. Objects in `keep` are left alone, e.g. while the user drags them.
   * A `test` plays a move on one character, looping, in its place, whatever the timeline says.
   */
  update(entities: Entity[], time: number, keep?: ReadonlySet<THREE.Object3D>, test?: RigTest | null) {
    this.syncActors(entities);
    this.showBones(test?.bones ? test.entityId : null);
    // Who is talking, so the others listen.
    const talking = entities.filter((e) => e.kind === 'character' && isSpeaking(e, time) && !isOffstage(e, time)).map((e) => e.id);
    // Carried props go last, once the hands that carry them are posed.
    const carried: { entity: PrimitiveEntity; span: HeldSpan }[] = [];
    for (const entity of entities) {
      const span = entity.kind === 'primitive' ? heldAt(entity, time) : undefined;
      if (span && entity.kind === 'primitive') {
        carried.push({ entity, span });
        continue;
      }
      const { actor } = this.actors.get(entity.id)!;
      const target = entity.kind === 'primitive' && entity.attachTo ? entity.attachTo : null;
      const parent = (target && this.actors.get(target.entityId)?.actor.boneNode(target.bone)) || this.scene;
      if (actor.root.parent !== parent) parent.add(actor.root);

      const testing = test?.entityId === entity.id && entity.kind === 'character' && actor instanceof CharacterActor;
      actor.root.visible = testing || !(entity.kind !== 'camera' && isOffstage(entity, time));
      if (!keep?.has(actor.root)) {
        const { position, rotation, scale } = evaluateTransform(entity, time);
        actor.root.position.set(...position);
        actor.root.rotation.set(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG);
        actor.root.scale.set(...scale);
      }
      if (testing) {
        const tried = testCharacter(entity, test.motion, (performance.now() - test.since) / 1000, actor.bodyPlan(entity));
        actor.update(tried.entity, tried.time);
      } else actor.update(entity, time, { listening: talking.some((id) => id !== entity.id) });
    }
    for (const { entity, span } of carried) this.carry(entity, span, entities, time);
  }

  /** Puts a carried prop in its carrier's hand (or between both hands), upright and facing their way. */
  private carry(entity: PrimitiveEntity, span: HeldSpan, entities: Entity[], time: number) {
    const { actor } = this.actors.get(entity.id)!;
    const carrier = this.actors.get(span.characterId)?.actor;
    const who = entities.find((e) => e.id === span.characterId);
    if (actor.root.parent !== this.scene) this.scene.add(actor.root);
    actor.update(entity, time);
    if (!carrier || !who || who.kind !== 'character') {
      actor.root.visible = false;
      return;
    }
    actor.root.visible = carrier.root.visible;
    carrier.root.updateMatrixWorld(true);
    const hands = (span.hand === 'both' ? ['leftHand', 'rightHand'] : [`${span.hand}Hand`]) as ('leftHand' | 'rightHand')[];
    const palm = new THREE.Vector3();
    let found = 0;
    for (const hand of hands) {
      const node = carrier.boneNode(hand);
      if (!node) continue;
      palm.add(node.getWorldPosition(new THREE.Vector3()));
      found++;
    }
    if (!found) carrier.root.getWorldPosition(palm).setY(1);
    else palm.divideScalar(found);
    // Four-legged animals carry things in their mouths.
    const mouth = who.source.type === 'look' ? getLook(who.source.look).mouth : undefined;
    const head = mouth && carrier.boneNode('head');
    if (mouth && head) palm.copy(head.localToWorld(new THREE.Vector3(...mouth)));
    const yaw = carrier.root.rotation.y;
    const def = getProp(entity.prop);
    const scale = evaluateTransform(entity, time).scale;
    // The grip point of the prop sits a little in front of the wrist, in the palm.
    const grip = new THREE.Vector3(...(def?.grip ?? [0, 0, 0])).multiply(new THREE.Vector3(...scale));
    const inPalm = (mouth ? new THREE.Vector3() : new THREE.Vector3(0, -0.02, span.hand === 'both' ? 0.08 : 0.05)).sub(grip).applyAxisAngle(UP, yaw);
    actor.root.position.copy(palm).add(inPalm);
    actor.root.rotation.set(0, yaw, 0);
    actor.root.scale.set(...scale);
  }

  private bones: { id: string; root: THREE.Object3D; helper: THREE.SkeletonHelper } | null = null;

  /** Draws one character's skeleton over it (null: none), in front of everything so it is never hidden. */
  private showBones(id: string | null) {
    const root = id ? this.actors.get(id)?.actor.root : undefined;
    if (this.bones && this.bones.id === id && this.bones.root === root) return;
    if (this.bones) {
      this.scene.remove(this.bones.helper);
      this.bones.helper.dispose();
      this.bones = null;
    }
    if (!id || !root) return;
    const helper = new THREE.SkeletonHelper(root);
    const material = helper.material as THREE.LineBasicMaterial;
    material.depthTest = false;
    material.transparent = true;
    helper.renderOrder = 20;
    this.scene.add(helper);
    this.bones = { id, root, helper };
  }

  /** Advances things that move on their own, like VRM hair and clothes. */
  tick(dt: number) {
    for (const { actor } of this.actors.values()) actor.tick(dt);
  }

  /** Resolves once every model is loaded: the characters', and with `scene`, every imported place it shows. */
  async whenReady(scene?: Pick<Scene, 'world' | 'light' | 'weather' | 'wind' | 'changes' | 'duration'>): Promise<void> {
    const places = scene ? [...new Set(settingSpans(scene).map((s) => getWorld(s.setting.world).place?.assetId))].filter((id): id is string => !!id) : [];
    await Promise.all([...[...this.actors.values()].map((a) => a.actor.ready), ...places.map((id) => loadPlaceModel(id, this.loadAsset)), whenImagesReady()]);
    // A place shown before its model had loaded is built again on the next show().
    if (this.world && !this.world.complete && this.world.def.place && loadedPlaceModel(this.world.def.place.assetId)) this.disposeWorld();
  }

  root(id: string): THREE.Object3D | undefined {
    return this.actors.get(id)?.actor.root;
  }

  roots(): THREE.Object3D[] {
    return [...this.actors.values()].map((a) => a.actor.root);
  }

  /** Grid and camera markings are for editing only; the finished video leaves them out. */
  setEditorMarkings(visible: boolean) {
    this.editing = visible;
    this.grid.visible = visible && (this.world?.def.grid ?? true);
    if (this.world?.markers) this.world.markers.visible = visible;
    for (const { actor } of this.actors.values()) if (actor instanceof CameraActor) actor.helper.visible = visible;
  }

  /** The camera filming at `time`, with matrices up to date and the 16:9 frame applied. */
  /**
   * Finds characters' heads in the picture a camera takes, for graphics that follow them: fractions
   * across and down the frame, or null when the character is hidden or behind the camera. Call after
   * the frame is drawn, so the characters' bones are where the picture shows them.
   */
  locator(camera: THREE.Camera): (id: string) => [number, number] | null {
    const p = new THREE.Vector3();
    const toCamera = new THREE.Vector3();
    const forward = new THREE.Vector3();
    return (id) => {
      const actor = this.actors.get(id)?.actor;
      if (!actor || !shownInScene(actor.root)) return null;
      const head = actor.boneNode('head');
      const scale = actor.root.getWorldScale(toCamera).y;
      if (head) head.getWorldPosition(p);
      else actor.root.getWorldPosition(p).add(new THREE.Vector3(0, 1.5 * scale, 0));
      // The top of the head, a little above the head bone.
      p.y += 0.16 * scale;
      camera.getWorldDirection(forward);
      if (toCamera.copy(p).sub(camera.getWorldPosition(new THREE.Vector3())).dot(forward) <= 0) return null;
      p.project(camera);
      return [(p.x + 1) / 2, (1 - p.y) / 2];
    };
  }

  shotCamera(scene: Scene, time: number): THREE.PerspectiveCamera {
    const id = activeCameraId(scene, time);
    const actor = id ? this.actors.get(id)?.actor : undefined;
    const camera = actor instanceof CameraActor ? actor.camera : this.fallbackCamera;
    camera.updateMatrixWorld(true);
    if (this.picture) {
      // In a picture the camera is matched to it; the shot becomes a pan and zoom inside it, round
      // the characters the shot's camera sees (everyone, if it sees nobody).
      const { height } = shotFraming(camera, this.subjects(scene));
      const bodies = this.bodies(scene);
      const seen = bodies.filter((b) => {
        const p = new THREE.Vector3(b.x, (b.top + b.bottom) / 2, b.z).project(camera);
        return p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.2;
      });
      return this.pictureShot.look(this.picture.view.camera, pictureShotWindow(this.picture.view, seen.length ? seen : bodies, height < 1.5 && seen.length === 1));
    }
    if ((scene.style ?? '3d') !== '2d') {
      if (this.culled.size) this.cullFlat(null);
      return camera;
    }
    // In 2D the shot keeps its framing (where it looks, how much it shows) but is seen flat and side-on.
    const flat = flatCamera(camera, this.subjects(scene), this.flat);
    this.cullFlat(flat.userData.focusZ);
    return flat;
  }

  /** Where the characters on stage are (a metre up, about their middle), for framing shots. */
  private subjects(scene: Scene): THREE.Vector3[] {
    return scene.entities
      .filter((e) => e.kind === 'character')
      .map((e) => this.actors.get(e.id)?.actor.root)
      .filter((root): root is THREE.Object3D => !!root && root.visible)
      .map((root) => root.getWorldPosition(new THREE.Vector3()).setY(root.position.y + 1));
  }

  /** The characters on stage, standing: where, and from their feet to the top of their head. */
  private bodies(scene: Scene): PictureBody[] {
    return scene.entities.flatMap((e) => {
      const root = e.kind === 'character' ? this.actors.get(e.id)?.actor.root : undefined;
      if (e.kind !== 'character' || !root?.visible) return [];
      const at = root.getWorldPosition(new THREE.Vector3());
      const tall = (characterLook(e).faceHeight / 0.88) * root.scale.y;
      return [{ x: at.x, z: at.z, bottom: at.y, top: at.y + tall }];
    });
  }

  /** In a background picture, the editor's camera: matched to the picture, as wide as the panel. Null elsewhere. */
  pictureCamera(aspect: number): THREE.PerspectiveCamera | null {
    if (!this.picture) return null;
    return this.pictureEditor.look(this.picture.view.camera, pictureEditorWindow(this.picture.view, aspect));
  }

  /**
   * The 2D picture is seen from far in front, so scenery that stands between the audience and the
   * action (more than a few metres in front of what the camera looks at) is left out, as is grass:
   * a drawn ground is plain colour. With null, everything shows again (3D).
   */
  cullFlat(focusZ: number | null) {
    for (const o of this.culled) o.visible = true;
    this.culled.clear();
    const kit = this.world?.kit;
    if (!kit || focusZ === null) return;
    const hide = (o: THREE.Object3D) => {
      if (!o.visible) return;
      o.visible = false;
      this.culled.add(o);
    };
    const root = kit.root;
    if (!root.userData.flatHidden) {
      const marked: THREE.Object3D[] = [];
      root.traverse((o) => {
        if (o.userData.flatHidden) marked.push(o);
      });
      root.userData.flatHidden = marked;
    }
    for (const o of root.userData.flatHidden as THREE.Object3D[]) hide(o);
    for (const child of root.children) {
      const box: THREE.Box3 = (child.userData.flatBox ??= new THREE.Box3().setFromObject(child));
      if (!box.isEmpty() && box.min.z > focusZ + FLAT_FRONT) hide(child);
    }
  }

  dispose() {
    for (const id of [...this.actors.keys()]) this.removeActor(id);
    this.disposeWorld();
    this.weather.dispose();
    if (this.backdrop) {
      this.backdrop.texture.dispose();
      this.backdrop.catcher.geometry.dispose();
      (this.backdrop.catcher.material as THREE.Material).dispose();
    }
    this.stars.geometry.dispose();
    this.stars.material.dispose();
    this.groundDetail.dispose();
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    // The sun's shadow map (2048²) and the editing grid.
    this.sun.dispose();
    this.grid.dispose();
  }

  private syncActors(entities: Entity[]) {
    const wanted = new Map(entities.map((e) => [e.id, actorSignature(e)]));
    for (const [id, { signature }] of this.actors) {
      if (wanted.get(id) !== signature) this.removeActor(id);
    }
    for (const entity of entities) {
      if (this.actors.has(entity.id)) continue;
      const actor =
        entity.kind === 'primitive'
          ? new PrimitiveActor(entity)
          : entity.kind === 'camera'
            ? new CameraActor()
            : new CharacterActor(entity, this.loadAsset, this.onAssetLoaded);
      actor.root.userData.entityId = entity.id;
      if (actor instanceof CameraActor) actor.helper.visible = this.editing;
      this.scene.add(actor.root);
      this.actors.set(entity.id, { actor, signature: wanted.get(entity.id)! });
    }
  }

  private removeActor(id: string) {
    const { actor } = this.actors.get(id)!;
    // Props attached to this actor's bones go back to the scene until the next update re-parents them.
    for (const other of this.actors.values()) {
      if (other.actor !== actor && actor.root.getObjectById(other.actor.root.id)) this.scene.add(other.actor.root);
    }
    actor.root.removeFromParent();
    actor.dispose();
    this.actors.delete(id);
  }
}

/** Whether a character or prop is out of the picture at `time` (in another scene, or off stage). */
/** Whether an object and everything it hangs from are shown. */
function shownInScene(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

export function isOffstage(c: { offstage?: TimeSpan[] }, time: number): boolean {
  return (c.offstage ?? []).some((span) => time >= span.start - 1e-6 && time < span.end - 1e-6);
}

/** Who carries a prop at `time`, if anyone. */
export function heldAt(prop: PrimitiveEntity, time: number): HeldSpan | undefined {
  return prop.held?.find((s) => time >= s.start - 1e-6 && time < s.end - 1e-6);
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * A soft, tiling mottle (light around 1, so it only varies the ground's own colour a little) that
 * keeps a big floor from looking like flat paint. Built from wrapped value noise, so it tiles.
 */
function groundDetail(): THREE.DataTexture {
  const size = 256;
  const lattice = (cells: number, seed: number) => {
    const values = Array.from({ length: cells * cells }, (_, i) => {
      const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
      return s - Math.floor(s);
    });
    return (x: number, y: number) => {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      const u = fx - i;
      const v = fy - j;
      const su = u * u * (3 - 2 * u);
      const sv = v * v * (3 - 2 * v);
      const at = (a: number, b: number) => values[((b % cells) * cells + (a % cells)) % values.length];
      const top = at(i, j) * (1 - su) + at(i + 1, j) * su;
      const bottom = at(i, j + 1) * (1 - su) + at(i + 1, j + 1) * su;
      return top * (1 - sv) + bottom * sv;
    };
  };
  const octaves = [lattice(4, 1), lattice(16, 2), lattice(64, 3)];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = 0.5 * octaves[0](x, y) + 0.3 * octaves[1](x, y) + 0.2 * octaves[2](x, y);
      const v = Math.round(255 * (0.76 + 0.28 * n));
      const i = 4 * (y * size + x);
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(30, 30);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Stars scattered over the sky, shown on clear nights. */
function starField(): THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> {
  const positions: number[] = [];
  for (let i = 0; i < 700; i++) {
    const a = Math.sin(i * 91.7) * 43758.5453;
    const b = Math.sin(i * 37.3 + 5) * 24634.6345;
    const u = a - Math.floor(a);
    const v = b - Math.floor(b);
    const theta = u * Math.PI * 2;
    const y = 0.12 + v * 0.88;
    const r = Math.sqrt(1 - y * y);
    positions.push(Math.cos(theta) * r * 140, y * 140, Math.sin(theta) * r * 140);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const stars = new THREE.Points(geometry, new THREE.PointsMaterial({ color: '#ffffff', size: 1.3, sizeAttenuation: false, fog: false }));
  stars.visible = false;
  return stars;
}
/**
 * Markers for an imported scene's spots, shown only while editing: a ring where a character stands,
 * a notch for the way they face, and the spot's name. They help when moving or adding spots.
 */
function spotMarkers(def: WorldDef): THREE.Group {
  const group = new THREE.Group();
  group.name = 'spot-markers';
  const ring = new THREE.RingGeometry(0.22, 0.27, 32).rotateX(-Math.PI / 2);
  const notch = new THREE.CircleGeometry(0.07, 3).rotateX(-Math.PI / 2);
  for (const spot of def.spots) {
    const color = spot.seat ? '#6fd1ff' : '#f3a712';
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthTest: false, fog: false });
    const marker = new THREE.Group();
    marker.position.set(spot.position[0], 0.02, spot.position[2]);
    marker.rotation.y = (spot.facing * Math.PI) / 180;
    const circle = new THREE.Mesh(ring, material);
    const arrow = new THREE.Mesh(notch, material);
    arrow.position.z = 0.36;
    marker.add(circle, arrow);
    const label = textSprite(spot.id, color);
    if (label) {
      label.position.set(0, 0.35, 0);
      marker.add(label);
    }
    for (const o of [circle, arrow]) o.renderOrder = 10;
    group.add(marker);
  }
  group.userData.shared = [ring, notch];
  return group;
}

function textSprite(text: string, color: string): THREE.Sprite | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = 'bold 40px system-ui, sans-serif';
  const width = Math.ceil(ctx.measureText(text).width) + 24;
  canvas.width = width;
  canvas.height = 56;
  ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(20, 22, 26, 0.75)';
  ctx.fillRect(0, 0, width, 56);
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 12, 29);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, fog: false }));
  sprite.scale.set((0.22 * width) / 56, 0.22, 1);
  sprite.renderOrder = 11;
  return sprite;
}

function disposeMarkers(group: THREE.Group) {
  for (const g of group.userData.shared as THREE.BufferGeometry[]) g.dispose();
  group.traverse((o) => {
    const m = (o as THREE.Mesh | THREE.Sprite).material as THREE.Material | undefined;
    if (!m) return;
    (m as THREE.SpriteMaterial).map?.dispose();
    m.dispose();
  });
}

/** The colour of the light on drawings, which are not lit: warm in the morning and evening, dark blue at night, duller in bad weather. */
function tintFor(light: string, weather: string): THREE.Color {
  const tint = new THREE.Color({ morning: '#fff0dc', day: '#ffffff', evening: '#ffcf9e', night: '#5f6f9f' }[light] ?? '#ffffff');
  if (weather === 'cloudy' || weather === 'fog') tint.multiplyScalar(0.88);
  if (weather === 'rain' || weather === 'storm') tint.multiplyScalar(0.78);
  return tint;
}
