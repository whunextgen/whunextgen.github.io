// node --import ./test/pg17/register.mjs test/xxx.test.mjs：把 @electric-sql/pglite 换成 test/pg17/pglite.mjs（真 Postgres）
import { register } from 'node:module';
register(new URL('./hooks.mjs', import.meta.url));
