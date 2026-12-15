// 我的 › 账号（原生页面）
import { createFileRoute } from '@tanstack/react-router';
import { NativeAccount } from '../native/account/AccountPage';
import { useShell } from '../app/Shell';

function AccountRoute() {
  return <NativeAccount me={useShell().me} />;
}

export const Route = createFileRoute('/account')({ component: AccountRoute });
