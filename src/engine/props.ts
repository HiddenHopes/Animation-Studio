import * as THREE from 'three';
import type { Vec3 } from './types';

/*
 * Ready-made objects characters can pick up, carry, give, throw and put down. Each is built from a
 * few simple shapes, standing on the ground at its origin, at real size (metres).
 */

export interface PropModel {
  root: THREE.Object3D;
  setColor(color: string): void;
  dispose(): void;
}

export interface PropDef {
  id: string;
  name: string;
  /** Words a script may use for it. */
  words: string[];
  /** Main colour (the part a script's colour word changes). */
  color: string;
  /** Carried in both hands (a box, a cake). */
  twoHands?: boolean;
  /** The point of the object that sits in the hand, relative to its origin. */
  grip: Vec3;
  build(color: string): PropModel;
}

class PropBuilder implements PropModel {
  readonly root = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  readonly main: THREE.MeshStandardMaterial;

  constructor(color: string) {
    this.main = this.material(color);
  }

  /** Disposes a material made elsewhere with the prop. */
  track<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  material(color: string, roughness = 0.6, emissive?: string): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color, roughness, ...(emissive && { emissive, emissiveIntensity: 0.8 }) });
    this.materials.push(m);
    return m;
  }

  add(geometry: THREE.BufferGeometry, material: THREE.Material, position: Vec3, rotation: Vec3 = [0, 0, 0], scale: Vec3 = [1, 1, 1]) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    mesh.scale.set(...scale);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.root.add(mesh);
    this.geometries.push(geometry);
    return mesh;
  }

  setColor(color: string) {
    this.main.color.set(color);
  }

  /** A smooth turned shape (cup, bottle, vase) from its outline: [radius, height] pairs, bottom up. */
  lathe(outline: [number, number][], material: THREE.Material, position: Vec3 = [0, 0, 0], segments = 32) {
    return this.add(new THREE.LatheGeometry(outline.map(([r, y]) => new THREE.Vector2(r, y)), segments), material, position);
  }

  /** A flat shape from an outline in the XY plane, given depth and softly bevelled edges. */
  slab(shape: THREE.Shape, depth: number, material: THREE.Material, position: Vec3, rotation: Vec3 = [0, 0, 0], bevel = 0.006) {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 24 });
    g.translate(0, 0, -depth / 2);
    return this.add(g, material, position, rotation);
  }

  dispose() {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}

const make = (color: string, build: (b: PropBuilder) => void): PropModel => {
  const b = new PropBuilder(color);
  build(b);
  return b;
};

