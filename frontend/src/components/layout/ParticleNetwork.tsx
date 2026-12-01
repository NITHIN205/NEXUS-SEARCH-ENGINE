import { useEffect, useRef } from 'react';

type RGB = readonly [number, number, number];

// Cinematic red spectrum (the background signal palette).
const RED_PRIMARY: RGB = [255, 59, 92];
const RED_DEEP: RGB = [196, 30, 58];
const RED_DIM: RGB = [138, 20, 40];
const RED_BRIGHT: RGB = [255, 105, 128];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** depth 0.25 (far) .. 1 (near): scales size, brightness, speed and parallax */
  z: number;
  r: number;
  color: RGB;
  phase: number;
  red: boolean;
}

interface Packet {
  from: Particle;
  to: Particle;
  t: number;
  speed: number;
  red: boolean;
}

const LINK_DISTANCE = 150;

function pickColor(): { color: RGB; red: boolean } {
  const roll = Math.random();
  if (roll < 0.035) return { color: RED_BRIGHT, red: true };
  if (roll < 0.12) return { color: RED_DIM, red: false };
  if (roll < 0.42) return { color: RED_DEEP, red: false };
  return { color: RED_PRIMARY, red: false };
}

function rgba(c: RGB, a: number): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;
}

/**
 * Full-screen particle network on a single canvas.
 *
 * - Depth-layered particles drift independently and wrap around the edges.
 * - Nearby particles are linked by thin lines whose opacity falls off with distance; neighbour
 *   search uses a uniform grid so the cost stays roughly linear in the particle count.
 * - Occasional "packets" travel along links; a few particles carry a sparse red signal.
 * - Pointer movement adds gentle parallax. The canvas never receives pointer events.
 * - Pauses while the tab is hidden; renders a single static frame under prefers-reduced-motion.
 */
