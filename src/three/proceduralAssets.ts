import * as THREE from 'three';
import { VehicleType } from '../shared/parking';

export function detectSoftwareGl(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function isWebGLAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export function makeTextTexture(
  text: string,
  options: {
    bg?: string;
    fg?: string;
    border?: string;
    width?: number;
    height?: number;
    font?: string;
  } = {},
): THREE.CanvasTexture {
  const width = options.width ?? 256;
  const height = options.height ?? 96;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  if (options.bg && options.bg !== 'transparent') {
    ctx.fillStyle = options.bg;
    ctx.fillRect(0, 0, width, height);
  }
  if (options.border) {
    ctx.strokeStyle = options.border;
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, width - 8, height - 8);
  }
  ctx.fillStyle = options.fg ?? '#ffffff';
  ctx.font = options.font ?? '700 34px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function buildAsphaltTexture(isDark: boolean, maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isDark ? '#0D1726' : '#3A4656';
  ctx.fillRect(0, 0, size, size);

  // Subtle mineral aggregate grain
  for (let i = 0; i < 4500; i++) {
    const x = (i * 73) % size;
    const y = (i * 137 + Math.floor(i / 7) * 19) % size;
    const v = (i % 5) * 8 + (isDark ? 18 : 66);
    ctx.fillStyle = `rgba(${v}, ${v + 8}, ${v + 18}, 0.28)`;
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(12, 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

export function buildCompositeVehicle(
  type: VehicleType,
  colourHex: string,
  options: { ghost?: boolean; detailed?: boolean } = {},
): THREE.Group {
  const group = new THREE.Group();
  const isGhost = Boolean(options.ghost);
  const detailed = options.detailed ?? true;

  const bodyMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: colourHex,
        emissive: colourHex,
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.34,
        roughness: 0.35,
        metalness: 0.2,
        depthWrite: false,
      })
    : new THREE.MeshPhysicalMaterial({
        color: colourHex,
        roughness: 0.24,
        metalness: 0.45,
        clearcoat: 0.85,
        clearcoatRoughness: 0.14,
      });

  const trimMat = new THREE.MeshStandardMaterial({
    color: '#1E293B',
    roughness: 0.72,
    metalness: 0.15,
    transparent: isGhost,
    opacity: isGhost ? 0.3 : 1,
    depthWrite: !isGhost,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#0F172A',
    roughness: 0.08,
    metalness: 0.85,
    transparent: isGhost,
    opacity: isGhost ? 0.25 : 0.92,
    depthWrite: !isGhost,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.88,
    metalness: 0.05,
    transparent: isGhost,
    opacity: isGhost ? 0.32 : 1,
    depthWrite: !isGhost,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: '#CBD5E1',
    roughness: 0.25,
    metalness: 0.88,
    transparent: isGhost,
    opacity: isGhost ? 0.3 : 1,
    depthWrite: !isGhost,
  });

  const headLightMat = new THREE.MeshStandardMaterial({
    color: '#F8FAFC',
    emissive: '#E0F2FE',
    emissiveIntensity: isGhost ? 0.35 : 1.5,
    roughness: 0.1,
    transparent: isGhost,
    opacity: isGhost ? 0.45 : 1,
  });

  const tailLightMat = new THREE.MeshStandardMaterial({
    color: '#EF4444',
    emissive: '#DC2626',
    emissiveIntensity: isGhost ? 0.3 : 1.1,
    roughness: 0.2,
    transparent: isGhost,
    opacity: isGhost ? 0.45 : 1,
  });

  if (type === 'motorbike') {
    // 2-wheeler composite group (wheels, frame, tank, seat, handlebars, headlight)
    const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.14, 16);
    wheelGeo.rotateZ(Math.PI / 2);

    const frontWheel = new THREE.Mesh(wheelGeo, tireMat);
    frontWheel.position.set(0, 0.32, 0.68);
    const rearWheel = new THREE.Mesh(wheelGeo, tireMat);
    rearWheel.position.set(0, 0.32, -0.68);

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 1.15), trimMat);
    chassis.position.set(0, 0.44, 0);

    const tank = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.56), bodyMat);
    tank.position.set(0, 0.68, 0.18);

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.62), trimMat);
    seat.position.set(0, 0.64, -0.35);

    const handleBar = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.06, 0.08), rimMat);
    handleBar.position.set(0, 0.92, 0.46);

    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.08), headLightMat);
    headlight.position.set(0, 0.78, 0.62);

    const taillight = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.06), tailLightMat);
    taillight.position.set(0, 0.62, -0.72);

    group.add(frontWheel, rearWheel, chassis, tank, seat, handleBar, headlight, taillight);
    if (!isGhost) {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = true;
      });
    }
    return group;
  }

  // Four-wheel car proportions by type
  const dims =
    type === 'suv'
      ? { w: 1.72, h: 0.64, l: 3.65, cabH: 0.56, cabL: 2.15, cabZ: -0.15, wheelR: 0.36 }
      : type === 'hatchback'
        ? { w: 1.58, h: 0.52, l: 3.15, cabH: 0.48, cabL: 1.78, cabZ: -0.18, wheelR: 0.3 }
        : { w: 1.64, h: 0.52, l: 3.55, cabH: 0.44, cabL: 1.75, cabZ: -0.06, wheelR: 0.31 };

  // 1. Lower skirt / bumper trim
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(dims.w + 0.04, 0.16, dims.l + 0.04),
    trimMat,
  );
  skirt.position.set(0, dims.wheelR * 0.82, 0);

  // 2. Primary sculpted body hull
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(dims.w, dims.h, dims.l),
    bodyMat,
  );
  body.position.set(0, dims.wheelR * 0.82 + dims.h / 2, 0);

  // 3. Cabin roof
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(dims.w * 0.84, dims.cabH, dims.cabL),
    bodyMat,
  );
  cabin.position.set(0, dims.wheelR * 0.82 + dims.h + dims.cabH / 2 - 0.03, dims.cabZ);

  // 4. Windshield & side glass band
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(dims.w * 0.86, dims.cabH * 0.68, dims.cabL * 0.92),
    glassMat,
  );
  glass.position.copy(cabin.position);
  glass.position.y -= 0.02;

  group.add(skirt, body, cabin, glass);

  // 5. Four wheels (tire + alloy rim)
  const wheelGeo = new THREE.CylinderGeometry(dims.wheelR, dims.wheelR, 0.22, detailed ? 16 : 10);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(dims.wheelR * 0.56, dims.wheelR * 0.56, 0.24, 10);
  rimGeo.rotateZ(Math.PI / 2);

  const wheelPositions: Array<[number, number]> = [
    [-dims.w * 0.47, dims.l * 0.3],
    [dims.w * 0.47, dims.l * 0.3],
    [-dims.w * 0.47, -dims.l * 0.3],
    [dims.w * 0.47, -dims.l * 0.3],
  ];
  for (const [wx, wz] of wheelPositions) {
    const tire = new THREE.Mesh(wheelGeo, tireMat);
    tire.position.set(wx, dims.wheelR, wz);
    group.add(tire);
    if (detailed) {
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.position.copy(tire.position);
      group.add(rim);
    }
  }

  // 6. Headlights + taillights + EV trim / SUV roof rails
  const hlGeo = new THREE.BoxGeometry(0.32, 0.12, 0.06);
  const hlLeft = new THREE.Mesh(hlGeo, headLightMat);
  hlLeft.position.set(-dims.w * 0.32, dims.wheelR * 0.82 + dims.h * 0.52, dims.l / 2 + 0.02);
  const hlRight = new THREE.Mesh(hlGeo, headLightMat);
  hlRight.position.set(dims.w * 0.32, dims.wheelR * 0.82 + dims.h * 0.52, dims.l / 2 + 0.02);

  const tlGeo = new THREE.BoxGeometry(0.36, 0.11, 0.06);
  const tlLeft = new THREE.Mesh(tlGeo, tailLightMat);
  tlLeft.position.set(-dims.w * 0.32, dims.wheelR * 0.82 + dims.h * 0.56, -dims.l / 2 - 0.02);
  const tlRight = new THREE.Mesh(tlGeo, tailLightMat);
  tlRight.position.set(dims.w * 0.32, dims.wheelR * 0.82 + dims.h * 0.56, -dims.l / 2 - 0.02);
  group.add(hlLeft, hlRight, tlLeft, tlRight);

  if (type === 'ev' && detailed) {
    const evStripMat = new THREE.MeshStandardMaterial({
      color: '#21D4FD',
      emissive: '#16C7B7',
      emissiveIntensity: isGhost ? 0.4 : 1.1,
    });
    const evStrip = new THREE.Mesh(new THREE.BoxGeometry(dims.w * 0.55, 0.05, 0.05), evStripMat);
    evStrip.position.set(0, dims.wheelR * 0.82 + dims.h * 0.34, dims.l / 2 + 0.03);
    group.add(evStrip);
  }

  if (type === 'suv' && detailed) {
    const railGeo = new THREE.BoxGeometry(0.06, 0.06, dims.cabL * 0.82);
    const rL = new THREE.Mesh(railGeo, rimMat);
    rL.position.set(-dims.w * 0.32, dims.wheelR * 0.82 + dims.h + dims.cabH, dims.cabZ);
    const rR = new THREE.Mesh(railGeo, rimMat);
    rR.position.set(dims.w * 0.32, dims.wheelR * 0.82 + dims.h + dims.cabH, dims.cabZ);
    group.add(rL, rR);
  }

  if (!isGhost) {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }
  return group;
}

