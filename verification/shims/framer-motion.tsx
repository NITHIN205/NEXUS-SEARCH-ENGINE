// LOCAL VERIFICATION SHIM — framer-motion is not installable offline. Renders plain elements and
// applies the final `animate` state so layout matches the settled UI; no actual animation.
import { createElement, forwardRef, Fragment } from 'react';

const MOTION_PROPS = new Set([
  'initial', 'animate', 'exit', 'transition', 'layout', 'layoutId', 'whileHover', 'whileTap', 'variants',
]);

function settledStyle(animate: any, style: any) {
  if (!animate || typeof animate !== 'object') return style;
  const s: any = { ...(style || {}) };
  const transforms: string[] = [];
  for (const [k, v] of Object.entries(animate)) {
    if (k === 'x') transforms.push(`translateX(${typeof v === 'number' ? v + 'px' : v})`);
    else if (k === 'y') transforms.push(`translateY(${typeof v === 'number' ? v + 'px' : v})`);
    else s[k] = v;
  }
  if (transforms.length) s.transform = transforms.join(' ');
  return s;
}

const cache = new Map<string, any>();
export const motion: any = new Proxy({}, {
  get(_t, tag: string) {
    if (!cache.has(tag)) {
      const C = forwardRef((props: any, ref) => {
        const clean: any = {};
        for (const [k, v] of Object.entries(props)) if (!MOTION_PROPS.has(k)) clean[k] = v;
        clean.style = settledStyle(props.animate, props.style);
        return createElement(tag, { ...clean, ref });
      });
      cache.set(tag, C);
    }
    return cache.get(tag);
  },
});
export const AnimatePresence = ({ children }: any) => createElement(Fragment, null, children);
export const LayoutGroup = AnimatePresence;
export const MotionConfig = AnimatePresence;
export const useReducedMotion = () => false;
