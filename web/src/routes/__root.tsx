// 根路由：公开表单（人事资料收集）不进外壳；其余页面都在外壳里，未登录的先到登录页
import { Suspense, lazy } from 'react';
import { Outlet, createRootRoute, useRouterState } from '@tanstack/react-router';
import { Shell } from '../app/Shell';
import { t } from '../i18n';
import { Legacy } from '../components/legacy';

const PersonalForm = lazy(() => import('../pages/hr/PersonalForm').then((m) => ({ default: m.PersonalForm })));
const Collection = lazy(() => import('../pages/hr/Collection').then((m) => ({ default: m.Collection })));

function Root() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const wait = <p className="p-6 text-body text-muted-foreground">{t('加载中…')}</p>;
  if (path.startsWith('/hr-personal/')) return <Legacy><Suspense fallback={wait}><PersonalForm /></Suspense></Legacy>;
  if (path.startsWith('/hr-form/')) return <Legacy><Suspense fallback={wait}><Collection /></Suspense></Legacy>;
  return <Shell><Outlet /></Shell>;
}

export const Route = createRootRoute({ component: Root });
