// 我的 › 账号（原生页面）
import { createFileRoute } from '@tanstack/react-router';
import { AccountPage } from '../pages/MyAccount';
import { useShell } from '../app/Shell';

function AccountRoute() {
  return <AccountPage me={useShell().me} />;
}

export const Route = createFileRoute('/account')({ component: AccountRoute });