export const PROPS: PropDef[] = [
  {
    id: 'ball',
    name: 'Ball',
    words: ['ball', 'football', 'soccer ball', 'beach ball'],
    color: '#e8473c',
    grip: [0, 0.13, -0.08],
    build: (color) =>
      make(color, (b) => {
        // Six panels in turn, white between the coloured ones, with small caps at the poles.
        const white = b.material('#f4f2ec', 0.45);
        const shine = b.material(color, 0.45);
        b.main.roughness = 0.45;
        for (let i = 0; i < 6; i++) {
          b.add(new THREE.SphereGeometry(0.12, 8, 18, (i / 6) * Math.PI * 2, Math.PI / 3), i % 2 ? white : i === 2 ? shine : b.main, [0, 0.12, 0], [0, 0, Math.PI / 2]);
        }
        for (const sx of [-1, 1]) b.add(new THREE.SphereGeometry(0.026, 14, 8), white, [sx * 0.112, 0.12, 0], [0, 0, 0], [0.35, 1, 1]);
      }),
  },
  {
    id: 'umbrella',
    name: 'Umbrella',
    words: ['umbrella', 'brolly', 'parasol'],
    color: '#3b6fd9',
    grip: [0, 0.13, 0],
    build: (color) =>
      make(color, (b) => {
        const metal = b.material('#3a3a40', 0.35);
        const handle = b.material('#5b3a24', 0.5);
        b.add(new THREE.CylinderGeometry(0.01, 0.01, 0.98, 10), metal, [0, 0.55, 0]);
        b.add(new THREE.CylinderGeometry(0.016, 0.016, 0.14, 12), handle, [0, 0.13, 0]);
        b.add(new THREE.TorusGeometry(0.045, 0.014, 8, 16, Math.PI), handle, [0.045, 0.06, 0], [0, 0, Math.PI]);
        // Eight panels bowed between the ribs, with a scalloped edge.
        const panels = 8;
        const inner = b.material(new THREE.Color(color).multiplyScalar(0.8).getStyle(), 0.7);
        inner.side = THREE.BackSide;
        for (let i = 0; i < panels; i++) {
          const g = new THREE.SphereGeometry(0.56, 6, 10, (i / panels) * Math.PI * 2, (Math.PI * 2) / panels, 0, Math.PI * 0.42);
          const pos = g.attributes.position;
          for (let k = 0; k < pos.count; k++) {
            const x = pos.getX(k);
            const z = pos.getZ(k);
            // How far across its panel the point is (0 at a rib, 1 in the middle), so the cloth sags between ribs.
            const phi = Math.atan2(z, -x) - (i / panels) * Math.PI * 2;
            const local = ((phi % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
            const across = Math.sin((local / ((Math.PI * 2) / panels)) * Math.PI);
            const r = Math.hypot(x, z);
            pos.setY(k, pos.getY(k) * 0.55 - across * 0.03 * (r / 0.5));
          }
          g.computeVertexNormals();
          // Thin cloth shades itself in stripes, so it casts shadows on the ground but takes none.
          b.add(g, b.main, [0, 0.74, 0]).receiveShadow = false;
          const under = b.add(g.clone(), inner, [0, 0.736, 0]);
          under.receiveShadow = false;
          under.castShadow = false;
        }
        for (let i = 0; i < panels; i++) {
          const a = (i / panels) * Math.PI * 2;
          b.add(new THREE.SphereGeometry(0.008, 6, 6), metal, [Math.cos(a) * 0.5, 0.97, -Math.sin(a) * 0.5]);
        }
        b.add(new THREE.ConeGeometry(0.012, 0.08, 8), metal, [0, 1.07, 0]);
      }),
  },
  {
    id: 'book',
    name: 'Book',
    words: ['book', 'notebook', 'storybook', 'diary'],
    color: '#2f6b8a',
    grip: [0, 0.03, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.17, 0.035, 0.23), b.main, [0, 0.0175, 0]);
        b.add(new THREE.BoxGeometry(0.16, 0.028, 0.225), b.material('#f4efe2'), [0.006, 0.0175, 0]);
      }),
  },
  {
    id: 'flower',
    name: 'Flower',
    words: ['flower', 'flowers', 'rose', 'bouquet'],
    color: '#e8477c',
    grip: [0, 0.12, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.006, 0.006, 0.3, 6), b.material('#3d8a3a'), [0, 0.15, 0]);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          b.add(new THREE.SphereGeometry(0.03, 10, 8), b.main, [Math.cos(a) * 0.035, 0.31, Math.sin(a) * 0.035], [0, 0, 0], [1, 0.5, 1]);
        }
        b.add(new THREE.SphereGeometry(0.022, 10, 8), b.material('#f6d54a'), [0, 0.315, 0]);
      }),
  },
  {
    id: 'cup',
    name: 'Cup',
    words: ['cup', 'mug', 'tea', 'coffee', 'glass'],
    color: '#f2f2ee',
    grip: [0, 0.05, 0],
    build: (color) =>
      make(color, (b) => {
        b.main.roughness = 0.3;
        b.main.side = THREE.DoubleSide;
        // A mug turned in one piece: foot, wall, rounded rim and the inside down to the floor.
        b.lathe([[0, 0], [0.036, 0], [0.04, 0.004], [0.042, 0.02], [0.045, 0.09], [0.046, 0.1], [0.043, 0.102], [0.041, 0.095], [0.038, 0.02], [0, 0.014]], b.main);
        b.add(new THREE.CircleGeometry(0.04, 28), b.material('#5a3418', 0.2), [0, 0.085, 0], [-Math.PI / 2, 0, 0]);
        b.add(new THREE.TorusGeometry(0.026, 0.0075, 10, 20, Math.PI * 1.3), b.main, [0.046, 0.052, 0], [0, 0, -Math.PI * 0.65]);
      }),
  },
  {
    id: 'phone',
    name: 'Phone',
    words: ['phone', 'mobile', 'smartphone', 'cellphone', 'cell phone'],
    color: '#222228',
    grip: [0, 0.07, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.075, 0.15, 0.01), b.main, [0, 0.075, 0]);
        b.add(new THREE.BoxGeometry(0.066, 0.13, 0.002), b.material('#4a7fb5', 0.3, '#1d3550'), [0, 0.075, 0.006]);
      }),
  },
  {
    id: 'bag',
    name: 'Bag',
    words: ['bag', 'backpack', 'handbag', 'shopping bag', 'suitcase', 'schoolbag'],
    color: '#a0522d',
    grip: [0, 0.4, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.32, 0.28, 0.12), b.main, [0, 0.14, 0]);
        b.add(new THREE.TorusGeometry(0.08, 0.012, 6, 16, Math.PI), b.material('#3a2a1c'), [0, 0.28, 0]);
      }),
  },
  {
    id: 'gift',
    name: 'Gift box',
    words: ['gift', 'present', 'box', 'parcel', 'package'],
    color: '#d9493b',
    twoHands: true,
    grip: [0, 0.12, -0.12],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.3, 0.24, 0.3), b.main, [0, 0.12, 0]);
        const ribbon = b.material('#f6d54a');
        b.add(new THREE.BoxGeometry(0.31, 0.245, 0.04), ribbon, [0, 0.12, 0]);
        b.add(new THREE.BoxGeometry(0.04, 0.245, 0.31), ribbon, [0, 0.12, 0]);
        b.add(new THREE.TorusGeometry(0.04, 0.012, 6, 12), ribbon, [0, 0.26, 0], [0, Math.PI / 4, 0]);
      }),
  },
  {
    id: 'cake',
    name: 'Cake',
    words: ['cake', 'birthday cake', 'pie'],
    color: '#f2b8c6',
    twoHands: true,
    grip: [0, 0.03, -0.14],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.17, 0.17, 0.015, 24), b.material('#ffffff'), [0, 0.008, 0]);
        b.add(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 24), b.main, [0, 0.075, 0]);
        b.add(new THREE.CylinderGeometry(0.008, 0.008, 0.06, 6), b.material('#7fb3e6'), [0, 0.165, 0]);
        b.add(new THREE.SphereGeometry(0.01, 6, 6), b.material('#ffb347', 0.5, '#ff8a00'), [0, 0.2, 0]);
      }),
  },
  {
    id: 'apple',
    name: 'Apple',
    words: ['apple', 'fruit', 'orange', 'snack'],
    color: '#d9342b',
    grip: [0, 0.05, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.SphereGeometry(0.045, 16, 12), b.main, [0, 0.045, 0], [0, 0, 0], [1, 0.92, 1]);
        b.add(new THREE.CylinderGeometry(0.003, 0.003, 0.025, 5), b.material('#5b3a24'), [0, 0.095, 0]);
      }),
  },
  {
    id: 'balloon',
    name: 'Balloon',
    words: ['balloon', 'balloons'],
    color: '#e8473c',
    grip: [0, 0, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.002, 0.002, 0.8, 4), b.material('#eeeeee'), [0, 0.4, 0]);
        b.add(new THREE.SphereGeometry(0.15, 20, 14), b.material(color, 0.3), [0, 0.95, 0], [0, 0, 0], [1, 1.2, 1]);
      }),
  },
  {
    id: 'stick',
    name: 'Stick',
    words: ['stick', 'wand', 'branch', 'cane', 'magic wand', 'walking stick'],
    color: '#8a5a34',
    grip: [0, 0.08, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.012, 0.016, 0.7, 8), b.main, [0, 0.35, 0]);
      }),
  },
  {
    id: 'lantern',
    name: 'Lantern',
    words: ['lantern', 'torch', 'flashlight', 'lamp', 'candle'],
    color: '#3a3a40',
    grip: [0, 0.3, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.07, 0.08, 0.03, 12), b.main, [0, 0.015, 0]);
        b.add(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 12), b.material('#ffe7a0', 0.3, '#ffb84d'), [0, 0.11, 0]);
        b.add(new THREE.ConeGeometry(0.08, 0.06, 12), b.main, [0, 0.22, 0]);
        b.add(new THREE.TorusGeometry(0.04, 0.006, 6, 12, Math.PI), b.main, [0, 0.25, 0]);
      }),
  },
  {
    id: 'letter',
    name: 'Letter',
    words: ['letter', 'envelope', 'note', 'card', 'map', 'paper', 'ticket'],
    color: '#f4efe2',
    grip: [0, 0.06, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.2, 0.13, 0.004), b.main, [0, 0.065, 0]);
        b.add(new THREE.BoxGeometry(0.1, 0.003, 0.005), b.material('#c8423b'), [0, 0.09, 0.002]);
      }),
  },
  {
    id: 'basket',
    name: 'Basket',
    words: ['basket', 'picnic basket', 'bucket'],
    color: '#b8874f',
    grip: [0, 0.38, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.17, 0.13, 0.18, 16), b.main, [0, 0.09, 0]);
        b.add(new THREE.TorusGeometry(0.15, 0.012, 6, 20, Math.PI), b.main, [0, 0.18, 0]);
        b.add(new THREE.SphereGeometry(0.05, 10, 8), b.material('#d9342b'), [0.05, 0.19, 0]);
      }),
  },
  {
    id: 'teddy',
    name: 'Teddy bear',
    words: ['teddy', 'teddy bear', 'toy', 'doll', 'stuffed toy'],
    color: '#b5824f',
    grip: [0, 0.15, -0.06],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.SphereGeometry(0.09, 14, 10), b.main, [0, 0.1, 0], [0, 0, 0], [1, 1.15, 0.9]);
        b.add(new THREE.SphereGeometry(0.07, 14, 10), b.main, [0, 0.25, 0]);
        for (const s of [-1, 1]) {
          b.add(new THREE.SphereGeometry(0.025, 8, 6), b.main, [s * 0.05, 0.31, 0]);
          b.add(new THREE.SphereGeometry(0.03, 8, 6), b.main, [s * 0.09, 0.13, 0.02]);
          b.add(new THREE.SphereGeometry(0.01, 6, 6), b.material('#1a1a1a'), [s * 0.022, 0.265, 0.062]);
        }
        b.add(new THREE.SphereGeometry(0.025, 8, 6), b.material('#e7c9a0'), [0, 0.235, 0.06]);
      }),
  },
  {
    id: 'key',
    name: 'Key',
    words: ['key', 'keys'],
    color: '#d9b441',
    grip: [0, 0.02, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.TorusGeometry(0.02, 0.006, 6, 14), b.material(color, 0.3), [0, 0.05, 0]);
        b.add(new THREE.BoxGeometry(0.008, 0.06, 0.004), b.material(color, 0.3), [0, 0.0, 0]);
      }),
  },
  {
    id: 'sword',
    name: 'Sword',
    words: ['sword', 'blade', 'dagger', 'toy sword'],
    color: '#c9ced6',
    grip: [0, 0.06, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.014, 0.016, 0.12, 8), b.material('#5b3a24'), [0, 0.06, 0]);
        b.add(new THREE.BoxGeometry(0.14, 0.018, 0.025), b.material('#d9b441', 0.3), [0, 0.125, 0]);
        b.add(new THREE.BoxGeometry(0.035, 0.6, 0.008), b.material(color, 0.25), [0, 0.43, 0]);
        b.add(new THREE.ConeGeometry(0.0175, 0.06, 4), b.material(color, 0.25), [0, 0.76, 0], [0, Math.PI / 4, 0], [1, 1, 0.25]);
      }),
  },
  {
    id: 'banana',
    name: 'Banana',
    words: ['banana', 'bananas'],
    color: '#f2d33c',
    grip: [0, 0.02, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.TorusGeometry(0.09, 0.018, 8, 16, Math.PI * 0.75), b.main, [0, 0.11, 0], [0, 0, Math.PI * 1.12]);
        b.add(new THREE.CylinderGeometry(0.005, 0.006, 0.02, 5), b.material('#5b4a2a'), [0.075, 0.075, 0]);
      }),
  },
  {
    id: 'bottle',
    name: 'Bottle',
    words: ['bottle', 'water bottle', 'drink', 'juice', 'milk', 'potion'],
    color: '#5fb6e0',
    grip: [0, 0.1, 0],
    build: (color) =>
      make(color, (b) => {
        const glass = new THREE.MeshPhysicalMaterial({ color, roughness: 0.08, transmission: 0.35, thickness: 0.02, clearcoat: 1 });
        b.track(glass);
        b.lathe([[0, 0], [0.03, 0], [0.035, 0.006], [0.036, 0.03], [0.034, 0.05], [0.036, 0.07], [0.036, 0.15], [0.033, 0.172], [0.022, 0.195], [0.015, 0.212], [0.015, 0.222], [0, 0.222]], glass);
        b.lathe([[0.0362, 0.08], [0.0362, 0.135]], b.material('#f2f2ee', 0.6), [0, 0, 0]);
        b.lathe([[0, 0.218], [0.018, 0.218], [0.018, 0.242], [0.015, 0.246], [0, 0.246]], b.material('#f2f2ee', 0.4));
      }),
  },
  {
    id: 'icecream',
    name: 'Ice cream',
    words: ['ice cream', 'icecream', 'ice lolly', 'ice cream cone', 'lollipop'],
    color: '#f2b8c6',
    grip: [0, 0.04, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.ConeGeometry(0.035, 0.12, 14), b.material('#d9a35a'), [0, 0.06, 0], [Math.PI, 0, 0]);
        b.add(new THREE.SphereGeometry(0.038, 14, 10), b.main, [0, 0.135, 0]);
        b.add(new THREE.SphereGeometry(0.008, 6, 6), b.material('#c8323b'), [0, 0.175, 0]);
      }),
  },
  {
    id: 'pizza',
    name: 'Pizza slice',
    words: ['pizza', 'slice', 'slice of pizza'],
    color: '#e8a83a',
    grip: [0, 0.01, -0.06],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 3, 1, false, 0, Math.PI / 4), b.main, [0, 0.006, -0.08]);
        b.add(new THREE.CylinderGeometry(0.155, 0.155, 0.004, 3, 1, false, 0, Math.PI / 4), b.material('#d9452b'), [0, 0.014, -0.078]);
        for (const [x, z] of [
          [0.02, -0.02],
          [0.05, -0.05],
          [0.03, 0.02],
        ] as const) {
          b.add(new THREE.CylinderGeometry(0.012, 0.012, 0.004, 10), b.material('#a8322a'), [x, 0.018, z]);
        }
      }),
  },
  {
    id: 'sandwich',
    name: 'Sandwich',
    words: ['sandwich', 'burger', 'hamburger', 'bread', 'lunch'],
    color: '#e8c58a',
    grip: [0, 0.03, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.12, 0.02, 0.1), b.main, [0, 0.01, 0]);
        b.add(new THREE.BoxGeometry(0.125, 0.012, 0.105), b.material('#5fae4a'), [0, 0.026, 0]);
        b.add(new THREE.BoxGeometry(0.118, 0.012, 0.098), b.material('#c8423b'), [0, 0.038, 0]);
        b.add(new THREE.BoxGeometry(0.12, 0.02, 0.1), b.main, [0, 0.054, 0]);
      }),
  },
  {
    id: 'camera',
    name: 'Camera',
    words: ['camera', 'photo camera'],
    color: '#2b2b30',
    grip: [0.04, 0.04, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.13, 0.08, 0.06), b.main, [0, 0.04, 0]);
        b.add(new THREE.CylinderGeometry(0.03, 0.032, 0.04, 18), b.material('#444449'), [0, 0.04, 0.05], [Math.PI / 2, 0, 0]);
        b.add(new THREE.CylinderGeometry(0.022, 0.022, 0.002, 18), b.material('#5f86b8', 0.1), [0, 0.04, 0.071], [Math.PI / 2, 0, 0]);
        b.add(new THREE.BoxGeometry(0.02, 0.012, 0.02), b.material('#c9ced6'), [0.04, 0.086, 0]);
      }),
  },
  {
    id: 'guitar',
    name: 'Guitar',
    words: ['guitar', 'ukulele', 'banjo'],
    color: '#b5652d',
    twoHands: true,
    grip: [0, 0.35, -0.05],
    build: (color) =>
      make(color, (b) => {
        b.main.roughness = 0.35;
        // A waisted body: wide lower bout, narrow waist, smaller upper bout.
        const body = new THREE.Shape();
        const bout = (y: number, mid: number, half: number, wide: number) => wide * Math.sqrt(Math.max(0, 1 - ((y - mid) / half) ** 2));
        const width = (y: number) => Math.max(bout(y, 0.165, 0.165, 0.17), bout(y, 0.375, 0.125, 0.128));
        const pts: THREE.Vector2[] = [];
        const N = 40;
        for (let i = 0; i <= N; i++) {
          const y = 0.25 * (1 - Math.cos((i / N) * Math.PI));
          pts.push(new THREE.Vector2(width(y), y));
        }
        for (let i = N - 1; i > 0; i--) pts.push(new THREE.Vector2(-pts[i].x, pts[i].y));
        body.setFromPoints(pts);
        b.slab(body, 0.07, b.main, [0, 0.03, 0]);
        const dark = b.material('#2b1d14', 0.4);
        b.add(new THREE.CircleGeometry(0.042, 28), dark, [0, 0.39, 0.042]);
        b.add(new THREE.TorusGeometry(0.048, 0.004, 6, 28), b.material('#e8d9b0', 0.4), [0, 0.39, 0.042]);
        b.add(new THREE.BoxGeometry(0.09, 0.018, 0.01), dark, [0, 0.14, 0.044]);
        const neck = b.material('#5b3a24', 0.5);
        b.add(new THREE.BoxGeometry(0.048, 0.42, 0.024), neck, [0, 0.72, 0.01]);
        b.add(new THREE.BoxGeometry(0.044, 0.42, 0.004), b.material('#2b1d14', 0.5), [0, 0.72, 0.024]);
        for (let f = 1; f <= 8; f++) b.add(new THREE.BoxGeometry(0.046, 0.002, 0.003), b.material('#c9ced6', 0.3), [0, 0.53 + f * 0.045, 0.027]);
        b.add(new THREE.BoxGeometry(0.066, 0.12, 0.022), b.material('#3a2a1c', 0.5), [0, 0.99, 0.005], [0.15, 0, 0]);
        for (const s of [-1, 1]) for (let k = 0; k < 3; k++) b.add(new THREE.CylinderGeometry(0.005, 0.005, 0.02, 8), b.material('#d9d9d9', 0.3), [s * 0.04, 0.96 + k * 0.035, 0.005], [0, 0, Math.PI / 2]);
        const string = b.material('#e8e8e8', 0.2);
        for (let k = 0; k < 6; k++) b.add(new THREE.CylinderGeometry(0.0008, 0.0008, 0.79, 4), string, [-0.0125 + k * 0.005, 0.54, 0.03]);
      }),
  },
  {
    id: 'microphone',
    name: 'Microphone',
    words: ['microphone', 'mic', 'mike'],
    color: '#2b2b30',
    grip: [0, 0.06, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.018, 0.013, 0.15, 12), b.main, [0, 0.075, 0]);
        b.add(new THREE.SphereGeometry(0.03, 14, 10), b.material('#b0b5bc', 0.35), [0, 0.17, 0]);
      }),
  },
  {
    id: 'hammer',
    name: 'Hammer',
    words: ['hammer', 'tool', 'tools', 'wrench', 'spanner', 'screwdriver'],
    color: '#c8423b',
    grip: [0, 0.07, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.014, 0.016, 0.3, 8), b.main, [0, 0.15, 0]);
        b.add(new THREE.BoxGeometry(0.12, 0.035, 0.035), b.material('#8a8f98', 0.3), [0.02, 0.31, 0]);
      }),
  },
  {
    id: 'broom',
    name: 'Broom',
    words: ['broom', 'broomstick', 'mop', 'brush'],
    color: '#c9a050',
    grip: [0, 0.8, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.014, 0.014, 1.2, 8), b.material('#8a5a34'), [0, 0.75, 0]);
        b.add(new THREE.ConeGeometry(0.09, 0.22, 14), b.main, [0, 0.11, 0], [0, 0, 0], [1, 1, 0.45]);
      }),
  },
  {
    id: 'kite',
    name: 'Kite',
    words: ['kite'],
    color: '#e8473c',
    grip: [0, 0, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.002, 0.002, 1.2, 4), b.material('#eeeeee'), [0, 0.6, 0]);
        b.add(new THREE.CylinderGeometry(0.3, 0.3, 0.008, 4), b.main, [0, 1.45, 0], [Math.PI / 2, 0, 0], [0.75, 1, 1.2]);
        for (let i = 0; i < 4; i++) b.add(new THREE.BoxGeometry(0.05, 0.03, 0.005), b.material('#f6d54a'), [0.02 * (i % 2), 1.08 - i * 0.07, 0]);
      }),
  },
  {
    id: 'crown',
    name: 'Crown',
    words: ['crown', 'tiara'],
    color: '#e6b93a',
    grip: [0, 0.03, -0.08],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.09, 0.085, 0.06, 20, 1, true), b.material(color, 0.25), [0, 0.03, 0]);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          b.add(new THREE.ConeGeometry(0.018, 0.05, 6), b.material(color, 0.25), [Math.sin(a) * 0.088, 0.085, Math.cos(a) * 0.088]);
          b.add(new THREE.SphereGeometry(0.008, 6, 6), b.material(i % 2 ? '#d9342b' : '#3b6fd9', 0.2), [Math.sin(a) * 0.092, 0.03, Math.cos(a) * 0.092]);
        }
      }),
  },
  {
    id: 'trophy',
    name: 'Trophy',
    words: ['trophy', 'prize', 'award', 'medal', 'gold cup'],
    color: '#e6b93a',
    grip: [0, 0.08, 0],
    build: (color) =>
      make(color, (b) => {
        const gold = b.material(color, 0.22);
        gold.metalness = 0.85;
        gold.side = THREE.DoubleSide;
        b.add(new THREE.BoxGeometry(0.11, 0.045, 0.11), b.material('#3a2a1c', 0.5), [0, 0.0225, 0]);
        b.add(new THREE.BoxGeometry(0.06, 0.016, 0.002), gold, [0, 0.023, 0.0555]);
        // Foot, stem with a knot, and a deep bowl with a rolled rim, all turned in one piece.
        b.lathe([[0, 0.045], [0.04, 0.045], [0.034, 0.055], [0.012, 0.065], [0.01, 0.1], [0.02, 0.11], [0.01, 0.12], [0.012, 0.135], [0.05, 0.16], [0.068, 0.2], [0.072, 0.245], [0.076, 0.25], [0.068, 0.248], [0.064, 0.2], [0.046, 0.165], [0, 0.155]], gold);
        for (const s of [-1, 1]) b.add(new THREE.TorusGeometry(0.035, 0.006, 8, 16, Math.PI * 1.1), gold, [s * 0.07, 0.205, 0], [0, 0, s > 0 ? -Math.PI * 0.55 : Math.PI * 0.45]);
      }),
  },
  {
    id: 'laptop',
    name: 'Laptop',
    words: ['laptop', 'computer', 'tablet', 'ipad'],
    color: '#9aa0a8',
    twoHands: true,
    grip: [0, 0.01, -0.1],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.32, 0.015, 0.22), b.main, [0, 0.0075, 0]);
        b.add(new THREE.BoxGeometry(0.32, 0.21, 0.01), b.main, [0, 0.11, -0.115], [-0.25, 0, 0]);
        b.add(new THREE.BoxGeometry(0.29, 0.18, 0.002), b.material('#4a7fb5', 0.3, '#1d3550'), [0, 0.112, -0.108], [-0.25, 0, 0]);
      }),
  },
  {
    id: 'newspaper',
    name: 'Newspaper',
    words: ['newspaper', 'magazine', 'comic', 'comic book'],
    color: '#ecebe4',
    grip: [0, 0.15, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.BoxGeometry(0.3, 0.4, 0.006), b.main, [0, 0.2, 0]);
        b.add(new THREE.BoxGeometry(0.26, 0.05, 0.002), b.material('#2b2b30'), [0, 0.35, 0.004]);
        for (let i = 0; i < 5; i++) b.add(new THREE.BoxGeometry(0.11, 0.012, 0.002), b.material('#8a8a8a'), [-0.065, 0.28 - i * 0.045, 0.004]);
        b.add(new THREE.BoxGeometry(0.11, 0.12, 0.002), b.material('#8fa3b8'), [0.065, 0.22, 0.004]);
      }),
  },
  {
    id: 'pencil',
    name: 'Pencil',
    words: ['pencil', 'pen', 'crayon', 'paintbrush', 'paint brush', 'chalk'],
    color: '#f2c93a',
    grip: [0, 0.06, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.006, 0.006, 0.15, 6), b.main, [0, 0.085, 0]);
        b.add(new THREE.ConeGeometry(0.006, 0.02, 6), b.material('#e2c08a'), [0, 0.17, 0]);
        b.add(new THREE.CylinderGeometry(0.0062, 0.0062, 0.012, 6), b.material('#e88aa0'), [0, 0.006, 0]);
      }),
  },
  {
    id: 'fish',
    name: 'Fish',
    words: ['fish', 'goldfish'],
    color: '#8fa3b8',
    grip: [0, 0.03, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.SphereGeometry(0.05, 14, 10), b.main, [0, 0.05, 0], [0, 0, 0], [1.9, 0.9, 0.45]);
        b.add(new THREE.ConeGeometry(0.04, 0.05, 4), b.main, [-0.11, 0.05, 0], [0, 0, Math.PI / 2], [1, 1, 0.3]);
        for (const s of [-1, 1]) b.add(new THREE.SphereGeometry(0.007, 6, 6), b.material('#1a1a1a'), [0.07, 0.06, s * 0.02]);
      }),
  },
  {
    id: 'bone',
    name: 'Bone',
    words: ['bone', 'dog bone', 'chew toy'],
    color: '#f0ead8',
    grip: [0, 0.02, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.16, 8), b.main, [0, 0.02, 0], [0, 0, Math.PI / 2]);
        for (const x of [-0.085, 0.085]) for (const z of [-0.015, 0.015]) b.add(new THREE.SphereGeometry(0.02, 8, 6), b.main, [x, 0.02, z]);
      }),
  },
  {
    id: 'carrot',
    name: 'Carrot',
    words: ['carrot', 'carrots', 'vegetable', 'vegetables'],
    color: '#ef8a2c',
    grip: [0, 0.08, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.ConeGeometry(0.022, 0.17, 10), b.main, [0, 0.085, 0], [Math.PI, 0, 0]);
        for (const a of [-0.4, 0, 0.4]) b.add(new THREE.ConeGeometry(0.008, 0.06, 5), b.material('#4f9a3a'), [Math.sin(a) * 0.012, 0.2, 0], [0, 0, a]);
      }),
  },
  {
    id: 'shovel',
    name: 'Shovel',
    words: ['shovel', 'spade', 'rake'],
    color: '#5f86b8',
    grip: [0, 0.7, 0],
    build: (color) =>
      make(color, (b) => {
        b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.8, 8), b.material('#8a5a34'), [0, 0.6, 0]);
        b.add(new THREE.BoxGeometry(0.16, 0.2, 0.012), b.material(color, 0.35), [0, 0.12, 0]);
        b.add(new THREE.BoxGeometry(0.12, 0.02, 0.03), b.material('#3a2a1c'), [0, 1.0, 0]);
      }),
  },
];

