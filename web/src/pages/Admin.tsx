import { saveForm } from '../finedit';
import { type Card } from '../api';
import { END_RULE_CHOICES, day, num, type Field } from '../base';
import { t } from '../i18n';

// 经费卡的输入项。负责人、经费性质、科目模板以所属项目为准，不在卡上改；新开的卡在「项目管理」里开
export function cardFields(c: Card): Field[] {
  return [
    { name: 'card_no', label: t('经费卡号'), value: c.card_no },
    { name: 'name', label: t('经费卡名称（同一项目同年度有多张时用于区分，如直接费、间接费）'), value: c.name },
    { name: 'applied', label: t('申请数（元，选填）'), type: 'number', required: false, value: c.applied != null ? String(num(c.applied)) : '' },
    { name: 'granted', label: t('下达数（元，按下达通知填写；留空则按各科目明细合计）'), type: 'number', required: false, value: c.granted != null ? String(num(c.granted)) : '' },
    { name: 'start_date', label: t('下达日'), type: 'date', value: day(c.start_date) },
    { name: 'cutoff_date', label: t('单据截止日'), type: 'date', value: day(c.cutoff_date) },
    { name: 'settle_date', label: t('结清日（选填，到期自动提交结清）'), type: 'date', required: false, value: c.settle_date ? day(c.settle_date) : '' },
    { name: 'end_rule', label: t('到期处理'), options: END_RULE_CHOICES, value: c.end_rule },
    { name: 'rule_note', label: t('备注（选填）'), required: false, value: c.rule_note ?? '' },
    { name: 'received', label: t('已到账金额（元；横向经费的支出不得超过已到账，其他性质仅作记录）'), type: 'number', required: false, value: c.received != null ? String(num(c.received)) : '' },
    { name: 'priority', label: t('下达优先级（1–99，数值小者优先；留空按到期规则排序）'), type: 'number', required: false, value: c.priority != null ? String(c.priority) : '' },
  ];
}
// 基本信息、到账和优先级、申请数、下达数一次存完
export const saveCard = (c: Card, v: Record<string, string>) => saveForm('card', c.card_id, cardFields(c), v);
