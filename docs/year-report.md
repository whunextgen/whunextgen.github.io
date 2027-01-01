# 年终报告：内容的写法和导入

每人一份，存在 `year_report`；中心的一年、研究地图和信一年一份，存在 `year_report_center`。内容由管理员导入，页面只按下面的写法显示。本页的例子都是虚构的；真实的内容和签名图只进数据库，不进仓库。

## 导入

文件写成一个 JSON：

```json
{
  "year": 2026,
  "people": [{ "person_id": "<人员档案编号>", "data": {} }],
  "center": { "data": {}, "letter": {}, "closes_on": "2027-01-31" }
}
```

`people`、`center` 和 `center` 里的每一项都可以不写，不写的不动。在数据库所在的机器上，以管理员身份执行（文件先放到数据库进程读得到的地方）：

```sql
select public.year_report_import(pg_read_file('/路径/report.json')::jsonb);
```

- 可以重复执行，同一个人的以后一次为准。人员档案不存在、同一个人写了两份、有不认得的屏，整次都不导入。
- 导入不会开放，也不会让成员看到信。信的内容有改动，「成员可读」自动关上。`closes_on` 只在没有开放时写入。
- 不写在文件里的人不会被删；要删，由管理员 `delete from year_report where …`。

## 本人的一份（data）

`{"name": "姓名", "joined": "2025-03-09", "day": 663, "lang": "zh", "screens": [], "mine": ["方向名"]}`

`joined`、`day` 可以为空。`joined_in` 写 `center` 的，封面写「你加入中心」，缺省写「你加入中心的飞书」。`lang` 缺省是 `zh`；写 `en` 的，屏名和中心的部分用英文，中心的部分没有英文的用中文。`mine` 是本人参与的方向，在研究地图上标红，中文名、英文名都认。

`screens` 一屏一个，按顺序显示。没有内容的屏、数是 0 的一项不显示。

| k | 屏名 | 其余的项 |
|---|---|---|
| `came`、`wrote`、`did` | 你来过、你写过、你还做过 | `items: [{"n": 数, "u": "单位", "t": "说明"}]`，可另有 `text`、`foot` |
| `projects` | 你的项目，写了 `title` 的用 `title` | `n`，可另有单位 `u`，`groups: [{"t": "小标题", "xs": ["一行"], "strong": true}]`，`foot` |
| `question` | 你在想的问题，写了 `title` 的用 `title` | `big: ["大字一行"]`，`ps: ["一段"]` |
| `dates` | 你的几个日子 | `rows: [["3 月 9 日", "做了什么"]]` |
| `mates` | 和你一起做研究的人 | `names: ["姓名"]`，`text` |

## 中心的部分（center.data）

`{"items": [], "map": {"title": ["", ""], "groups": [{"t": "组名", "q": "一句话", "xs": [["方向名", 9]]}], "next": ["标题", "一段"]}, "en": {"items": [], "map": {}}}`

## 信（center.letter）

`{"ps": ["一段", {"h": "小标题"}], "sign": "data:image/png;base64,…", "name": "署名", "date": "日期", "en": {"ps": [], "name": "", "date": ""}}`

`name` 用在屏名「{name}的信」里，也是签名图的替代文字。文字按原样显示，只认 `**粗体**`。签名两种语言共用一张，请用透明底的深色字（深色模式下会反色）。