const BY_ID = new Map(PROPS.map((p) => [p.id, p]));
/** The user's drawn (2D) objects, as props with ids "image:<file id>". */
let drawnProps: PropDef[] = [];

export function setDrawnProps(props: PropDef[]) {
  drawnProps = props;
}

/** Every prop: the built-in ones, then the user's drawn objects. */
export const allProps = (): PropDef[] => [...PROPS, ...drawnProps];

/** What a script calls a prop: its id, or for the user's own drawn object its name ("birthday cake"). */
export const propWord = (p: PropDef): string => (p.id.includes(':') ? p.words[0] : p.id);

export const getProp = (id: string | undefined) => (id ? (BY_ID.get(id) ?? drawnProps.find((p) => p.id === id)) : undefined);

/** The prop a phrase names, e.g. "the red ball" → ball. Longest word wins, so "teddy bear" beats "bear". */
export function findProp(phrase: string): PropDef | undefined {
  const text = ` ${phrase.toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;
  let best: { prop: PropDef; length: number } | undefined;
  // The user's own objects first, so on a tie "cake" is the cake they drew.
  for (const prop of [...drawnProps, ...PROPS]) {
    for (const word of [prop.id, ...prop.words]) {
      if (text.includes(` ${word} `) && (!best || word.length > best.length)) best = { prop, length: word.length };
    }
  }
  return best?.prop;
}
