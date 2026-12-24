// SPDX-License-Identifier: GPL-3.0-only
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * 確保本機測試資料庫中的超級管理員 `asuper01@mock.test` 與資料稽核員 `aaudit01@mock.test`
 * 已設定預設測試密碼 `Mock1234!`（因 seed_mock_scenarios.sql 基於安全考量未預設密碼）。
 *
 * 這會寫進 `Backend/.env` 指到的那個資料庫，而 `scripts/set_password.py` 說明了這兩個帳號
 * 為什麼在本機以外不該有共用密碼，所以只在資料庫確定是本機時才動手：
 * 主機必須是 localhost 或 127.0.0.1。不能用 `ENV` 判斷 —— `.env.example` 沒有設它，
 * 而它預設是 production。
 *
 * 跳過或失敗都會印一行，否則後果會在很久以後才以「登入逾時」的樣子出現，難以追查。
 */

/** `Backend/.env` 裡的 `SQLALCHEMY_DATABASE_URL`，沒有就回 null（程式會用自己的預設值）。 */
function configuredDatabaseUrl(repoRoot: string): string | null {
  const envFile = path.join(repoRoot, 'Backend', '.env');
  if (!fs.existsSync(envFile)) return null;
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const match = /^\s*SQLALCHEMY_DATABASE_URL\s*=\s*(.+?)\s*$/.exec(line);
    if (match) return match[1].replace(/^["']|["']$/g, '');
  }
  return null;
}

/** 連線字串指的是不是本機的資料庫。看不懂的字串一律當成不是。 */
function isLocalDatabase(url: string): boolean {
  try {
    // 連線字串的 scheme 帶 `+asyncpg`，URL 解析不了，換成單純的 scheme 再解。
    const { hostname } = new URL(url.replace(/^[^:]+:\/\//, 'postgresql://'));
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
}

export default async function globalSetup(): Promise<void> {
  const repoRoot = path.resolve(__dirname, '..');
  // 沒設定時，後端預設就是 localhost（見 Backend/app/core/config.py）。
  const databaseUrl = configuredDatabaseUrl(repoRoot) ?? 'postgresql://localhost';

  if (!isLocalDatabase(databaseUrl)) {
    console.log(
      '[global-setup] 跳過設定測試帳號密碼：Backend/.env 的資料庫不在本機。' +
        '要跑這些測試，請把 SQLALCHEMY_DATABASE_URL 指到本機資料庫。',
    );
    return;
  }

  const pyCode = [
    'import asyncio',
    'from scripts.set_password import _run',
    'async def main():',
    '    await _run("asuper01@mock.test", "Mock1234!")',
    '    await _run("aaudit01@mock.test", "Mock1234!")',
    'asyncio.run(main())',
  ].join('\n');

  try {
    execFileSync('uv', ['--directory', 'Backend', 'run', 'python', '-c', pyCode], {
      cwd: repoRoot,
      stdio: 'ignore',
    });
  } catch (cause) {
    console.log(
      '[global-setup] 設定測試帳號密碼失敗，需要登入的測試會失敗：' +
        `${cause instanceof Error ? cause.message : String(cause)}\n` +
        '    先確認 uv 在 PATH 上、後端資料庫起來了，而且已經跑過 pnpm run setup。',
    );
  }
}