export function ParticleNetwork() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = motionQuery.matches;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles: Particle[] = [];
    let packets: Packet[] = [];
    let frame = 0;
    let last = performance.now();
    let packetTimer = 0;
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

    const build = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const count = Math.round(Math.min(160, Math.max(45, (width * height) / 10500)));
      particles = Array.from({ length: count }, () => {
        const z = 0.25 + Math.random() * 0.75;
        const angle = Math.random() * Math.PI * 2;
        const speed = 6 + Math.random() * 14; // px per second at z = 1
        const { color, red } = pickColor();
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          z,
          r: 0.6 + z * 1.5,
          color,
          phase: Math.random() * Math.PI * 2,
          red,
        };
      });
      packets = [];
    };

    const step = (dt: number) => {
      const margin = 40;
      for (const p of particles) {
        p.x += p.vx * p.z * dt;
        p.y += p.vy * p.z * dt;
        if (p.x < -margin) p.x = width + margin;
        else if (p.x > width + margin) p.x = -margin;
        if (p.y < -margin) p.y = height + margin;
        else if (p.y > height + margin) p.y = -margin;
      }
      pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 2.5);
      pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 2.5);

      packetTimer -= dt;
      if (packetTimer <= 0 && particles.length > 1) {
        packetTimer = 0.35 + Math.random() * 0.6;
        const from = particles[Math.floor(Math.random() * particles.length)];
        let best: Particle | null = null;
        let bestD = LINK_DISTANCE * LINK_DISTANCE;
        for (const q of particles) {
          if (q === from) continue;
          const dx = q.x - from.x;
          const dy = q.y - from.y;
          const d = dx * dx + dy * dy;
          if (d < bestD && d > 400) {
            bestD = d;
            best = q;
          }
        }
        if (best) packets.push({ from, to: best, t: 0, speed: 0.6 + Math.random() * 0.6, red: from.red || Math.random() < 0.06 });
      }
      for (const pk of packets) pk.t += pk.speed * dt;
      packets = packets.filter((pk) => pk.t < 1);
    };

    const screen = (p: Particle) => {
      const parallax = 18 * p.z;
      return {
        x: p.x + (pointer.x / Math.max(width, 1) - 0.5) * parallax,
        y: p.y + (pointer.y / Math.max(height, 1) - 0.5) * parallax,
      };
    };

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height);
      const positions = particles.map(screen);

      // Uniform grid for neighbour search.
      const cell = LINK_DISTANCE;
      const cols = Math.ceil((width + 2 * cell) / cell);
      const grid = new Map<number, number[]>();
      positions.forEach((pos, i) => {
        const key = Math.floor((pos.y + cell) / cell) * cols + Math.floor((pos.x + cell) / cell);
        const bucket = grid.get(key);
        if (bucket) bucket.push(i);
        else grid.set(key, [i]);
      });

      ctx.lineWidth = 0.7;
      for (let i = 0; i < particles.length; i++) {
        const a = positions[i];
        const cx = Math.floor((a.x + cell) / cell);
        const cy = Math.floor((a.y + cell) / cell);
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          for (let gx = cx - 1; gx <= cx + 1; gx++) {
            const bucket = grid.get(gy * cols + gx);
            if (!bucket) continue;
            for (const j of bucket) {
              if (j <= i) continue;
              const b = positions[j];
              const dx = a.x - b.x;
              const dy = a.y - b.y;
              const d2 = dx * dx + dy * dy;
              if (d2 > LINK_DISTANCE * LINK_DISTANCE) continue;
              const fade = 1 - Math.sqrt(d2) / LINK_DISTANCE;
              const depth = Math.min(particles[i].z, particles[j].z);
              const isRed = particles[i].red || particles[j].red;
              const alpha = fade * fade * depth * (isRed ? 0.42 : 0.5);
              ctx.strokeStyle = rgba(isRed ? RED_PRIMARY : particles[i].z > particles[j].z ? particles[i].color : particles[j].color, alpha);
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }
        }
      }

      const seconds = time / 1000;
      particles.forEach((p, i) => {
        const pos = positions[i];
        const pulse = p.red ? 0.55 + 0.45 * Math.sin(seconds * 2.2 + p.phase) : 0.75 + 0.25 * Math.sin(seconds * 0.9 + p.phase);
        const alpha = (0.35 + 0.65 * p.z) * pulse;
        ctx.fillStyle = rgba(p.color, alpha * 0.12);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, p.r * 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rgba(p.color, alpha);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      });

      for (const pk of packets) {
        const a = screen(pk.from);
        const b = screen(pk.to);
        const x = a.x + (b.x - a.x) * pk.t;
        const y = a.y + (b.y - a.y) * pk.t;
        const fade = Math.sin(pk.t * Math.PI);
        const color = pk.red ? RED_BRIGHT : RED_PRIMARY;
        ctx.fillStyle = rgba(color, 0.18 * fade);
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rgba(color, 0.95 * fade);
        ctx.beginPath();
        ctx.arc(x, y, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      step(dt);
      draw(now);
      frame = requestAnimationFrame(loop);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      if (reduced) {
        draw(performance.now());
        return;
      }
      last = performance.now();
      frame = requestAnimationFrame(loop);
    };

    const onResize = () => {
      build();
      start();
    };
    const onPointer = (e: PointerEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
    };
    const onVisibility = () => {
      if (document.hidden) cancelAnimationFrame(frame);
      else start();
    };
    const onMotionChange = () => {
      reduced = motionQuery.matches;
      start();
    };

    pointer.tx = pointer.x = window.innerWidth / 2;
    pointer.ty = pointer.y = window.innerHeight / 2;
    build();
    start();

    let resizeTimer = 0;
    const debouncedResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(onResize, 150);
    };
    window.addEventListener('resize', debouncedResize);
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    motionQuery.addEventListener('change', onMotionChange);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', debouncedResize);
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery.removeEventListener('change', onMotionChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="particle-network"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
}
