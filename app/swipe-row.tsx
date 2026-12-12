"use client";
import "./theme/swipe-row.css";
import { useRef, useState, type ReactNode } from "react";

/**
 * A list row you can swipe sideways on a touch screen to run one action
 * (used by the notification lists to mark an item read or unread).
 * Mouse users get the same action from the row's own button, so the
 * swipe only listens to touch and pen.
 */
export default function SwipeRow({
  children,
  label,
  onSwipe,
  className = "",
}: {
  children: ReactNode;
  label: string;
  onSwipe: () => void;
  className?: string;
}) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null),
    swiped = useRef(false),
    [dx, setDx] = useState(0),
    [dragging, setDragging] = useState(false);
  const LIMIT = 96,
    TRIGGER = 64;

  const end = () => {
    if (!start.current) return;
    if (Math.abs(dx) >= TRIGGER) {
      swiped.current = true;
      onSwipe();
      // A swipe is not a tap: ignore the click the browser sends right after.
      setTimeout(() => (swiped.current = false), 350);
    }
    start.current = null;
    setDragging(false);
    setDx(0);
  };

  return (
    <li
      className={`rw-swipe ${className} ${dragging ? "dragging" : ""} ${dx > 0 ? "right" : dx < 0 ? "left" : ""}`}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || e.pointerId !== s.id) return;
        const x = e.clientX - s.x,
          y = e.clientY - s.y;
        if (!dragging) {
          // Let a vertical scroll win; only a clearly sideways drag swipes.
          if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) return void (start.current = null);
          if (Math.abs(x) < 10) return;
          setDragging(true);
        }
        setDx(Math.max(-LIMIT, Math.min(LIMIT, x)));
      }}
      onPointerUp={end}
      onPointerCancel={() => {
        start.current = null;
        setDragging(false);
        setDx(0);
      }}
      onClickCapture={(e) => {
        if (swiped.current || dragging) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <span className={`rw-swipe-action ${Math.abs(dx) >= TRIGGER ? "armed" : ""}`} aria-hidden="true">
        {label}
      </span>
      <div className="rw-swipe-body" style={{ transform: dx ? `translateX(${dx}px)` : undefined }}>
        {children}
      </div>
    </li>
  );
}
