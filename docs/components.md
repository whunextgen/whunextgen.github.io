# 界面部件

所有页面只用 `web/src/native/kit.tsx` 里的部件，图标只从 `web/src/native/icons.ts` 取。字号、留白由部件定，页面不另写。每个部件的样子见开发时的「部件一览」：`/#/ui-gallery`（只在开发构建里有，正式构建不带）。

`npm test` 里有 `scripts/check-ui.mjs`，不合规矩的写法会不通过，见最后一节。

## 部件

| 用途 | 部件 | 什么时候用 |
|---|---|---|
| 按钮 | `Button` | 一页只有一个 `kind="primary"`；其余默认（normal）。`danger` 是删除、停用一类，外观同一般按钮，点了要确认。`quiet` 没有底色，用在密的地方。`link` 是一段文字里的操作。`bare` 只有点击和焦点，外观由内容定。`size="icon"` 只有图标，要写 `aria-label`；`size="sm"` 用在行里。给了 `href` 就是链接 |
| 工具栏主操作 | `Button main` | 放进 `useToolbar({ primary })`，加 `data-primary-action` |
| 菜单按钮 | `MenuButton` | 一个按钮里有几种办法 |
| 一排操作 | `Acts` | 一个对象能办的几件事，超过 3 个自动收进「更多」 |
| 页面 | `Page` | 单栏页。默认宽 880，`wide` 是 1320（宽表）。页边和上下留白已带 |
| 页头 | `PageHeader` | 对象页的名称、说明、按钮、面包屑 |
| 目录加内容 | `SplitView` + `PaneHead`、`DirPage` | 左边一列目录，右边一项内容；手机上分两层。`DirPage` 连工具栏一起管 |
| 一节的标题 | `SectionHead` | 每一节一个；计数、日期放 `note`，按钮放 `actions`。上下留白已带 |
| 一节下的灰字 | `Foot` | 表或分组下面一行说明 |
| 分组、卡片 | `Group`、`Card` | `Group` 装行；`Card` 装成段的内容 |
| 行 | `ListRow` | 一行一件事：`title`、`sub`、`value`、`icon`，给 `href` 或 `onClick` 就能点 |
| 行（自己排） | `GroupRow` | `ListRow` 放不下时，左右内容自己写 |
| 展开的行 | `Fold` | 点开在下面展开 |
| 展开其余 | `MoreRow` + `useCut` | 长单子先列一部分 |
| 左滑办理 | `SwipeRow` | 等你办的一行，手机左滑、电脑悬停出按钮 |
| 表（会动的） | `DataTable` | 能排序、筛选、勾选、点开的；手机上自动变成行，用 `phone` 说明取哪几样 |
| 表（只看的） | `Table` | 几行几列的数，不排序。行里有按钮或列多的加 `stack`：手机上一行一叠，第一格是名称，其余带上列名 |
| 表（只看的，按列写） | `PlainTable`（`native/pane.tsx`） | 就是 `Table stack`，另管不折行的列、按钮列和「再看几条」 |
| 表（自己写行） | `TableBox` | 有合并的格子、几行合计、表尾直接填一条的。放不下时先格内换行，再变成一行一块；手机上一行一叠。本来就要横着拖的加 `scroll` |
| 表上面一条 | `TableBar`、`PickBar` | 分段、搜索、按钮；勾选以后换成 `PickBar` |
| 能改的格子 | `CellButton` | 表里点了就地改 |
| 一节（可分栏） | `Pane`（`native/pane.tsx`） | 一页有好几节、外面套了 `Sections` 的：电脑上左边列各节的名字，手机上先列名字再进去。不在 `Sections` 里时就是带小标题的一节 |
| 要点 | `Facts` | 名称和值各一栏 |
| 大数 | `Stats` | 一排两到四个数，可带进度和链接 |
| 竖条图 | `Columns` | 几期、几个月、几个级别各多少；只用在后台总览。当期朱红，其余灰，每根写数，可带链接 |
| 横条图 | `Rows` | 几项各走到哪，写「已有 / 总数」，朱红是进度 |
| 进度条 | `Bar`、`ProgressRing` | |
| 分步 | `StepStrip`、`Timeline`、`StepMark` | 一条横的步骤；一列竖的经过 |
| 状态 | `Status` | 办到哪了：`wait` 等人办、`doing` 在走、`done` 办完、`alert` 要留意、`off` 不再办。旧的 tone 先过 `toneOf` |
| 标签 | `Tag` | 只是归类（公共、已停用） |
| 金额 | `Money` | 负数用红字；`unit` 带「元」 |
| 头像 | `Face` | |
| 分段切换 | `Segmented`、`PageSegs` | 同一页换内容；页面顶上居中的用 `PageSegs` |
| 输入 | `Labeled` 里放 `Input`、`Textarea`、`SelectBox`、`SearchPick`、`CheckLine` | 选项多于 8 个用 `SearchPick`。说明写进 `hint`，错误写进 `error` |
| 选文件 | `FilePick`（`native/filePick.tsx`） | 按钮加文件名，也能把文件拖上去；不直接露出系统的文件框 |
| 二选一、几选一 | `RadioLine` | 每一项要写说明的；短的用 `Segmented` |
| 搜索框 | `SearchBox` | 列表上面的搜索 |
| 选项 | `Option`、`OptionList`、`Chip` | 弹出单子里的一项；一排可选的小块、已选的条件 |
| 表单弹窗 | `ActHost`（给一个 `Act`）、`ActDialog` | 填几样东西再提交，按钮、报错、忙碌都管了。手机上是从下面推上来的单子 |
| 自己排的弹窗 | `FormSheet` | 内容不是一组字段时 |
| 确认 | `ConfirmDialog` | 只问一句；`Act` 带 `danger` 且最多一个字段时，`ActHost` 自动用它 |
| 右侧详情 | `DetailPanel`、`Panel` | 从表里点开看一条，不离开这一页 |
| 说明条 | `Note` | 灰底一句话；`tone="bad"` 是没办成 |
| 空状态 | `Empty` | 一句话，有能做的就给 `action`；已经在 `Group` 里的加 `plain` |
| 加载、出错 | `Loading` | `<Loading error={error} />` 两种都管 |
| 办完的提示 | `notify.ok`、`notify.bad` | |

