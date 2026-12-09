import React, { useEffect, useRef } from 'react';
import { useSmartParkStore } from '../../store/useSmartParkStore';

interface RippleNode {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  speed: number;
  tint: string;
}

interface DropletNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  radius: number;
  tint: string;
}

export const WaterRippleCursor: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const resolvedDark = useSmartParkStore((s) => s.resolvedDark);
  const reduceMotionOverride = useSmartParkStore(
    (s) => s.user?.preferences.reduce_motion_override ?? false,
  );

  useEffect(() => {
    if (!enabled || reduceMotionOverride) return;
    if (typeof window === 'undefined') return;
    const finePointer = window.matchMedia('(pointer: fine)').matches;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const ripples: RippleNode[] = [];
    const droplets: DropletNode[] = [];
    const pointer = { x: -100, y: -100, rx: -100, ry: -100, active: false, down: false };
    let lastMoveRipple = 0;
    let cursorMode: 'default' | 'button' | 'bay' | 'input' | 'drag' = 'default';
    let rafId = 0;

    const palette = resolvedDark
      ? { dot: '33, 212, 253', ring: '22, 139, 255', bay: '22, 199, 183' }
      : { dot: '22, 139, 255', ring: '11, 25, 48', bay: '13, 148, 136' };

    const detectContext = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) {
        cursorMode = 'default';
        return;
      }
      if (target.closest('[data-cursor-input="true"], input, textarea, select')) {
        cursorMode = 'input';
      } else if (target.closest('[data-cursor-bay="true"]')) {
        cursorMode = 'bay';
      } else if (target.closest('button, a, [role="button"]')) {
        cursorMode = 'button';
      } else if (target.closest('canvas') && pointer.down) {
        cursorMode = 'drag';
      } else {
        cursorMode = 'default';
      }
    };

    const spawnRipple = (x: number, y: number, maxR: number, speed: number, tint: string) => {
      if (ripples.length > 20) ripples.shift();
      ripples.push({ x, y, r: 4, maxR, alpha: 0.42, speed, tint });
    };

    const onMove = (e: MouseEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      if (pointer.rx < 0) {
        pointer.rx = e.clientX;
        pointer.ry = e.clientY;
      }
      detectContext(e.target);

      const now = performance.now();
      if (now - lastMoveRipple > 75 && cursorMode !== 'input') {
        lastMoveRipple = now;
        const tint = cursorMode === 'bay' ? palette.bay : palette.ring;
        spawnRipple(e.clientX, e.clientY, cursorMode === 'button' ? 30 : 22, 0.85, tint);
      }
    };

    const onDown = (e: MouseEvent) => {
      pointer.down = true;
      detectContext(e.target);
      const tint = cursorMode === 'bay' ? palette.bay : palette.dot;
      spawnRipple(e.clientX, e.clientY, 44, 1.35, tint);
      spawnRipple(e.clientX, e.clientY, 26, 1.0, palette.ring);
      for (let i = 0; i < 4; i++) {
        if (droplets.length > 16) droplets.shift();
        const angle = (Math.PI * 2 * i) / 4 + Math.random() * 0.6;
        const spd = 1.2 + Math.random() * 1.4;
        droplets.push({
          x: e.clientX,
          y: e.clientY,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          alpha: 0.65,
          radius: 1.8,
          tint: palette.dot,
        });
      }
    };

    const onUp = () => {
      pointer.down = false;
    };

    const onLeave = () => {
      pointer.active = false;
    };

    window.addEventListener('resize', resize);
    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('mousedown', onDown, { passive: true });
    window.addEventListener('mouseup', onUp, { passive: true });
    document.addEventListener('mouseleave', onLeave);

    const render = () => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      if (pointer.active) {
        pointer.rx += (pointer.x - pointer.rx) * 0.22;
        pointer.ry += (pointer.y - pointer.ry) * 0.22;

        const targetRingR =
          cursorMode === 'input'
            ? 8
            : cursorMode === 'button'
              ? 18
              : cursorMode === 'bay'
                ? 20
                : cursorMode === 'drag'
                  ? 16
                  : 13;

        // Subtle outer ring
        ctx.beginPath();
        ctx.arc(pointer.rx, pointer.ry, targetRingR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${cursorMode === 'bay' ? palette.bay : palette.ring}, ${
          cursorMode === 'button' ? 0.52 : 0.28
        })`;
        ctx.lineWidth = cursorMode === 'button' ? 1.5 : 1.1;
        ctx.stroke();

        // Droplet dot
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, cursorMode === 'input' ? 2 : 3, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${palette.dot}, ${cursorMode === 'input' ? 0.45 : 0.72})`;
        ctx.fill();
      }

      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += rp.speed;
        rp.alpha *= 0.94;
        if (rp.r >= rp.maxR || rp.alpha <= 0.02) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rp.tint}, ${rp.alpha.toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      for (let i = droplets.length - 1; i >= 0; i--) {
        const d = droplets[i];
        d.x += d.vx;
        d.y += d.vy;
        d.vx *= 0.94;
        d.vy *= 0.94;
        d.alpha *= 0.9;
        if (d.alpha <= 0.03) {
          droplets.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${d.tint}, ${d.alpha.toFixed(3)})`;
        ctx.fill();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      document.removeEventListener('mouseleave', onLeave);
    };
  }, [enabled, resolvedDark, reduceMotionOverride]);

  if (!enabled || reduceMotionOverride) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[70] pointer-events-none"
    />
  );
};
