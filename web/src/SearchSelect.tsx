import { useId, useState } from 'react';
import { SearchBox, SelectBox } from './native/kit';
import { t } from './i18n';

// 旧对话框（ui.tsx 的 ActionDialog，浏览器自带的 dialog）里选人：上面打字筛，下面是系统下拉。那种对话框盖在最上层，弹出式的 SearchPick 会被它挡住，所以这里不用。
// 新对话框（native/kit 的 ActDialog）用 SearchPick；旧对话框都换掉以后，这个文件一并删
export function SearchSelect({ options, value, onChange, required = false, label = t('选项') }: { options: [string, string][]; value: string; onChange: (v: string) => void; required?: boolean; label?: string }) {
  const [q, setQ] = useState(''), id = useId();
  const word = q.trim().toLocaleLowerCase(), hit = ([, n]: [string, string]) => n.toLocaleLowerCase().includes(word);
  const visible = options.filter((o) => o[0] !== '' && (o[0] === value || hit(o)));
  return <span className="block space-y-2">
    <SearchBox label={t('搜索{label}', { label })} placeholder={t('输入姓名或关键词搜索…')} value={q} onChange={setQ} autoComplete="off" aria-controls={id} />
    <SelectBox id={id} label={label} required={required} value={value} onChange={onChange} blank={t('请选择')} options={visible} />
    {word && !options.some(hit) && <span role="status" className="block text-small text-muted-foreground">{t('没有匹配选项')}</span>}
  </span>;
}
