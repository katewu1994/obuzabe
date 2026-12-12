'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Minus, Plus, Scan } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './WallStage.module.css';

export type ViewBox = { x: number; y: number; w: number; h: number };

type Props = {
  focus: ViewBox;
  children: ReactNode;
  onFit?: () => void;
  ariaLabel: string;
};

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

/** Zoom and pan for inspecting photos and editing annotations. */
export function PhotoStage({ focus, children, onFit, ariaLabel }: Props) {
  const t = useTranslations('stage');
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [vb, setVb] = useState<ViewBox>(focus);
  const vbRef = useRef(vb);
  vbRef.current = vb;
  const anim = useRef<number>(0);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(anim.current);
    };
  }, []);

  /** Expand a target box to the host aspect ratio so it is fully visible. */
  const fitBox = useCallback(
    (b: ViewBox): ViewBox => {
      const ar = Math.max(1, size.w) / Math.max(1, size.h);
      let { x, y, w, h } = b;
      if (w / h < ar) {
        const nw = h * ar;
        x -= (nw - w) / 2;
        w = nw;
      } else {
        const nh = w / ar;
        y -= (nh - h) / 2;
        h = nh;
      }
      return { x, y, w, h };
    },
    [size],
  );

  const animateTo = useCallback((target: ViewBox, ms = 650) => {
    cancelAnimationFrame(anim.current);
    const from = vbRef.current;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = ease(Math.min(1, (now - t0) / ms));
      setVb({
        x: from.x + (target.x - from.x) * k,
        y: from.y + (target.y - from.y) * k,
        w: from.w + (target.w - from.w) * k,
        h: from.h + (target.h - from.h) * k,
      });
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, []);

  const zoomBy = useCallback(
    (f: number, cx?: number, cy?: number) => {
      const v = vbRef.current;
      const px = cx ?? v.x + v.w / 2;
      const py = cy ?? v.y + v.h / 2;
      const w = Math.min(1400, Math.max(90, v.w * f));
      const h = (w / v.w) * v.h;
      return { x: px - ((px - v.x) * w) / v.w, y: py - ((py - v.y) * h) / v.h, w, h };
    },
    [],
  );

  const focusKey = `${focus.x.toFixed(1)}:${focus.y.toFixed(1)}:${focus.w.toFixed(1)}:${focus.h.toFixed(1)}:${size.w}:${size.h}`;
  const first = useRef(true);
  useEffect(() => {
    const target = fitBox(focus);
    if (first.current) {
      first.current = false;
      setVb(target);
      return;
    }
    animateTo(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  // drag to pan — capture the pointer only once it really moves, so plain
  // clicks still reach holds and other SVG children
  const drag = useRef<{ id: number; x: number; y: number; vb: ViewBox; moved: boolean } | null>(null);
  const justPanned = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as Element).closest('[data-nopan]')) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, vb: vbRef.current, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
      d.moved = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    cancelAnimationFrame(anim.current);
    const s = d.vb.w / Math.max(1, size.w);
    setVb({ ...d.vb, x: d.vb.x - (e.clientX - d.x) * s, y: d.vb.y - (e.clientY - d.y) * s });
  };
  const onPointerUp = () => {
    justPanned.current = !!drag.current?.moved;
    drag.current = null;
  };
  const onClickCapture = (e: React.MouseEvent) => {
    if (justPanned.current) {
      justPanned.current = false;
      e.stopPropagation();
    }
  };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(anim.current);
      const r = el.getBoundingClientRect();
      const v = vbRef.current;
      const cx = v.x + ((e.clientX - r.left) / r.width) * v.w;
      const cy = v.y + ((e.clientY - r.top) / r.height) * v.h;
      setVb(zoomBy(Math.exp(e.deltaY * 0.0015), cx, cy));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  return (
    <div
      ref={host}
      className={`${styles.stage} ${styles.grab}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={onClickCapture}
    >
      <svg
        className={styles.svg}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={ariaLabel}
      >
        {children}
      </svg>
      <div className={styles.zoom} data-nopan>
        <button type="button" aria-label={t('zoomIn')} onClick={() => animateTo(zoomBy(0.75), 260)}>
          <Plus size={16} />
        </button>
        <button type="button" aria-label={t('zoomOut')} onClick={() => animateTo(zoomBy(1.33), 260)}>
          <Minus size={16} />
        </button>
        <button type="button" aria-label={t('fit')} onClick={() => { onFit?.(); animateTo(fitBox(focus)); }}>
          <Scan size={15} />
        </button>
      </div>
    </div>
  );
}
