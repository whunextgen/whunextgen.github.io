import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Input = ({ className, type, ...props }: ComponentProps<'input'>) => <input type={type} data-slot="input"
  className={cn('h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-body transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-bad max-md:h-11', className)} {...props} />;