export function buildGateBarrier(): { group: THREE.Group; armPivot: THREE.Group; ledMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  const baseMat = new THREE.MeshStandardMaterial({
    color: '#1E293B',
    roughness: 0.45,
    metalness: 0.5,
  });
  const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.15, 0.55), baseMat);
  pedestal.position.y = 0.575;
  pedestal.castShadow = true;

  const ledMat = new THREE.MeshStandardMaterial({
    color: '#22C55E',
    emissive: '#22C55E',
    emissiveIntensity: 0.8,
  });
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.58), ledMat);
  led.position.set(0, 1.05, 0);

  const armPivot = new THREE.Group();
  armPivot.position.set(0, 0.95, 0);

  const armMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.35 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#EF4444', roughness: 0.35 });
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 3.2), armMat);
  arm.position.set(0, 0, 1.6);
  arm.castShadow = true;
  armPivot.add(arm);

  for (let i = 0; i < 4; i++) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.115, 0.32), stripeMat);
    stripe.position.set(0, 0, 0.55 + i * 0.72);
    armPivot.add(stripe);
  }

  group.add(pedestal, led, armPivot);
  return { group, armPivot, ledMat };
}

export function buildLampPost(): { group: THREE.Group; bulbMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.4,
    metalness: 0.7,
  });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.13, 4.8, 10), poleMat);
  pole.position.y = 2.4;
  pole.castShadow = true;

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 1.1), poleMat);
  arm.position.set(0, 4.75, 0.45);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.56), poleMat);
  head.position.set(0, 4.72, 0.92);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: '#FEF3C7',
    emissive: '#FDE68A',
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.42), bulbMat);
  bulb.position.set(0, 4.66, 0.92);

  group.add(pole, arm, head, bulb);
  return { group, bulbMat };
}

