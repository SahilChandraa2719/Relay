import { useState } from 'react';
import { getInitials, sanitizeSafeUrl } from '@/src/lib/validation';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-base',
  xl: 'h-24 w-24 text-2xl sm:h-28 sm:w-28 sm:text-3xl',
};

const BG_PALETTE = [
  'bg-slate-800 text-slate-100',
  'bg-blue-900 text-blue-100',
  'bg-zinc-800 text-zinc-100',
  'bg-sky-900 text-sky-100',
  'bg-neutral-800 text-neutral-100',
];

function pickColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return BG_PALETTE[Math.abs(hash) % BG_PALETTE.length];
}

export function Avatar({ src, name, size = 'md', online, className = '' }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const safeSrc = sanitizeSafeUrl(src || '', true);

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      {safeSrc && !failed ? (
        <img
          src={safeSrc}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`${SIZE_MAP[size]} rounded-full object-cover bg-slate-200 dark:bg-slate-800`}
        />
      ) : (
        <div
          aria-label={name}
          className={`${SIZE_MAP[size]} ${pickColor(name)} inline-flex items-center justify-center rounded-full font-semibold select-none`}
        >
          {getInitials(name)}
        </div>
      )}
      {online && (
        <span
          aria-label="Online"
          className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#0B0D11]"
        />
      )}
    </div>
  );
}
