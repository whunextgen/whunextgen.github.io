// 成员头像：和右上角本人头像同一个来源、同一个组件；没有照片或取不到的显示姓名后两个字
import { cn } from 'cn';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { initial } from '@/app/Toolbar';
import type { Speaker } from './model';

export const Face = ({ who, className }: { who: Speaker; className?: string }) => <Avatar className={cn('text-small', className)}>
  {who.avatar && <AvatarImage src={who.avatar} alt="" referrerPolicy="no-referrer" />}
  <AvatarFallback className="text-[length:inherit] font-semibold text-foreground">{initial(who.name)}</AvatarFallback></Avatar>;