## 字号

| 名字 | 电脑 / 手机 | 粗细、颜色 | 用在 |
|---|---|---|---|
| `text-small` | 12 / 13 | 常规，`text-muted-foreground`；表头 medium | 表头、说明、备注、时间 |
| `text-sub` | 13 / 15 | 按钮 medium；值用灰字 | 按钮、右边的值、表格里次要的格子、成段说明 |
| `text-body` | 14 / 17 | 行的名称常规；一节的标题 semibold | 正文、行的名称、输入框 |
| `text-title` | 16 / 17 | semibold | 右边内容的标题、弹窗标题 |
| `text-large` | 22 / 34 | bold | 页名、单独的大数 |
| `text-stage` | 40 到 80，随屏幕 | bold | 只用于投屏的会议页（发言人、幻灯右边的签到码）、登录页和年终报告（`[data-year]` 里五档另放大一号，年份和数字用宋体 `zz-song`） |
| `text-code` | 56 到 160，随屏幕 | semibold，`tracking-widest` | 只用于签到页正中的签到码，教室最后一排要看清 |

会议页投屏时（宽 1600 以上或全屏），容器上写 `data-stage`，里面的五档字整体放大：小字 24、正文 28、标题 32、大标题 44。写法不变。

不写 `text-xs`、`text-sm`、`text-base`、`text-[13px]` 这一类。

## 留白

只用 0、1、2、3、4、6、8、12（一档 4px）。

| 用在哪 | 写法 | 大小 |
|---|---|---|
| 按钮、输入框里面 | `gap-2` `px-3` | 8、12 |
| 名称和它的说明、标签和值 | `mt-1` | 4 |
| 一行里面 | `px-4 py-3 gap-3` | 16、12、12 |
| 卡片里面 | `p-4` | 16 |
| 卡片之间、字段之间 | `gap-4`、`space-y-4` | 16 |
| 节与节之间 | `mt-8`，标题下 `mb-3`（`SectionHead` 自带） | 32、12 |
| 弹窗里面 | `p-6` | 24 |
| 页边 | 手机 16，电脑 32（外壳自带） | 16、32 |

手机上能点的地方至少 44 高，部件已经带了。并排的几节放在 `grid` 里，间隔由 `gap` 定。

## 图标

两种大小：跟着文字的 `size-4`（16），单独放的 `size-5`（20）。线宽统一 1.75，写在 `index.css`，不要另写 `strokeWidth`。只作装饰的写 `aria-hidden`；只有图标的按钮，在按钮上写 `aria-label`。

| 意思 | 名字 | 意思 | 名字 |
|---|---|---|---|
| 点开、下一步 | `NextIcon` | 返回、上一步 | `BackIcon` |
| 展开、下拉 | `DownIcon` | 收起 | `UpIcon` |
| 可搜索的下拉 | `ChooseIcon` | 开新窗口、去站外 | `OpenIcon` |
| 排序、上移下移 | `SortUpIcon` `SortDownIcon` | 完成、已选 | `DoneIcon` |
| 关闭、去掉 | `CloseIcon` | 新增 | `AddIcon` |
| 删除 | `DeleteIcon` | 修改 | `EditIcon` |
| 更多 | `MoreIcon` | 搜索 | `SearchIcon` |
| 下载、上传 | `DownloadIcon` `UploadIcon` | 附件 | `FileIcon` |
| 筛选 | `FilterIcon` | 复制 | `CopyIcon` |
| 等人办、在走 | `TodoIcon` `WaitIcon` | 办完、不再办 | `OkIcon` `OffIcon` |
| 要留意、出错 | `AlertIcon` | 说明 | `InfoIcon` |
| 全屏、投屏 | `FullIcon` | 正在办 | `BusyIcon` |

表里没有的（导航、对象类别）直接从 `lucide-react` 取。句子中间的「A → B」和 ⌘K 是文字，照写。

## 检查

`node scripts/check-ui.mjs` 不通过的情形：

| 规则 | 不许 |
|---|---|
| `size` | 五档和投屏档以外的字号 |
| `space` | 不在留白表里的数 |
| `raw` | 部件以外直接写 `button` `select` `table` `textarea` `input`（文件、滑杆除外） |
| `glyph` | 用符号或表情当图标 |
| `icon` | `icons.ts` 已有名字的，又直接从 lucide 取 |
| `legacy` | 引用已撤掉的 `ui.tsx` |

全站一处都不许有。`scripts/check-ui.allow.json` 是放行名单，旧文件都改完了，现在是空的；新文件不能进名单。