export function buildTree(scale = 1): THREE.Group {
  const group = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5C4033', roughness: 0.9 });
  const leafMat1 = new THREE.MeshStandardMaterial({ color: '#1E6F50', roughness: 0.82 });
  const leafMat2 = new THREE.MeshStandardMaterial({ color: '#288964', roughness: 0.78 });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.4, 8), trunkMat);
  trunk.position.y = 0.7;
  trunk.castShadow = true;

  const crown1 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 1), leafMat1);
  crown1.position.y = 2.1;
  crown1.castShadow = true;

  const crown2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.75, 1), leafMat2);
  crown2.position.set(0.35, 2.7, 0.15);
  crown2.castShadow = true;

  group.add(trunk, crown1, crown2);
  group.scale.setScalar(scale);
  return group;
}

export function buildAttendantBooth(): THREE.Group {
  const group = new THREE.Group();
  const baseMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.45, metalness: 0.3 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#38BDF8',
    roughness: 0.12,
    metalness: 0.2,
    transparent: true,
    opacity: 0.65,
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#0D9488', roughness: 0.35, metalness: 0.25 });

  const lower = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.05, 2.2), baseMat);
  lower.position.y = 0.525;
  lower.castShadow = true;
  lower.receiveShadow = true;

  const windowBox = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 2.0), glassMat);
  windowBox.position.y = 1.6;

  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 2.8), roofMat);
  roof.position.y = 2.26;
  roof.castShadow = true;

  const signTex = makeTextTexture('GATE BOOTH', {
    bg: '#0B1930',
    fg: '#16C7B7',
    width: 256,
    height: 64,
    font: '700 28px "Plus Jakarta Sans", sans-serif',
  });
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(1.8, 0.45),
    new THREE.MeshBasicMaterial({ map: signTex }),
  );
  sign.position.set(0, 2.48, 0);
  sign.rotation.y = Math.PI / 2;

  group.add(lower, windowBox, roof, sign);
  return group;
}

export function buildCampusBuilding(w: number, h: number, d: number, tint: string): THREE.Group {
  const group = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.72, metalness: 0.1 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.5, metalness: 0.3 });

  const mass = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  mass.position.y = h / 2;
  mass.castShadow = true;
  mass.receiveShadow = true;

  const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.35, d + 0.4), trimMat);
  cap.position.y = h + 0.17;

  const bandMat = new THREE.MeshStandardMaterial({
    color: '#38BDF8',
    emissive: '#0EA5E9',
    emissiveIntensity: 0.28,
    roughness: 0.2,
  });
  for (let floor = 1; floor <= 2; floor++) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.45, d + 0.06), bandMat);
    band.position.y = floor * (h / 3);
    group.add(band);
  }

  group.add(mass, cap);
  return group;
}
