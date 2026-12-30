import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => <textarea data-slot="textarea"
  className={cn('flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-body transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-bad', className)} {...props} />;
