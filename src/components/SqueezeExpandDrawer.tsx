import { ReactNode } from 'react';

interface SqueezeExpandDrawerProps {
  open: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * GPU-friendly height & opacity squeeze/expand drawer using grid-template-rows (0fr -> 1fr)
 * so expanding rows smoothly push sibling rows down without abrupt jumps.
 */
export function SqueezeExpandDrawer({
  open,
  children,
  className = '',
}: SqueezeExpandDrawerProps) {
  return (
    <div
      className={`squeeze-drawer ${className}`}
      data-open={open ? 'true' : 'false'}
      aria-hidden={!open}
    >
      <div className="squeeze-drawer-inner">{children}</div>
    </div>
  );
}
