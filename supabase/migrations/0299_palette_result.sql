-- 配色投票（0149、0150）2026-12-04 20:00 截止：「朱红 · 冷白」16 票，得票最多，已写进前端成为全站配色。
-- 候选名和说明跟着改：朱红 · 冷白标为现行，赤陶改称原配色。票数不动。
update palette_option set name = '朱红 · 冷白 · 现行', note = '现在的配色（投票得票最多）：冷白底、朱红按钮，「我的事项」卡片白底、无衬线字体。' where code = 'vermilion';
update palette_option set name = '赤陶 · 原配色', note = '原来的配色：米白底、赤陶红点缀、黑色按钮，「我的事项」卡片用宋体和纸色。' where code = 'ochre';
