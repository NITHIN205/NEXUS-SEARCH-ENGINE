import { useEffect, useRef } from 'react';

export type CoreMode = 'idle' | 'searching' | 'results' | 'error';

interface Props {
  mode?: CoreMode;
  className?: string;
}

type Vec3 = [number, number, number];

const CYAN: [number, number, number] = [0, 229, 255];
const ICE: [number, number, number] = [234, 251, 255];
const ULTRA: [number, number, number] = [124, 58, 237];
const VIOLET: [number, number, number] = [150, 110, 255];
const CRIMSON: [number, number, number] = [255, 49, 88];

const rgba = (c: readonly number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/** Geodesic sphere: icosahedron subdivided once (42 vertices, 120 edges), projected to the unit sphere. */
function geodesic(): { vertices: Vec3[]; edges: [number, number][] } {
  const t = (1 + Math.sqrt(5)) / 2;
  const base: Vec3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const vertices: Vec3[] = base.map(normalize);
  const cache = new Map<string, number>();
  const mid = (a: number, b: number) => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const va = vertices[a];
    const vb = vertices[b];
    vertices.push(normalize([(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2]));
    cache.set(key, vertices.length - 1);
    return vertices.length - 1;
  };
  const edgeSet = new Set<string>();
  const edges: [number, number][] = [];
  const addEdge = (a: number, b: number) => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (!edgeSet.has(key)) {
      edgeSet.add(key);
      edges.push([a, b]);
    }
  };
  for (const [a, b, c] of faces) {
    const ab = mid(a, b);
    const bc = mid(b, c);
    const ca = mid(c, a);
    for (const [x, y, z] of [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]) {
      addEdge(x, y);
      addEdge(y, z);
      addEdge(z, x);
    }
  }
  return { vertices, edges };
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function rotate(v: Vec3, yaw: number, pitch: number, roll = 0): Vec3 {
  let [x, y, z] = v;
  // roll (z)
  if (roll) {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    [x, y] = [x * cr - y * sr, x * sr + y * cr];
  }
  // yaw (y axis)
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  [x, z] = [x * cy + z * sy, -x * sy + z * cy];
  // pitch (x axis)
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  [y, z] = [y * cp - z * sp, y * sp + z * cp];
  return [x, y, z];
}

interface Ring {
  radius: number;
  tiltX: number;
  tiltZ: number;
  speed: number;
  color: readonly number[];
  satellites: number[];
  dashed: boolean;
}

/**
 * The NEXUS intelligence core: a real-time 3D scene rendered on a 2D canvas with perspective
 * projection and additive light (no WebGL dependency, works in Safari).
 *
 * - A geodesic lattice (the "index") rotates and tilts toward the pointer.
 * - Three tilted orbital rings carry satellites with light trails.
 * - A scanning plane sweeps through the lattice and lights up the vertices it crosses.
 * - Retrieval pulses travel from the core to lattice nodes; their rate follows `mode`
 *   (idle → searching spins up and scans faster; results → a single expanding shockwave).
 * - Pauses off-screen / in hidden tabs; draws one static frame under prefers-reduced-motion.
 */
export function IntelligenceCore({ mode = 'idle', className = '' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<CoreMode>(mode);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { vertices, edges } = geodesic();
    const nodeSeeds = vertices.map(() => Math.random() * Math.PI * 2);
    const rings: Ring[] = [
      { radius: 1.42, tiltX: 1.18, tiltZ: 0.32, speed: 0.35, color: CYAN, satellites: [0, Math.PI], dashed: false },
      { radius: 1.68, tiltX: 1.42, tiltZ: -0.62, speed: -0.22, color: VIOLET, satellites: [0.7, 2.9, 4.6], dashed: true },
      { radius: 1.98, tiltX: 0.92, tiltZ: 1.05, speed: 0.14, color: ICE, satellites: [1.9], dashed: false },
    ];
    const pulses: { node: number; t: number; color: readonly number[] }[] = [];
    let shock = -1; // 0..1 when a results shockwave is running

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = motionQuery.matches;
    let width = 0, height = 0, dpr = 1;
    let frame = 0;
    let visible = true;
    let last = performance.now();
    let time = 0;
    let yaw = 0.4;
    let spin = 0.18;
    let scanSpeed = 0.55;
    let energy = 0.35;
    let pulseTimer = 0;
    let lastMode: CoreMode = modeRef.current;
    const pointer = { x: 0, y: 0, tx: 0, ty: 0, near: 0 };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reduced) draw();
    };

    const project = (v: Vec3, R: number, cx: number, cy: number) => {
      const camera = 5.2;
      const s = camera / (camera - v[2]);
      return { x: cx + v[0] * R * s, y: cy - v[1] * R * s, s, z: v[2] };
    };

    function draw() {
      const cx = width / 2;
      const cy = height / 2;
      const R = Math.min(width, height) * 0.21;
      const m = modeRef.current;
      const pitch = -0.32 + pointer.y * 0.35;
      const yawNow = yaw + pointer.x * 0.6;

      ctx!.clearRect(0, 0, width, height);
      ctx!.globalCompositeOperation = 'lighter';

      // Volumetric core glow
      const pulse = 0.5 + 0.5 * Math.sin(time * (m === 'searching' ? 6 : 1.6));
      const coreR = R * (0.55 + energy * 0.35 + pulse * 0.06);
      const glow = ctx!.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.4);
      glow.addColorStop(0, rgba(m === 'error' ? CRIMSON : ICE, 0.55 * (0.6 + energy * 0.5)));
      glow.addColorStop(0.18, rgba(m === 'error' ? CRIMSON : CYAN, 0.32 * (0.6 + energy * 0.5)));
      glow.addColorStop(0.5, rgba(ULTRA, 0.12));
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx!.fillStyle = glow;
      ctx!.beginPath();
      ctx!.arc(cx, cy, coreR * 2.4, 0, Math.PI * 2);
      ctx!.fill();

      // Lattice
      const rotated = vertices.map((v) => rotate(v, yawNow, pitch));
      const projected = rotated.map((v) => project(v, R, cx, cy));
      const scanY = Math.sin(time * scanSpeed) * 0.95;

      for (const [a, b] of edges) {
        const pa = projected[a];
        const pb = projected[b];
        const depth = (rotated[a][2] + rotated[b][2]) / 2; // -1 (back) .. 1 (front)
        const front = (depth + 1) / 2;
        const nearScan = Math.max(0, 1 - Math.abs((rotated[a][1] + rotated[b][1]) / 2 - scanY) * 5);
        const alpha = 0.05 + front * 0.22 + nearScan * 0.35 * energy;
        ctx!.strokeStyle = rgba(nearScan > 0.3 ? ICE : CYAN, alpha * 0.35);
        ctx!.lineWidth = 2.6;
        ctx!.beginPath();
        ctx!.moveTo(pa.x, pa.y);
        ctx!.lineTo(pb.x, pb.y);
        ctx!.stroke();
        ctx!.strokeStyle = rgba(nearScan > 0.3 ? ICE : CYAN, alpha);
        ctx!.lineWidth = 0.7;
        ctx!.stroke();
      }

      // Nodes
      projected.forEach((p, i) => {
        const front = (rotated[i][2] + 1) / 2;
        const flicker = 0.5 + 0.5 * Math.sin(time * 1.7 + nodeSeeds[i]);
        const nearScan = Math.max(0, 1 - Math.abs(rotated[i][1] - scanY) * 6);
        const special = i % 9 === 0;
        const color = special ? VIOLET : nearScan > 0.4 ? ICE : CYAN;
        const r = (0.9 + front * 1.6 + nearScan * 1.4) * p.s;
        ctx!.fillStyle = rgba(color, (0.12 + front * 0.2) * (0.6 + flicker * 0.4));
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, r * 3.2, 0, Math.PI * 2);
        ctx!.fill();
        ctx!.fillStyle = rgba(color, 0.35 + front * 0.6);
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx!.fill();
      });

      // Scanning plane: a projected horizontal ellipse through the sphere
      const planeR = Math.sqrt(Math.max(0, 1 - scanY * scanY)) * 1.08;
      ctx!.lineWidth = 1;
      ctx!.beginPath();
      for (let k = 0; k <= 64; k++) {
        const ang = (k / 64) * Math.PI * 2;
        const p = project(rotate([Math.cos(ang) * planeR, scanY, Math.sin(ang) * planeR], 0, pitch), R, cx, cy);
        if (k === 0) ctx!.moveTo(p.x, p.y);
        else ctx!.lineTo(p.x, p.y);
      }
      ctx!.strokeStyle = rgba(ICE, 0.18 + energy * 0.35);
      ctx!.stroke();
      ctx!.fillStyle = rgba(CYAN, 0.025 + energy * 0.03);
      ctx!.fill();

      // Orbital rings with satellites and light trails
      for (const ring of rings) {
        const pts: { x: number; y: number; z: number }[] = [];
        for (let k = 0; k <= 120; k++) {
          const ang = (k / 120) * Math.PI * 2;
          let v: Vec3 = [Math.cos(ang) * ring.radius, 0, Math.sin(ang) * ring.radius];
          v = rotate(v, 0, ring.tiltX, ring.tiltZ);
          v = rotate(v, yawNow * 0.35, pitch);
          pts.push(project(v, R, cx, cy));
        }
        for (let k = 0; k < 120; k++) {
          if (ring.dashed && k % 4 === 0) continue;
          const front = (pts[k].z / ring.radius + 1) / 2;
          ctx!.strokeStyle = rgba(ring.color, 0.05 + front * 0.3);
          ctx!.lineWidth = 0.6 + front * 0.9;
          ctx!.beginPath();
          ctx!.moveTo(pts[k].x, pts[k].y);
          ctx!.lineTo(pts[k + 1].x, pts[k + 1].y);
          ctx!.stroke();
        }
        for (const offset of ring.satellites) {
          for (let trail = 0; trail < 14; trail++) {
            const ang = offset + time * ring.speed * (1 + energy) - trail * 0.035 * Math.sign(ring.speed);
            let v: Vec3 = [Math.cos(ang) * ring.radius, 0, Math.sin(ang) * ring.radius];
            v = rotate(v, 0, ring.tiltX, ring.tiltZ);
            v = rotate(v, yawNow * 0.35, pitch);
            const p = project(v, R, cx, cy);
            const front = (p.z / ring.radius + 1) / 2;
            const fade = 1 - trail / 14;
            ctx!.fillStyle = rgba(trail === 0 ? ICE : ring.color, (0.25 + front * 0.75) * fade * (trail === 0 ? 1 : 0.5));
            ctx!.beginPath();
            ctx!.arc(p.x, p.y, (trail === 0 ? 2.4 : 1.4) * p.s * (0.7 + front * 0.5), 0, Math.PI * 2);
            ctx!.fill();
          }
        }
      }

      // Retrieval pulses from the core to lattice nodes
      for (const pulse of pulses) {
        const target = projected[pulse.node];
        const e = pulse.t < 0.5 ? 2 * pulse.t * pulse.t : 1 - Math.pow(-2 * pulse.t + 2, 2) / 2;
        const x = cx + (target.x - cx) * e;
        const y = cy + (target.y - cy) * e;
        ctx!.strokeStyle = rgba(pulse.color, 0.25 * (1 - pulse.t));
        ctx!.lineWidth = 1;
        ctx!.beginPath();
        ctx!.moveTo(cx, cy);
        ctx!.lineTo(x, y);
        ctx!.stroke();
        ctx!.fillStyle = rgba(ICE, 0.9 * Math.sin(pulse.t * Math.PI));
        ctx!.beginPath();
        ctx!.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx!.fill();
      }

      // Results shockwave
      if (shock >= 0) {
        const r = R * (0.4 + shock * 2.2);
        ctx!.strokeStyle = rgba(CYAN, 0.55 * (1 - shock));
        ctx!.lineWidth = 2 * (1 - shock) + 0.5;
        ctx!.beginPath();
        ctx!.ellipse(cx, cy, r, r * 0.92, 0, 0, Math.PI * 2);
        ctx!.stroke();
      }

      ctx!.globalCompositeOperation = 'source-over';
    }

    const step = (dt: number) => {
      const m = modeRef.current;
      if (m !== lastMode) {
        if (m === 'results') shock = 0;
        lastMode = m;
      }
      const targetSpin = m === 'searching' ? 1.4 : 0.18 + pointer.near * 0.25;
      const targetScan = m === 'searching' ? 2.6 : 0.55;
      const targetEnergy = m === 'searching' ? 1 : m === 'results' ? 0.7 : 0.35 + pointer.near * 0.4;
      spin += (targetSpin - spin) * Math.min(1, dt * 2);
      scanSpeed += (targetScan - scanSpeed) * Math.min(1, dt * 2);
      energy += (targetEnergy - energy) * Math.min(1, dt * 1.5);
      time += dt;
      yaw += spin * dt;
      pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 3);
      pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 3);

      pulseTimer -= dt;
      const interval = m === 'searching' ? 0.07 : 0.55;
      if (pulseTimer <= 0) {
        pulseTimer = interval * (0.6 + Math.random() * 0.8);
        pulses.push({
          node: Math.floor(Math.random() * vertices.length),
          t: 0,
          color: Math.random() < 0.2 ? VIOLET : CYAN,
        });
      }
      for (const p of pulses) p.t += dt * (m === 'searching' ? 1.6 : 0.8);
      while (pulses.length && pulses[0].t >= 1) pulses.shift();
      if (shock >= 0) {
        shock += dt * 0.9;
        if (shock >= 1) shock = -1;
      }
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      step(dt);
      draw();
      frame = requestAnimationFrame(loop);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      if (reduced || !visible || document.hidden) {
        draw();
        return;
      }
      last = performance.now();
      frame = requestAnimationFrame(loop);
    };

    const onPointer = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const nx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
      const ny = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
      pointer.tx = Math.max(-1, Math.min(1, nx));
      pointer.ty = Math.max(-1, Math.min(1, ny));
      pointer.near = Math.max(0, 1 - Math.hypot(nx, ny) / 0.9);
    };
    const onVisibility = () => start();
    const onMotion = () => {
      reduced = motionQuery.matches;
      start();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      start();
    });
    io.observe(canvas);
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    motionQuery.addEventListener('change', onMotion);
    resize();
    start();

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery.removeEventListener('change', onMotion);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="intelligence-core"
      data-mode={mode}
      className={`pointer-events-none block h-full w-full ${className}`}
    />
  );
}
