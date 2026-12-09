import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VehicleType } from '../shared/parking';
import { useSmartParkStore } from '../store/useSmartParkStore';
import { buildCompositeVehicle, detectSoftwareGl, isWebGLAvailable } from './proceduralAssets';

export const VehicleTurntableCanvas: React.FC<{
  type: VehicleType;
  colour: string;
  className?: string;
}> = ({ type, colour, className = 'h-48 w-full' }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const resolvedDark = useSmartParkStore((s) => s.resolvedDark);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !isWebGLAvailable()) return;

    const isSwGl = detectSoftwareGl();
    const width = mount.clientWidth || 320;
    const height = mount.clientHeight || 192;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(resolvedDark ? '#0B1930' : '#EEF3FA');

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    camera.position.set(4.2, 2.35, 4.4);
    camera.lookAt(0, 0.55, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSwGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSwGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    const key = new THREE.DirectionalLight(0xfff7ed, 1.4);
    key.position.set(4, 6, 4);
    scene.add(hemi, key);

    // Turntable plinth
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(2.35, 2.5, 0.14, 36),
      new THREE.MeshStandardMaterial({
        color: resolvedDark ? '#102A46' : '#CBD5E1',
        roughness: 0.35,
        metalness: 0.3,
      }),
    );
    plinth.position.y = -0.07;
    scene.add(plinth);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.2, 2.32, 48),
      new THREE.MeshBasicMaterial({
        color: '#168BFF',
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    scene.add(ring);

    const vehicle = buildCompositeVehicle(type, colour, { detailed: true });
    scene.add(vehicle);

    let frameId = 0;
    let angle = 0.6;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderOnce = () => {
      vehicle.rotation.y = angle;
      renderer.render(scene, camera);
    };

    if (reduced || isSwGl) {
      renderOnce();
    } else {
      let last = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (!document.hidden) {
          angle += dt * 0.55;
          renderOnce();
        }
        frameId = requestAnimationFrame(tick);
      };
      frameId = requestAnimationFrame(tick);
    }

    const onResize = () => {
      if (!mount) return;
      const w = mount.clientWidth || 320;
      const h = mount.clientHeight || 192;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderOnce();
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [type, colour, resolvedDark]);

  return (
    <div
      ref={mountRef}
      className={`rounded-xl overflow-hidden border border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] ${className}`}
      aria-label={`3D preview of ${type}`}
    />
  );
};
