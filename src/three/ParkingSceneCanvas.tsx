import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Compass,
  Eye,
  EyeOff,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Star,
} from 'lucide-react';
import {
  DESTINATION_BUILDINGS,
  GATE_COORDS,
  MapSlotSnapshot,
  computeRoutePoints,
} from '../shared/parking';
import { CameraPreset, useSmartParkStore } from '../store/useSmartParkStore';
import {
  buildAsphaltTexture,
  buildAttendantBooth,
  buildCampusBuilding,
  buildCompositeVehicle,
  buildGateBarrier,
  buildLampPost,
  buildTree,
  detectSoftwareGl,
  isWebGLAvailable,
  makeTextTexture,
} from './proceduralAssets';
import { StatusBadge } from '../components/ui/Primitives';

export type SceneMode = 'driver' | 'operations' | 'explore' | 'login' | 'landing';

interface ParkingSceneCanvasProps {
  mode: SceneMode;
  className?: string;
  landingProgress?: number; // 0..1 for cinematic landing scroll
  onSlotClick?: (slotId: string) => void;
  showHud?: boolean;
}

const _vec3 = new THREE.Vector3();
const _vec3b = new THREE.Vector3();
const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _ndc = new THREE.Vector2();
const _targetColor = new THREE.Color();

export const ParkingSceneCanvas: React.FC<ParkingSceneCanvasProps> = ({
  mode,
  className = 'w-full h-full',
  landingProgress = 0,
  onSlotClick,
  showHud = true,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [webglSupported] = useState(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [compassDeg, setCompassDeg] = useState(0);
  const [hoveredInfo, setHoveredInfo] = useState<{
    snap: MapSlotSnapshot;
    x: number;
    y: number;
  } | null>(null);

  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const zones = useSmartParkStore((s) => s.zones);
  const selectedSlotId = useSmartParkStore((s) => s.selectedSlotId);
  const focusedZoneId = useSmartParkStore((s) => s.focusedZoneId);
  const resolvedDark = useSmartParkStore((s) => s.resolvedDark);
  const qualityTier = useSmartParkStore((s) => s.qualityTier);
  const cameraPreset = useSmartParkStore((s) => s.cameraPreset);
  const cameraPresetTick = useSmartParkStore((s) => s.cameraPresetTick);
  const flyToTarget = useSmartParkStore((s) => s.flyToTarget);
  const flyToTick = useSmartParkStore((s) => s.flyToTick);
  const routeTrace = useSmartParkStore((s) => s.routeTrace);
  const pulsingSlotId = useSmartParkStore((s) => s.pulsingSlotId);
  const drivingAnim = useSmartParkStore((s) => s.drivingAnim);
  const filterZoneId = useSmartParkStore((s) => s.filterZoneId);
  const filterStatus = useSmartParkStore((s) => s.filterStatus);
  const filterSlotType = useSmartParkStore((s) => s.filterSlotType);
  const filterFavouritesOnly = useSmartParkStore((s) => s.filterFavouritesOnly);
  const mapSearchQuery = useSmartParkStore((s) => s.mapSearchQuery);

  const selectSlot = useSmartParkStore((s) => s.selectSlot);
  const focusZone = useSmartParkStore((s) => s.focusZone);
  const triggerCameraPreset = useSmartParkStore((s) => s.triggerCameraPreset);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);

  const filteredSlotIds = useMemo(() => {
    const q = mapSearchQuery.trim().toLowerCase();
    return new Set(
      mapSlots
        .filter((m) => {
          if (filterZoneId !== 'all' && m.zone.id !== filterZoneId) return false;
          if (filterStatus !== 'all' && m.state !== filterStatus) return false;
          if (filterSlotType !== 'all' && m.slot.type !== filterSlotType) return false;
          if (filterFavouritesOnly && !m.is_favourite_slot && !m.is_favourite_zone) return false;
          if (q && !m.slot.label.toLowerCase().includes(q) && !m.zone.code.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        })
        .map((m) => m.slot.id),
    );
  }, [
    mapSlots,
    filterZoneId,
    filterStatus,
    filterSlotType,
    filterFavouritesOnly,
    mapSearchQuery,
  ]);

  // Mutable refs so React state updates never recreate WebGLRenderer
  const stateRef = useRef({
    mode,
    mapSlots,
    selectedSlotId,
    focusedZoneId,
    resolvedDark,
    qualityTier,
    filteredSlotIds,
    routeTrace,
    pulsingSlotId,
    landingProgress,
    onSlotClick,
    selectSlot,
    focusZone,
    flyToSlot,
  });
  stateRef.current = {
    mode,
    mapSlots,
    selectedSlotId,
    focusedZoneId,
    resolvedDark,
    qualityTier,
    filteredSlotIds,
    routeTrace,
    pulsingSlotId,
    landingProgress,
    onSlotClick,
    selectSlot,
    focusZone,
    flyToSlot,
  };

  const sceneApiRef = useRef<{
    applyPreset: (preset: CameraPreset) => void;
    flyTo: (x: number, z: number, dist?: number) => void;
    zoomStep: (factor: number) => void;
    syncDataVisuals: () => void;
    startDrivingAnim: (payload: NonNullable<typeof drivingAnim>) => void;
  } | null>(null);

  useEffect(() => {
    if (!webglSupported) return;
    const mount = mountRef.current;
    if (!mount) return;

    const isSwGl = detectSoftwareGl();
    const isInteractive = mode === 'driver' || mode === 'operations' || mode === 'explore';
    const isReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const width = mount.clientWidth || 960;
    const height = mount.clientHeight || 540;

    const scene = new THREE.Scene();
    const initDark = stateRef.current.resolvedDark || mode === 'login' || mode === 'landing';
    const bgHex = initDark ? 0x071426 : 0xdbe7f3;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, initDark ? 0.0085 : 0.0065);

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.25, 220);
    if (mode === 'operations') {
      camera.position.set(0, 44, 24);
    } else if (mode === 'login') {
      camera.position.set(-22, 11, 20);
    } else if (mode === 'landing') {
      camera.position.set(-34, 6, 20);
    } else {
      camera.position.set(-22, 26, 30);
    }

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSwGl && stateRef.current.qualityTier !== 'low',
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    const dprCap = stateRef.current.qualityTier === 'low' ? 1 : 2;
    renderer.setPixelRatio(isSwGl ? 1 : Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSwGl && stateRef.current.qualityTier !== 'low';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Lighting rig (warm key + cool hemisphere + rim)
    const hemi = new THREE.HemisphereLight(
      initDark ? 0x38bdf8 : 0xe0f2fe,
      initDark ? 0x0b1930 : 0x64748b,
      initDark ? 0.52 : 1.05,
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(initDark ? 0xc7e0ff : 0xfff8eb, initDark ? 0.85 : 1.55);
    keyLight.position.set(28, 38, 22);
    keyLight.castShadow = renderer.shadowMap.enabled;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 5;
    keyLight.shadow.camera.far = 110;
    keyLight.shadow.camera.left = -36;
    keyLight.shadow.camera.right = 36;
    keyLight.shadow.camera.top = 30;
    keyLight.shadow.camera.bottom = -30;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x21d4fd, initDark ? 0.45 : 0.2);
    rimLight.position.set(-30, 18, -26);
    scene.add(rimLight);

    // Controls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enabled = isInteractive;
    controls.enableDamping = !isSwGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2.12;
    controls.minPolarAngle = 0.08;
    controls.minDistance = 8;
    controls.maxDistance = 68;
    controls.screenSpacePanning = false;
    controls.target.set(0, 0, 0);

    // Terrain perimeter & parking deck
    const outerGroundMat = new THREE.MeshStandardMaterial({
      color: initDark ? '#06101F' : '#CBD5E1',
      roughness: 0.92,
      metalness: 0.02,
    });
    const outerGround = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), outerGroundMat);
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.06;
    outerGround.receiveShadow = true;
    scene.add(outerGround);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const asphaltTex = buildAsphaltTexture(initDark, maxAniso);
    const asphaltMat = new THREE.MeshPhysicalMaterial({
      map: asphaltTex,
      color: initDark ? '#182436' : '#64748B',
      roughness: initDark ? 0.36 : 0.7,
      metalness: 0.08,
      clearcoat: initDark ? 0.45 : 0.05,
      clearcoatRoughness: initDark ? 0.25 : 0.8,
    });
    const lotDeck = new THREE.Mesh(new THREE.BoxGeometry(64, 0.12, 46), asphaltMat);
    lotDeck.position.set(0, -0.06, 0);
    lotDeck.receiveShadow = true;
    scene.add(lotDeck);

    // Road lane markings & zebra crossings
    const lineMat = new THREE.MeshBasicMaterial({
      color: '#E2E8F0',
      transparent: true,
      opacity: 0.55,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const addLaneDash = (x: number, z: number, w: number, d: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.015, z);
      scene.add(m);
    };
    for (let x = -22; x <= 22; x += 3.2) {
      addLaneDash(x, -11, 1.4, 0.14);
      addLaneDash(x, 11, 1.4, 0.14);
      addLaneDash(x, 0, 1.6, 0.16);
    }
    for (let z = -18; z <= 18; z += 3.0) {
      addLaneDash(-21, z, 0.14, 1.4);
      addLaneDash(0, z, 0.14, 1.4);
      addLaneDash(21, z, 0.14, 1.4);
    }
    // Pedestrian crosswalks near Academic & Library edges
    for (let i = -2; i <= 2; i++) {
      addLaneDash(-14 + i * 0.7, -20.5, 0.36, 1.8);
      addLaneDash(-14 + i * 0.7, 20.5, 0.36, 1.8);
    }

    // Entry & Exit Gates + Attendant Booth
    const entryGate = buildGateBarrier();
    entryGate.group.position.set(GATE_COORDS.entry.x, 0, GATE_COORDS.entry.z - 1.6);
    scene.add(entryGate.group);

    const exitGate = buildGateBarrier();
    exitGate.group.position.set(GATE_COORDS.exit.x, 0, GATE_COORDS.exit.z - 1.6);
    scene.add(exitGate.group);

    const booth = buildAttendantBooth();
    booth.position.set(GATE_COORDS.booth.x, 0, GATE_COORDS.booth.z);
    scene.add(booth);

    // Lamp posts + bulbs
    const lampBulbs: THREE.MeshStandardMaterial[] = [];
    const lampCoords: Array<[number, number]> = [
      [-21, -19],
      [0, -19],
      [21, -19],
      [-21, 19],
      [0, 19],
      [21, 19],
      [-24, -6],
      [-24, 6],
    ];
    for (const [lx, lz] of lampCoords) {
      const lp = buildLampPost();
      lp.group.position.set(lx, 0, lz);
      if (lz > 0) lp.group.rotation.y = Math.PI;
      scene.add(lp.group);
      lampBulbs.push(lp.bulbMat);
    }

    // Perimeter trees & campus destination buildings
    const treeCoords: Array<[number, number, number]> = [
      [-28, -16, 1.0],
      [-28, 16, 1.1],
      [26, -15, 1.05],
      [26, 15, 0.95],
      [-6, -21.5, 0.9],
      [8, 21.5, 1.05],
    ];
    for (const [tx, tz, sc] of treeCoords) {
      const tr = buildTree(sc);
      tr.position.set(tx, 0, tz);
      scene.add(tr);
    }

    const buildingSpecs: Array<{ pos: [number, number]; size: [number, number, number]; tint: string; label: string }> = [
      { pos: [-17, -28], size: [18, 7.5, 7], tint: '#1E3A5F', label: 'ACADEMIC NORTH' },
      { pos: [19, -27], size: [16, 9, 7.5], tint: '#17344E', label: 'INNOVATION TECH' },
      { pos: [-16, 28], size: [17, 6.8, 7], tint: '#1B3B48', label: 'CENTRAL LIBRARY' },
    ];
    for (const b of buildingSpecs) {
      const bGroup = buildCampusBuilding(b.size[0], b.size[1], b.size[2], b.tint);
      bGroup.position.set(b.pos[0], 0, b.pos[1]);
      const lbl = new THREE.Mesh(
        new THREE.PlaneGeometry(7, 1.5),
        new THREE.MeshBasicMaterial({
          map: makeTextTexture(b.label, { bg: '#071426', fg: '#E2E8F0', width: 320, height: 64 }),
        }),
      );
      lbl.position.set(0, b.size[1] + 1.2, b.pos[1] < 0 ? b.size[2] / 2 + 0.1 : -b.size[2] / 2 - 0.1);
      if (b.pos[1] > 0) lbl.rotation.y = Math.PI;
      bGroup.add(lbl);
      scene.add(bGroup);
    }

    // Zone Pylons (clickable to focus zone)
    const zoneObjects = new Map<string, { group: THREE.Group; pylonMesh: THREE.Mesh }>();
    const clickableZones: THREE.Object3D[] = [];
    for (const z of zones) {
      const zGroup = new THREE.Group();
      const pylonMat = new THREE.MeshStandardMaterial({
        color: '#0F223B',
        roughness: 0.35,
        metalness: 0.4,
      });
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.2, 0.35), pylonMat);
      pylon.position.set(z.x, 1.1, z.z < 0 ? -19.2 : 19.2);
      pylon.userData.zoneId = z.id;
      pylon.layers.enable(1);

      const signTex = makeTextTexture(z.code.toUpperCase(), {
        bg: '#071426',
        fg: z.accentHex,
        border: z.accentHex,
        width: 256,
        height: 96,
      });
      const signFace = new THREE.Mesh(
        new THREE.PlaneGeometry(2.5, 0.95),
        new THREE.MeshBasicMaterial({ map: signTex }),
      );
      signFace.position.set(0, 0.35, z.z < 0 ? 0.19 : -0.19);
      if (z.z > 0) signFace.rotation.y = Math.PI;
      pylon.add(signFace);

      zGroup.add(pylon);
      scene.add(zGroup);
      zoneObjects.set(z.id, { group: zGroup, pylonMesh: pylon });
      clickableZones.push(pylon);
    }

    // Slot meshes (hit boxes, painted bay borders, vehicle containers, favourite stars, EV cones)
    interface SlotVisual {
      slotId: string;
      zoneId: string;
      root: THREE.Group;
      hitBox: THREE.Mesh;
      padMat: THREE.MeshBasicMaterial;
      borderMat: THREE.LineBasicMaterial;
      vehicleHolder: THREE.Group;
      starMarker: THREE.Mesh;
      pulseRing: THREE.Mesh;
      lastKey: string;
    }

    const slotVisuals = new Map<string, SlotVisual>();
    const clickableBays: THREE.Object3D[] = [];

    const starGeo = new THREE.OctahedronGeometry(0.32, 0);
    const starMat = new THREE.MeshStandardMaterial({
      color: '#FBBF24',
      emissive: '#F59E0B',
      emissiveIntensity: 0.9,
      roughness: 0.2,
      metalness: 0.5,
    });

    for (const snap of stateRef.current.mapSlots) {
      const s = snap.slot;
      const isBike = s.type === 'bike';
      const w = isBike ? 1.55 : 2.3;
      const d = isBike ? 3.2 : 4.55;

      const root = new THREE.Group();
      root.position.set(s.x, 0, s.z);
      root.rotation.y = s.rotation;

      // Translucent pad
      const padMat = new THREE.MeshBasicMaterial({
        color: '#22C55E',
        transparent: true,
        opacity: 0.14,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const pad = new THREE.Mesh(new THREE.PlaneGeometry(w, d), padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.y = 0.02;

      // Crisp perimeter outline
      const rectGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.04, d));
      const borderMat = new THREE.LineBasicMaterial({ color: '#22C55E' });
      const border = new THREE.LineSegments(rectGeo, borderMat);
      border.position.y = 0.03;

      // Invisible raycast proxy box
      const hitBox = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.2, 1.4, d + 0.2),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitBox.position.y = 0.7;
      hitBox.userData.slotId = s.id;
      hitBox.layers.enable(1);
      clickableBays.push(hitBox);

      // EV marker post if EV slot
      if (s.type === 'ev') {
        const charger = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 1.1, 0.24),
          new THREE.MeshStandardMaterial({
            color: '#0EA5E9',
            emissive: '#21D4FD',
            emissiveIntensity: 0.65,
          }),
        );
        charger.position.set(0, 0.55, -d / 2 - 0.25);
        root.add(charger);
      }

      // Favourite star marker
      const starMarker = new THREE.Mesh(starGeo, starMat);
      starMarker.position.set(0, 2.55, 0);
      starMarker.visible = false;

      // Pulse ring (for Find My Car / Overstay)
      const pulseRing = new THREE.Mesh(
        new THREE.RingGeometry(w * 0.65, w * 0.82, 28),
        new THREE.MeshBasicMaterial({
          color: '#21D4FD',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.85,
        }),
      );
      pulseRing.rotation.x = -Math.PI / 2;
      pulseRing.position.y = 0.045;
      pulseRing.visible = false;

      const vehicleHolder = new THREE.Group();
      root.add(pad, border, hitBox, starMarker, pulseRing, vehicleHolder);
      scene.add(root);

      slotVisuals.set(s.id, {
        slotId: s.id,
        zoneId: s.zone_id,
        root,
        hitBox,
        padMat,
        borderMat,
        vehicleHolder,
        starMarker,
        pulseRing,
        lastKey: '',
      });
    }

    // Route trace group (Find My Car / Suggestions)
    const routeGroup = new THREE.Group();
    scene.add(routeGroup);
    let routePulseDot: THREE.Mesh | null = null;
    let routeCurve: THREE.CatmullRomCurve3 | null = null;

    // Active driving car animation state
    let activeDrive: {
      mesh: THREE.Group;
      curve: THREE.CatmullRomCurve3;
      progress: number;
      type: 'entry' | 'exit';
    } | null = null;

    // Floating landing props (only in 'landing' mode)
    const landingPropsGroup = new THREE.Group();
    if (mode === 'landing') {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.45, 1.1, 16),
        new THREE.MeshStandardMaterial({ color: '#F97316', roughness: 0.4 }),
      );
      cone.position.set(-14, 4.5, 8);
      const fob = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 1.4, 0.25),
        new THREE.MeshStandardMaterial({ color: '#168BFF', metalness: 0.6, roughness: 0.25 }),
      );
      fob.position.set(-6, 5.2, 12);
      const pSign = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 1.4, 0.16),
        new THREE.MeshBasicMaterial({
          map: makeTextTexture('P', { bg: '#168BFF', fg: '#FFFFFF', width: 128, height: 128, font: '800 76px "Plus Jakarta Sans", sans-serif' }),
        }),
      );
      pSign.position.set(10, 5.6, 8);
      landingPropsGroup.add(cone, fob, pSign);
      scene.add(landingPropsGroup);
    }

    // Subtle floating headlight dust particles in dark mode
    const dustCount = isSwGl || stateRef.current.qualityTier === 'low' ? 0 : 90;
    let dustPoints: THREE.Points | null = null;
    if (dustCount > 0) {
      const dustGeo = new THREE.BufferGeometry();
      const dustPos = new Float32Array(dustCount * 3);
      for (let i = 0; i < dustCount; i++) {
        dustPos[i * 3] = (Math.random() - 0.5) * 56;
        dustPos[i * 3 + 1] = 0.5 + Math.random() * 4.5;
        dustPos[i * 3 + 2] = (Math.random() - 0.5) * 40;
      }
      dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
      dustPoints = new THREE.Points(
        dustGeo,
        new THREE.PointsMaterial({
          color: 0xbae6fd,
          size: 0.14,
          transparent: true,
          opacity: initDark ? 0.32 : 0,
        }),
      );
      scene.add(dustPoints);
    }

    // Sync slot visuals with application data
    const syncDataVisuals = () => {
      const st = stateRef.current;
      const showStars = st.mode === 'driver';
      const filtered = st.filteredSlotIds;

      for (const snap of st.mapSlots) {
        const vis = slotVisuals.get(snap.slot.id);
        if (!vis) continue;

        const isSelected = st.selectedSlotId === snap.slot.id;
        const isZoneDimmed = Boolean(st.focusedZoneId && st.focusedZoneId !== snap.zone.id);
        const isFilteredOut = filtered.size > 0 && !filtered.has(snap.slot.id);

        let hex = '#22C55E'; // available
        if (snap.state === 'reserved') hex = '#F59E0B';
        if (snap.state === 'occupied') hex = '#EF4444';
        if (isSelected) hex = '#21D4FD';

        vis.padMat.color.set(hex);
        vis.borderMat.color.set(hex);
        vis.padMat.opacity = isSelected ? 0.34 : isZoneDimmed || isFilteredOut ? 0.05 : 0.16;

        // Favourite star marker (driver only)
        vis.starMarker.visible = showStars && snap.is_favourite_slot;

        // Pulse ring (overstay in ops, or Find My Car pulsing slot)
        const showOverstay = st.mode === 'operations' && snap.is_overstay;
        const showFindPulse = st.pulsingSlotId === snap.slot.id;
        vis.pulseRing.visible = showOverstay || showFindPulse;
        if (vis.pulseRing.visible) {
          (vis.pulseRing.material as THREE.MeshBasicMaterial).color.set(
            showOverstay ? '#EF4444' : '#21D4FD',
          );
        }

        // Data-driven 3D cars:
        // - occupied -> solid composite car
        // - reserved & (is_mine || operations) -> translucent ghost car
        const shouldRenderSolid = snap.state === 'occupied';
        const shouldRenderGhost =
          !shouldRenderSolid &&
          snap.state === 'reserved' &&
          (snap.is_mine || st.mode === 'operations');

        const vType = snap.vehicle_type ?? (snap.slot.type === 'bike' ? 'motorbike' : 'sedan');
        const vCol = snap.vehicle_colour ?? (shouldRenderGhost ? '#F59E0B' : '#64748B');
        const renderKey = `${shouldRenderSolid ? 'S' : shouldRenderGhost ? 'G' : 'E'}:${vType}:${vCol}:${st.qualityTier}`;

        if (vis.lastKey !== renderKey) {
          vis.lastKey = renderKey;
          while (vis.vehicleHolder.children.length > 0) {
            vis.vehicleHolder.remove(vis.vehicleHolder.children[0]);
          }
          if (shouldRenderSolid || shouldRenderGhost) {
            const car = buildCompositeVehicle(vType, vCol, {
              ghost: shouldRenderGhost,
              detailed: st.qualityTier !== 'low',
            });
            vis.vehicleHolder.add(car);
          }
        }
      }

      // Rebuild route trace if changed
      while (routeGroup.children.length > 0) {
        routeGroup.remove(routeGroup.children[0]);
      }
      routePulseDot = null;
      routeCurve = null;

      if (st.routeTrace) {
        const targetSnap = st.mapSlots.find((m) => m.slot.id === st.routeTrace!.slotId);
        if (targetSnap) {
          const pts2d = computeRoutePoints(
            st.routeTrace.fromX,
            st.routeTrace.fromZ,
            targetSnap.slot,
          );
          const vecs = pts2d.map((p) => new THREE.Vector3(p.x, 0.22, p.z));
          routeCurve = new THREE.CatmullRomCurve3(vecs, false, 'catmullrom', 0.2);
          const tube = new THREE.Mesh(
            new THREE.TubeGeometry(routeCurve, 44, 0.14, 8, false),
            new THREE.MeshBasicMaterial({
              color: '#21D4FD',
              transparent: true,
              opacity: 0.85,
            }),
          );
          routePulseDot = new THREE.Mesh(
            new THREE.SphereGeometry(0.32, 12, 12),
            new THREE.MeshBasicMaterial({ color: '#FFFFFF' }),
          );
          routeGroup.add(tube, routePulseDot);
        }
      }
    };

    syncDataVisuals();

    // Smooth camera transition state
    let camTransition: {
      active: boolean;
      goalPos: THREE.Vector3;
      goalTarget: THREE.Vector3;
    } = {
      active: false,
      goalPos: new THREE.Vector3(),
      goalTarget: new THREE.Vector3(),
    };

    const startTransition = (pos: THREE.Vector3, target: THREE.Vector3) => {
      camTransition.goalPos.copy(pos);
      camTransition.goalTarget.copy(target);
      camTransition.active = true;
      requestRender();
    };

    controls.addEventListener('start', () => {
      camTransition.active = false;
    });

    const applyPreset = (preset: CameraPreset) => {
      if (preset === 'top') {
        startTransition(new THREE.Vector3(0, 52, 0.1), new THREE.Vector3(0, 0, 0));
      } else if (preset === 'street') {
        startTransition(new THREE.Vector3(-25, 4.2, 12), new THREE.Vector3(0, 1.2, 0));
      } else {
        // isometric / reset
        startTransition(
          mode === 'operations'
            ? new THREE.Vector3(0, 42, 24)
            : new THREE.Vector3(-22, 26, 30),
          new THREE.Vector3(0, 0, 0),
        );
      }
    };

    const flyTo = (x: number, z: number, dist = 14) => {
      startTransition(
        new THREE.Vector3(x - dist * 0.55, dist * 0.85, z + dist * 0.75),
        new THREE.Vector3(x, 0.4, z),
      );
    };

    const zoomStep = (factor: number) => {
      camTransition.active = false;
      _vec3.copy(camera.position).sub(controls.target);
      const nextLen = THREE.MathUtils.clamp(_vec3.length() * factor, 8, 68);
      _vec3.setLength(nextLen);
      camera.position.copy(controls.target).add(_vec3);
      controls.update();
      requestRender();
    };

    const startDrivingAnim = (payload: NonNullable<typeof drivingAnim>) => {
      const snap = stateRef.current.mapSlots.find((m) => m.slot.id === payload.slotId);
      if (!snap) return;
      if (activeDrive) {
        scene.remove(activeDrive.mesh);
        activeDrive = null;
      }
      const pts2d =
        payload.type === 'entry'
          ? computeRoutePoints(GATE_COORDS.entry.x - 4, GATE_COORDS.entry.z, snap.slot)
          : [...computeRoutePoints(GATE_COORDS.exit.x - 4, GATE_COORDS.exit.z, snap.slot)].reverse();
      const curve = new THREE.CatmullRomCurve3(
        pts2d.map((p) => new THREE.Vector3(p.x, 0.02, p.z)),
        false,
        'catmullrom',
        0.18,
      );
      const mesh = buildCompositeVehicle(
        (payload.vehicleType as 'sedan' | 'suv' | 'hatchback' | 'motorbike' | 'ev') || 'sedan',
        payload.colour || '#168BFF',
        { detailed: true },
      );
      scene.add(mesh);
      activeDrive = { mesh, curve, progress: 0, type: payload.type };
      requestRender();
    };

    sceneApiRef.current = {
      applyPreset,
      flyTo,
      zoomStep,
      syncDataVisuals,
      startDrivingAnim,
    };

    // Raycasting & Zoom-to-cursor & Keyboard controls
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    let hoveredSlotId: string | null = null;
    let lastRaycast = 0;
    let downPos = { x: 0, y: 0 };

    const updateNdc = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onWheelZoomToCursor = (e: WheelEvent) => {
      if (!isInteractive) return;
      e.preventDefault();
      camTransition.active = false;
      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(_ndc, camera);
      const hitPoint = new THREE.Vector3();
      const hit = raycaster.ray.intersectPlane(_plane, hitPoint);

      const zoomFactor = e.deltaY > 0 ? 1.12 : 0.89;
      const offset = _vec3.copy(camera.position).sub(controls.target);
      const curDist = offset.length();
      const nextDist = THREE.MathUtils.clamp(curDist * zoomFactor, 8, 68);
      const appliedRatio = nextDist / curDist;

      if (hit && e.deltaY < 0) {
        // Nudge target smoothly toward the ground point under cursor
        hitPoint.x = THREE.MathUtils.clamp(hitPoint.x, -30, 30);
        hitPoint.z = THREE.MathUtils.clamp(hitPoint.z, -24, 24);
        controls.target.lerp(hitPoint, 0.18);
      }

      offset.multiplyScalar(appliedRatio);
      camera.position.copy(controls.target).add(offset);
      controls.update();
      requestRender();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (stateRef.current.mode === 'landing') {
        updateNdc(e.clientX, e.clientY);
        landingPropsGroup.rotation.y = _ndc.x * 0.25;
        landingPropsGroup.rotation.x = _ndc.y * 0.12;
        return;
      }
      if (!isInteractive) return;
      const now = performance.now();
      if (now - lastRaycast < 45) return;
      lastRaycast = now;

      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(_ndc, camera);
      const hits = raycaster.intersectObjects(clickableBays, false);
      if (hits.length > 0) {
        const sid = hits[0].object.userData.slotId as string;
        if (sid !== hoveredSlotId) {
          hoveredSlotId = sid;
        }
        const snap = stateRef.current.mapSlots.find((m) => m.slot.id === sid);
        if (snap) {
          const rect = renderer.domElement.getBoundingClientRect();
          setHoveredInfo({
            snap,
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
          });
        }
      } else if (hoveredSlotId !== null) {
        hoveredSlotId = null;
        setHoveredInfo(null);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const onClick = (e: MouseEvent) => {
      if (!isInteractive) return;
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(_ndc, camera);

      const bayHits = raycaster.intersectObjects(clickableBays, false);
      if (bayHits.length > 0) {
        const sid = bayHits[0].object.userData.slotId as string;
        stateRef.current.selectSlot(sid);
        stateRef.current.onSlotClick?.(sid);
        requestRender();
        return;
      }

      const zoneHits = raycaster.intersectObjects(clickableZones, false);
      if (zoneHits.length > 0) {
        const zid = zoneHits[0].object.userData.zoneId as string;
        stateRef.current.focusZone(zid);
        requestRender();
        return;
      }

      // Empty ground click deselects
      stateRef.current.selectSlot(null);
      stateRef.current.focusZone(null);
      requestRender();
    };

    const onDblClick = (e: MouseEvent) => {
      if (!isInteractive) return;
      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(_ndc, camera);
      const bayHits = raycaster.intersectObjects(clickableBays, false);
      if (bayHits.length > 0) {
        const sid = bayHits[0].object.userData.slotId as string;
        stateRef.current.flyToSlot(sid);
        return;
      }
      const zoneHits = raycaster.intersectObjects(clickableZones, false);
      if (zoneHits.length > 0) {
        const zid = zoneHits[0].object.userData.zoneId as string;
        stateRef.current.focusZone(zid);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isInteractive) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      const panStep = 2.5;
      let handled = true;
      if (e.key === 'ArrowUp') {
        camera.position.z -= panStep;
        controls.target.z -= panStep;
      } else if (e.key === 'ArrowDown') {
        camera.position.z += panStep;
        controls.target.z += panStep;
      } else if (e.key === 'ArrowLeft') {
        camera.position.x -= panStep;
        controls.target.x -= panStep;
      } else if (e.key === 'ArrowRight') {
        camera.position.x += panStep;
        controls.target.x += panStep;
      } else if (e.key === '+' || e.key === '=') {
        zoomStep(0.85);
      } else if (e.key === '-') {
        zoomStep(1.15);
      } else if (e.key.toLowerCase() === 'q') {
        _vec3.copy(camera.position).sub(controls.target).applyAxisAngle(_vec3b.set(0, 1, 0), 0.16);
        camera.position.copy(controls.target).add(_vec3);
      } else if (e.key.toLowerCase() === 'e') {
        _vec3.copy(camera.position).sub(controls.target).applyAxisAngle(_vec3b.set(0, 1, 0), -0.16);
        camera.position.copy(controls.target).add(_vec3);
      } else if (e.key.toLowerCase() === 'r') {
        applyPreset('reset');
      } else {
        handled = false;
      }
      if (handled) {
        controls.target.x = THREE.MathUtils.clamp(controls.target.x, -30, 30);
        controls.target.z = THREE.MathUtils.clamp(controls.target.z, -24, 24);
        controls.update();
        requestRender();
      }
    };

    const dom = renderer.domElement;
    dom.addEventListener('wheel', onWheelZoomToCursor, { passive: false });
    dom.addEventListener('pointermove', onPointerMove, { passive: true });
    dom.addEventListener('pointerdown', onPointerDown, { passive: true });
    dom.addEventListener('click', onClick);
    dom.addEventListener('dblclick', onDblClick);
    window.addEventListener('keydown', onKeyDown);

    // Render loop with on-demand + active animation + software WebGL pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let elapsed = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl.fenceSync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const needsContinuousLoop = () => {
      const st = stateRef.current;
      if (document.hidden) return false;
      if (st.mode === 'login' && !isReducedMotion && st.qualityTier !== 'low') return true;
      if (st.mode === 'landing') return true;
      if (camTransition.active) return true;
      if (activeDrive) return true;
      if (st.routeTrace || st.pulsingSlotId) return true;
      if (st.mode === 'operations' && st.mapSlots.some((m) => m.is_overstay)) return true;
      return false;
    };

    let themeBlend = initDark ? 1 : 0;

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      const st = stateRef.current;
      const wantDark = st.resolvedDark || st.mode === 'login' || st.mode === 'landing';
      const targetBlend = wantDark ? 1 : 0;
      const blendDiff = Math.abs(themeBlend - targetBlend);
      if (blendDiff > 0.005) {
        themeBlend = THREE.MathUtils.damp(themeBlend, targetBlend, 6, dt);
        _targetColor.setHex(0xdbe7f3).lerp(_vec3b as unknown as THREE.Color, 0);
        const lightCol = new THREE.Color(0xdbe7f3);
        const darkCol = new THREE.Color(0x071426);
        const bgCol = lightCol.lerp(darkCol, themeBlend);
        scene.background = bgCol;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.copy(bgCol);
          scene.fog.density = THREE.MathUtils.lerp(0.0065, 0.0088, themeBlend);
        }
        hemi.intensity = THREE.MathUtils.lerp(1.05, 0.52, themeBlend);
        keyLight.intensity = THREE.MathUtils.lerp(1.55, 0.85, themeBlend);
        rimLight.intensity = THREE.MathUtils.lerp(0.2, 0.45, themeBlend);
        asphaltMat.roughness = THREE.MathUtils.lerp(0.7, 0.36, themeBlend);
        asphaltMat.clearcoat = THREE.MathUtils.lerp(0.05, 0.45, themeBlend);
        asphaltMat.color.setHex(themeBlend > 0.5 ? 0x182436 : 0x64748b);
        for (const bm of lampBulbs) {
          bm.emissiveIntensity = THREE.MathUtils.lerp(0.15, 1.5, themeBlend);
        }
        if (dustPoints) {
          (dustPoints.material as THREE.PointsMaterial).opacity = themeBlend * 0.32;
        }
      }

      // Cinematic modes
      if (st.mode === 'login' && !isReducedMotion) {
        camera.position.x = -22 + Math.sin(elapsed * 0.25) * 4;
        camera.position.z = 20 + Math.cos(elapsed * 0.2) * 3;
        camera.lookAt(-6, 0.8, -6);
      } else if (st.mode === 'landing') {
        const p = THREE.MathUtils.clamp(st.landingProgress, 0, 1);
        camera.position.x = THREE.MathUtils.lerp(-34, -12, p);
        camera.position.y = THREE.MathUtils.lerp(6.5, 22, Math.sin(p * Math.PI * 0.85));
        camera.position.z = THREE.MathUtils.lerp(20, 26, p);
        camera.lookAt(THREE.MathUtils.lerp(-10, 0, p), 0.6, THREE.MathUtils.lerp(0, -4, p));
        landingPropsGroup.children.forEach((child, idx) => {
          child.position.y = 4.5 + idx * 0.5 + Math.sin(elapsed * 1.4 + idx) * 0.35;
          child.rotation.z = Math.sin(elapsed * 0.8 + idx) * 0.12;
        });
      }

      // Smooth damped camera preset / fly-to
      if (camTransition.active) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, camTransition.goalPos.x, 6.5, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, camTransition.goalPos.y, 6.5, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, camTransition.goalPos.z, 6.5, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, camTransition.goalTarget.x, 6.5, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, camTransition.goalTarget.y, 6.5, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, camTransition.goalTarget.z, 6.5, dt);
        if (
          camera.position.distanceTo(camTransition.goalPos) < 0.08 &&
          controls.target.distanceTo(camTransition.goalTarget) < 0.05
        ) {
          camTransition.active = false;
        }
      }

      if (isInteractive) {
        controls.update();
        // Update compass azimuth angle
        const az = Math.atan2(
          camera.position.x - controls.target.x,
          camera.position.z - controls.target.z,
        );
        const deg = Math.round(THREE.MathUtils.radToDeg(az));
        setCompassDeg((prev) => (Math.abs(prev - deg) >= 2 ? deg : prev));
      }

      // Animate star markers & pulse rings
      for (const vis of slotVisuals.values()) {
        if (vis.starMarker.visible) {
          vis.starMarker.rotation.y += dt * 1.6;
          vis.starMarker.position.y = 2.55 + Math.sin(elapsed * 2.5) * 0.12;
        }
        if (vis.pulseRing.visible) {
          const s = 1 + Math.sin(elapsed * 4.5) * 0.12;
          vis.pulseRing.scale.set(s, s, 1);
        }
      }

      // Animate route pulse dot
      if (routePulseDot && routeCurve) {
        const t = (elapsed * 0.35) % 1;
        routeCurve.getPointAt(t, routePulseDot.position);
      }

      // Animate entry/exit driving car & barrier arm
      let entryOpen = false;
      let exitOpen = false;
      if (activeDrive) {
        activeDrive.progress += dt * 0.28;
        if (activeDrive.type === 'entry' && activeDrive.progress < 0.38) entryOpen = true;
        if (activeDrive.type === 'exit' && activeDrive.progress > 0.62) exitOpen = true;

        if (activeDrive.progress >= 1) {
          scene.remove(activeDrive.mesh);
          activeDrive = null;
          syncDataVisuals();
        } else {
          const pt = activeDrive.curve.getPointAt(activeDrive.progress);
          const ahead = activeDrive.curve.getPointAt(Math.min(1, activeDrive.progress + 0.02));
          activeDrive.mesh.position.copy(pt);
          activeDrive.mesh.lookAt(ahead);
        }
      }
      entryGate.armPivot.rotation.x = THREE.MathUtils.damp(
        entryGate.armPivot.rotation.x,
        entryOpen ? -1.35 : 0,
        7,
        dt,
      );
      exitGate.armPivot.rotation.x = THREE.MathUtils.damp(
        exitGate.armPivot.rotation.x,
        exitOpen ? -1.35 : 0,
        7,
        dt,
      );

      renderer.render(scene, camera);

      const keepGoing = needsContinuousLoop() || blendDiff > 0.005;
      if (keepGoing) {
        if (isSwGl) afterDraw(() => requestRender());
        else frameId = requestAnimationFrame(drawFrame);
      }
    };

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        renderDirty = false;
        drawFrame(now);
        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSwGl) afterDraw(done);
        else done();
      });
    }

    if (isInteractive) {
      controls.addEventListener('change', requestRender);
    }

    const onVisibility = () => {
      if (!document.hidden) requestRender();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const onResize = () => {
      if (!mount) return;
      const w = mount.clientWidth || 960;
      const h = mount.clientHeight || 540;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', onResize);

    // Pre-warm shaders when GPU available
    if (!isSwGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibility);
      dom.removeEventListener('wheel', onWheelZoomToCursor);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('click', onClick);
      dom.removeEventListener('dblclick', onDblClick);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      renderer.dispose();
      if (dom.parentNode === mount) mount.removeChild(dom);
      sceneApiRef.current = null;
    };
  }, [webglSupported, mode, zones.length]);

  // Trigger data visual sync whenever map data or theme changes
  useEffect(() => {
    sceneApiRef.current?.syncDataVisuals();
  }, [
    mapSlots,
    selectedSlotId,
    focusedZoneId,
    resolvedDark,
    qualityTier,
    filteredSlotIds,
    routeTrace,
    pulsingSlotId,
  ]);

  useEffect(() => {
    if (cameraPresetTick > 0) sceneApiRef.current?.applyPreset(cameraPreset);
  }, [cameraPreset, cameraPresetTick]);

  useEffect(() => {
    if (flyToTick > 0 && flyToTarget) {
      sceneApiRef.current?.flyTo(flyToTarget.x, flyToTarget.z, flyToTarget.distance ?? 14);
    }
  }, [flyToTick, flyToTarget]);

  useEffect(() => {
    if (drivingAnim) sceneApiRef.current?.startDrivingAnim(drivingAnim);
  }, [drivingAnim]);

  // 2D Interactive Fallback when WebGL is unavailable or lost
  if (!webglSupported || contextLost) {
    return (
      <div className={`relative rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] p-4 overflow-auto ${className}`}>
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs font-semibold text-[var(--sp-text-muted)]">
            2D Interactive Lot View (WebGL fallback active)
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {zones.map((z) => {
            const zSlots = mapSlots.filter((m) => m.zone.id === z.id);
            return (
              <div key={z.id} className="sp-surface-subtle rounded-lg p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-[var(--sp-text)]">{z.label}</span>
                  <span className="text-xs font-mono text-[var(--sp-text-muted)]">
                    {zSlots.filter((s) => s.state === 'available').length}/{zSlots.length} free
                  </span>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                  {zSlots.map((m) => {
                    const selected = selectedSlotId === m.slot.id;
                    const colourCls =
                      m.state === 'available'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : m.state === 'reserved'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                          : 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300';
                    return (
                      <button
                        key={m.slot.id}
                        type="button"
                        onClick={() => {
                          selectSlot(m.slot.id);
                          onSlotClick?.(m.slot.id);
                        }}
                        className={`px-2 py-2 rounded-md border text-xs font-mono font-semibold flex flex-col items-center gap-0.5 ${colourCls} ${
                          selected ? 'ring-2 ring-[#168BFF]' : ''
                        }`}
                      >
                        <span>{m.slot.label}</span>
                        <span className="text-[10px] uppercase opacity-75">{m.slot.type}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const isInteractive = mode === 'driver' || mode === 'operations' || mode === 'explore';

  return (
    <div className={`relative overflow-hidden rounded-xl border border-[var(--sp-border)] ${className}`}>
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="w-full h-full min-h-[340px]" />

      {/* Hover Floating Tooltip */}
      {isInteractive && hoveredInfo && (
        <div
          style={{
            left: Math.min(hoveredInfo.x + 14, 520),
            top: Math.max(12, hoveredInfo.y - 68),
          }}
          className="pointer-events-none absolute z-20 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] px-3 py-2 shadow-lg text-xs"
        >
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold text-[var(--sp-text)]">
              {hoveredInfo.snap.slot.label}
            </span>
            <span className="text-[var(--sp-text-muted)]">· {hoveredInfo.snap.zone.code}</span>
            {hoveredInfo.snap.is_favourite_slot && mode === 'driver' && (
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
            )}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <StatusBadge status={hoveredInfo.snap.state} />
            <span className="uppercase font-mono text-[10px] text-[var(--sp-text-muted)]">
              {hoveredInfo.snap.slot.type}
            </span>
          </div>
        </div>
      )}

      {/* Top-Right Compass */}
      {isInteractive && showHud && !hudCollapsed && (
        <div className="absolute top-3 right-3 z-10 flex items-center gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] px-2.5 py-1.5 text-xs shadow-sm">
          <Compass
            className="h-4 w-4 text-[#168BFF] transition-transform duration-100"
            style={{ transform: `rotate(${-compassDeg}deg)` }}
            aria-hidden="true"
          />
          <span className="font-mono text-[11px] text-[var(--sp-text-muted)]">N</span>
        </div>
      )}

      {/* Bottom-Left Interactive Mini-Map */}
      {isInteractive && showHud && !hudCollapsed && mapSlots.length > 0 && (
        <div className="hidden sm:block absolute bottom-16 left-3 z-10 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] p-2 shadow-md">
          <svg width="136" height="92" viewBox="-32 -25 64 50" aria-label="Parking lot mini-map">
            <rect x="-31" y="-23" width="62" height="46" rx="2" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="0.6" />
            {DESTINATION_BUILDINGS.map((b) => (
              <circle key={b.id} cx={b.x} cy={b.z} r="1.4" fill="#38BDF8" opacity="0.55" />
            ))}
            {mapSlots.map((m) => {
              const fill =
                m.state === 'available'
                  ? '#22C55E'
                  : m.state === 'reserved'
                    ? '#F59E0B'
                    : '#EF4444';
              return (
                <rect
                  key={m.slot.id}
                  x={m.slot.x - 1}
                  y={m.slot.z - 1.5}
                  width="2"
                  height="3"
                  rx="0.4"
                  fill={selectedSlotId === m.slot.id ? '#21D4FD' : fill}
                  className="cursor-pointer"
                  onClick={() => flyToSlot(m.slot.id)}
                />
              );
            })}
          </svg>
        </div>
      )}

      {/* Collapsible Bottom Camera Dock */}
      {isInteractive && showHud && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-1.5 max-w-[95%]">
          <button
            type="button"
            onClick={() => setHudCollapsed((c) => !c)}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--sp-border)] bg-[var(--sp-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--sp-text-muted)] hover:text-[var(--sp-text)] shadow-sm"
          >
            {hudCollapsed ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            <span>{hudCollapsed ? 'Show Controls' : 'Hide Controls'}</span>
          </button>

          {!hudCollapsed && (
            <div className="flex items-center gap-1 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] p-1 shadow-lg overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => triggerCameraPreset('reset')}
                title="Reset view (R)"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
              <button
                type="button"
                onClick={() => triggerCameraPreset('isometric')}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)] whitespace-nowrap shrink-0"
              >
                Isometric
              </button>
              <button
                type="button"
                onClick={() => triggerCameraPreset('top')}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)] whitespace-nowrap shrink-0"
              >
                Top-Down
              </button>
              <button
                type="button"
                onClick={() => triggerCameraPreset('street')}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)] whitespace-nowrap shrink-0"
              >
                Street-Level
              </button>
              <div className="h-4 w-px bg-[var(--sp-border)] mx-0.5" />
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => sceneApiRef.current?.zoomStep(0.82)}
                className="p-1.5 rounded-lg text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => sceneApiRef.current?.zoomStep(1.22)}
                className="p-1.5 rounded-lg text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)]"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              {focusedZoneId && (
                <button
                  type="button"
                  onClick={() => focusZone(null)}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-[#168BFF] hover:bg-[#168BFF]/10 whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="h-3 w-3" />
                  <span>All Zones</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
