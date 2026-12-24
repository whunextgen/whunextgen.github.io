// 我的 › 账号（原生页面）：「我的」里的一项，地址不变
import { createFileRoute } from '@tanstack/react-router';
import { NativeMine } from '../native/mine/MinePage';
import { useShell } from '../app/Shell';

function AccountRoute() {
  return <NativeMine me={useShell().me} tab="account" />;
}

export const Route = createFileRoute('/account')({ component: AccountRoute });
