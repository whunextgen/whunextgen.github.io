// 地址：/year-report，或 /year-report/<年>。通知里的按钮用前一个
export const yearRoute = (route: string) => { const m = route.split('?')[0].match(/^\/year-report(?:\/(\d{4}))?\/?$/); return m ? { year: m[1] ? Number(m[1]) : null } : null; };
