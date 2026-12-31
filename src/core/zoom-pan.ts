export interface ZoomPanController {
  setTarget: (el: HTMLElement | null) => void;
  reset: () => void;
  isZoomed: () => boolean;
  /** Returns true once if the last pointer interaction was a drag pan. */
  consumeDrag: () => boolean;
  destroy: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DRAG_THRESHOLD = 5;

export function createZoomPan(stage: HTMLElement, isEnabled: () => boolean): ZoomPanController {
  let target: HTMLElement | null = null;
  let scale = 1;
  let tx = 0;
  let ty = 0;

  let dragging = false;
  let movedPastThreshold = false;
  let startX = 0;
  let startY = 0;
  let startTx = 0;
  let startTy = 0;

  const apply = () => {
    if (!target) return;
    target.style.transformOrigin = 'center center';
    if (scale <= 1) {
      target.style.transform = '';
      stage.style.cursor = '';
    } else {
      target.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
      stage.style.cursor = dragging ? 'grabbing' : 'grab';
    }
  };

  const reset = () => {
    scale = 1;
    tx = 0;
    ty = 0;
    dragging = false;
    apply();
  };

  const onWheel = (ev: WheelEvent) => {
    if (!isEnabled() || !target || (!ev.ctrlKey && !ev.metaKey)) return;
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    scale = Math.abs(next - 1) < 0.03 ? 1 : next;
    if (scale === 1) {
      tx = 0;
      ty = 0;
    }
    apply();
  };

  const onDblClick = (ev: MouseEvent) => {
    if (!isEnabled() || !target) return;
    ev.preventDefault();
    if (scale > 1) {
      reset();
      return;
    }
    const rect = stage.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - ev.clientX;
    const dy = rect.top + rect.height / 2 - ev.clientY;
    scale = 2;
    tx = dx;
    ty = dy;
    apply();
  };

  const onPointerDown = (ev: PointerEvent) => {
    if (!isEnabled() || scale <= 1 || ev.button !== 0) return;
    dragging = true;
    movedPastThreshold = false;
    startX = ev.clientX;
    startY = ev.clientY;
    startTx = tx;
    startTy = ty;
    stage.setPointerCapture(ev.pointerId);
    apply();
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (!dragging) return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      movedPastThreshold = true;
    }
    tx = startTx + dx;
    ty = startTy + dy;
    apply();
  };

  const onPointerUp = (ev: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    if (stage.hasPointerCapture(ev.pointerId)) {
      stage.releasePointerCapture(ev.pointerId);
    }
    apply();
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === '0' && isEnabled() && scale > 1) {
      reset();
    }
  };

  stage.addEventListener('wheel', onWheel, { passive: false });
  stage.addEventListener('dblclick', onDblClick);
  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('keydown', onKeyDown);

  return {
    setTarget: (el) => {
      target = el;
      apply();
    },
    reset,
    isZoomed: () => scale > 1,
    consumeDrag: () => {
      const wasDrag = movedPastThreshold;
      movedPastThreshold = false;
      return wasDrag;
    },
    destroy: () => {
      reset();
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('dblclick', onDblClick);
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
    },
  };
}
