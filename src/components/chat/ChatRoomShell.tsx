import { useEffect, useState, type ReactNode } from 'react';

interface ChatRoomShellProps {
  children: ReactNode;
  onKeyboardResize?: () => void;
}

/**
 * Provides a keyboard-resilient full-height chat container across mobile WebView,
 * Safari/Chrome visualViewport, and desktop screens.
 */
export function ChatRoomShell({ children, onKeyboardResize }: ChatRoomShellProps) {
  const [viewportStyle, setViewportStyle] = useState<{
    isMobileViewport: boolean;
    top: number;
    height: number;
  }>(() => ({
    isMobileViewport: typeof window !== 'undefined' ? window.innerWidth < 1024 : false,
    top: 0,
    height: typeof window !== 'undefined' ? window.visualViewport?.height || window.innerHeight : 0,
  }));

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const updateViewport = () => {
      const isMobile = window.innerWidth < 1024;
      const vv = window.visualViewport;
      const nextHeight = vv?.height || window.innerHeight;
      const nextTop = vv?.offsetTop || 0;

      setViewportStyle((prev) => {
        if (prev.height > nextHeight + 80) {
          onKeyboardResize?.();
        }
        if (
          prev.isMobileViewport === isMobile &&
          Math.abs(prev.top - nextTop) < 2 &&
          Math.abs(prev.height - nextHeight) < 2
        ) {
          return prev;
        }
        return { isMobileViewport: isMobile, top: nextTop, height: nextHeight };
      });
    };

    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);

    return () => {
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, [onKeyboardResize]);

  return (
    <div
      dir="rtl"
      style={
        viewportStyle.isMobileViewport && viewportStyle.height > 0
          ? {
              position: 'fixed',
              left: 0,
              right: 0,
              top: `${viewportStyle.top}px`,
              height: `${viewportStyle.height}px`,
              zIndex: 40,
            }
          : undefined
      }
      className="flex flex-col h-full w-full min-h-0 bg-slate-100/70 overflow-hidden"
    >
      <div className="flex flex-col flex-1 min-h-0 w-full max-w-4xl mx-auto lg:my-3 lg:rounded-3xl lg:border lg:border-slate-200/80 lg:shadow-lg overflow-hidden bg-white">
        {children}
      </div>
    </div>
  );
}
