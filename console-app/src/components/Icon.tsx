import { createElement } from 'react';
import type { IconNode } from 'lucide';

/**
 * Lucide icons as inline SVG (24×24, 2 px stroke, currentColor, round caps and joins), as
 * CommandMAPS draws them (components/icons.tsx), from the `lucide` package PlateWatch already uses.
 */
export function Icon({ node, size = 20, className }: { node: IconNode; size?: number; className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      {node.map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}
