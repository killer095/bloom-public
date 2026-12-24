import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';

function pagesRelease() {
  const { CF_PAGES_BRANCH: branch, CF_PAGES_COMMIT_SHA: commit } = process.env;
  return {
    name: 'bloom-pages-release',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { name: 'bloom-commit', content: commit }, injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'bloom-environment', content: branch }, injectTo: 'head' },
    ],
  };
}

function securityHeaders(source, googleDrive) {
  const api = source ? ' ' + new URL(source).origin : '';
  const policy = [
    "default-src 'none'",
    "script-src 'self' https://static.cloudflareinsights.com/beacon.min.js" + (googleDrive ? " https://accounts.google.com/gsi/client" : ""),
    "style-src 'self'" + (googleDrive ? " https://accounts.google.com/gsi/style" : ""),
    "img-src 'self' blob:",
    "media-src blob:",
    "connect-src 'self'" + api + ' https://cloudflareinsights.com/cdn-cgi/rum' +
      (googleDrive ? ' https://accounts.google.com/gsi/ https://www.googleapis.com' : ''),
    ...(googleDrive ? ['frame-src https://accounts.google.com/gsi/'] : []),
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
  return `  Content-Security-Policy: ${policy}\n` +
    (googleDrive ? '  Cross-Origin-Opener-Policy: same-origin-allow-popups\n' : '');
}

function offlineShell(supabaseUrl, googleDrive) {
  let output;
  let templatePath;
  return {
    name: 'bloom-offline-shell',
    apply: 'build',
    configResolved(config) {
      output = resolve(config.root, config.build.outDir);
      templatePath = join(config.root, 'src', 'sw.js');
    },
    async closeBundle() {
      const headersPath = join(output, '_headers');
      const headers = (await readFile(headersPath, 'utf8'))
        .replace(/^\/\*\r?\n/, '/*\n' + securityHeaders(supabaseUrl, googleDrive));
      await writeFile(headersPath, headers);
      const entries = await readdir(output, { recursive: true, withFileTypes: true });
      const paths = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('_') &&
        entry.name !== 'sw.js' && !entry.name.endsWith('.apk'))
        .map((entry) => '/' + relative(output, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        .filter((path) => !path.startsWith('/downloads/') && !/^\/assets\/(receipt-pdf|pdf\.worker)/.test(path)).sort();
      const files = await Promise.all(paths.map((file) => readFile(join(output, file))));
      const version = createHash('sha256');
      const template = await readFile(templatePath, 'utf8');
      version.update(template);
      version.update(headers);
      files.forEach((file) => version.update(file));
      await writeFile(join(output, 'sw.js'), template
        .replace('__BLOOM_VERSION__', version.digest('hex').slice(0, 16))
        .replace('__BLOOM_ASSETS__', JSON.stringify(paths)));
    },
  };
}

function publicKey(key) {
  if (key.startsWith('sb_publishable_')) return true;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'anon';
  } catch {
    return false;
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if ((url || key) && (!url || !key || !publicKey(key))) {
    throw new Error('Set the Supabase URL and a publishable or legacy anon key. Keep privileged keys off the web client.');
  }
  const onPages = process.env.CF_PAGES === '1';
  const driveClient = env.VITE_GOOGLE_DRIVE_CLIENT_ID;
  if (driveClient && !/^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(driveClient)) {
    throw new Error('Use a Google OAuth web client ID for VITE_GOOGLE_DRIVE_CLIENT_ID.');
  }
  const vault = env.VITE_BLOOM_VAULT_URL;
  if (vault && (new URL(vault).origin === (env.VITE_BLOOM_SITE_ORIGIN || '') ||
    new URL(vault).protocol !== 'https:' || new URL(vault).href !== new URL(vault).origin + '/')) {
    throw new Error('Set the vault to a separate HTTPS origin without a path.');
  }
  return {
    envPrefix: [],
    server: { fs: { allow: [import.meta.dirname, resolve(import.meta.dirname, '../supabase/functions/_shared')] } },
    build: {
      rolldownOptions: { input: { planner: resolve(import.meta.dirname, 'index.html'), install: resolve(import.meta.dirname, 'install.html') } },
    },
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(url ?? ''),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(key ?? ''),
      'import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID': JSON.stringify(driveClient ?? ''),
      'import.meta.env.VITE_BLOOM_VAULT_URL': JSON.stringify(vault ?? ''),
    },
    plugins: [offlineShell(url, Boolean(driveClient)), ...(onPages ? [pagesRelease()] : [])],
  };
});
