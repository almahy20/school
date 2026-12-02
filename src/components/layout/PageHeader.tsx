import { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
  /** Icon bg color class, defaults to 'bg-slate-900' */
  iconColor?: string;
}

/**
 * Unified page header used across ALL listing pages.
 * Ensures consistent padding, border-radius, typography, and layout.
 */
export default function PageHeader({
  icon: Icon,
  title,
  subtitle,
  action,
  className,
  iconColor = 'bg-slate-900',
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        'flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6',
        'bg-white p-4 sm:p-6',
        'rounded-2xl sm:rounded-3xl border border-slate-100 shadow-sm',
        'relative overflow-hidden group',
        className
      )}
    >
      {/* Decorative glow */}
      <div className="absolute top-0 right-0 w-48 h-48 bg-indigo-500/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 pointer-events-none" />

      <div className="flex items-center gap-3.5 sm:gap-4 relative z-10 min-w-0">
        <div
          className={cn(
            'w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center text-white',
            'shadow-md transition-transform duration-300 shrink-0',
            iconColor
          )}
        >
          <Icon className="w-5 h-5 sm:w-6 sm:h-6" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-snug">
            {title}
          </h1>
          {subtitle && (
            <p className="text-slate-500 font-bold text-xs sm:text-sm mt-0.5 truncate">{subtitle}</p>
          )}
        </div>
      </div>

      {action && (
        <div className="relative z-10 flex items-center gap-3 w-full md:w-auto justify-start md:justify-end">
          {action}
        </div>
      )}
    </header>
  );
}
