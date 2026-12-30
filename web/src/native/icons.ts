// 图标：一个意思一个图标，都从这里取（lucide）。大小只有两种：行内 size-4（16px，跟着文字）、单独放 size-5（20px）；线宽全站一种，写在 index.css。
// 只作装饰的加 aria-hidden；按钮里只有图标的，按钮写 aria-label
export {
  ChevronRight as NextIcon,        // 行尾：点开、进下一级；分步里的下一页
  ChevronLeft as BackIcon,         // 返回、上一页
  ChevronDown as DownIcon,         // 展开、下拉
  ChevronUp as UpIcon,             // 收起
  ChevronsUpDown as ChooseIcon,    // 可搜索的下拉
  ArrowUpRight as OpenIcon,        // 开新窗口、去站外
  ArrowUp as SortUpIcon, ArrowDown as SortDownIcon,   // 列的排序方向；上移、下移
  Check as DoneIcon,               // 完成、已选
  X as CloseIcon,                  // 关闭、去掉
  Plus as AddIcon,                 // 新增
  Trash2 as DeleteIcon,            // 删除
  Pencil as EditIcon,              // 修改
  Ellipsis as MoreIcon,            // 更多
  Download as DownloadIcon,        // 下载
  Upload as UploadIcon,            // 上传
  Paperclip as FileIcon,           // 附件
  Search as SearchIcon,            // 搜索
  ListFilter as FilterIcon,        // 筛选
  Copy as CopyIcon,                // 复制
  Clock as WaitIcon,               // 在走
  CircleDot as TodoIcon,           // 等人办
  CircleCheck as OkIcon,           // 办完
  CircleMinus as OffIcon,          // 不再办
  TriangleAlert as AlertIcon,      // 要留意、出错
  Info as InfoIcon,                // 说明
  Maximize as FullIcon,            // 全屏、投屏
  LoaderCircle as BusyIcon,        // 正在办
} from 'lucide-react';
