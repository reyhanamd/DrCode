'use client';

import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { PartyPopper } from 'lucide-react';

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rotation: number;
  rotationSpeed: number;
  shape: 'rect' | 'circle' | 'ribbon';
  alpha: number;
}

const CONFETTI_COLORS = [
  '#6338f5',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#3b82f6',
  '#f97316',
];

export interface PrCelebrationProps {
  active: boolean;
  prNumber?: number;
  onDone?: () => void;
}

export function PrCelebration({ active, prNumber, onDone }: PrCelebrationProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const w = window.innerWidth;
    const h = window.innerHeight;
    const pieces: ConfettiPiece[] = [];

    const spawnBurst = (originX: number, originY: number, dirX: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI / 2 + dirX * (0.25 + Math.random() * 0.55) + (Math.random() - 0.5) * 0.45;
        const speed = 9 + Math.random() * 14;
        const shapes: ConfettiPiece['shape'][] = ['rect', 'circle', 'ribbon'];
        pieces.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 3,
          size: 5 + Math.random() * 7,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          rotation: Math.random() * Math.PI * 2,
          rotationSpeed: (Math.random() - 0.5) * 0.28,
          shape: shapes[i % shapes.length],
          alpha: 1,
        });
      }
    };

    // Dual party cracker cannons + top-center burst
    spawnBurst(w * 0.12, h * 0.88, 0.7, 50);
    spawnBurst(w * 0.88, h * 0.88, -0.7, 50);
    spawnBurst(w * 0.5, h * 0.25, 0, 35);

    let rafId = 0;
    const startedAt = performance.now();

    const frame = (now: number) => {
      const elapsed = now - startedAt;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      let alive = 0;
      for (const p of pieces) {
        p.vy += 0.26; // gravity
        p.vx *= 0.99; // air drag
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.rotationSpeed;
        if (elapsed > 2600) {
          p.alpha = Math.max(0, p.alpha - 0.025);
        }
        if (p.alpha <= 0 || p.y > window.innerHeight + 60) continue;
        alive++;

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;

        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.shape === 'ribbon') {
          ctx.fillRect(-p.size * 0.25, -p.size, p.size * 0.5, p.size * 1.9);
        } else {
          ctx.fillRect(-p.size * 0.5, -p.size * 0.35, p.size, p.size * 0.7);
        }
        ctx.restore();
      }

      if (alive > 0 && elapsed < 4200) {
        rafId = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        if (onDone) onDone();
      }
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [active, onDone]);

  return (
    <AnimatePresence>
      {active && (
        <div
          className="fixed inset-0 z-[120] pointer-events-none flex items-start justify-center pt-16 px-4"
          aria-live="polite"
        >
          <canvas ref={canvasRef} className="fixed inset-0 w-full h-full pointer-events-none" />
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 420, damping: 24 }}
            className="relative z-10 inline-flex items-center gap-3 px-5 py-3 rounded-2xl bg-[#17153b] text-white shadow-2xl border border-white/15"
          >
            <span className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
              <PartyPopper className="w-4.5 h-4.5" />
            </span>
            <div className="text-left">
              <div className="text-[14px] font-bold leading-tight">
                {prNumber ? `Pull Request #${prNumber} Shipped!` : 'Pull Request Shipped!'}
              </div>
              <div className="text-[12px] text-indigo-200">
                Marked and saved with fix code &amp; description.
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
