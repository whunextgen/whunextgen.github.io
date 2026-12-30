import { cn as merge, clsx, type ClassValue } from 'cn';

// 合并类名。字号的名字（small、sub……）是我们自己定的，cn 不认识，会把 text-body 当成颜色，
// 与 text-muted-foreground 写在一起时字号就丢了。合并前换成它认得的长度写法，合并完换回来
const SIZE = /(^|[\s:])text-(small|sub|body|title|large|stage|code)(?=\s|$)/g;
const BACK = /text-\[length:(small|sub|body|title|large|stage|code)\]/g;
export const cn = (...inputs: ClassValue[]) => merge(clsx(inputs).replace(SIZE, '$1text-[length:$2]')).replace(BACK, 'text-$1');
