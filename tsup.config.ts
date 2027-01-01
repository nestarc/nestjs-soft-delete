import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'testing/index': 'src/testing/index.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  // Root and /testing must share class tokens and the AsyncLocalStorage instance.
  splitting: true,
  sourcemap: true,
  clean: true,
  async onSuccess() {
    // tsup's split CommonJS maps embed the absolute output path in two fields.
    for (const entry of readdirSync('dist', { recursive: true })) {
      if (!entry.endsWith('.js.map')) continue;
      const path = join('dist', entry);
      const map = JSON.parse(readFileSync(path, 'utf8'));
      if (!map.file || !isAbsolute(map.file)) continue;
      const output = basename(map.file);
      map.sources = map.sources.map((source: string) => (source === map.file ? output : source));
      map.file = output;
      writeFileSync(path, JSON.stringify(map));
    }
  },
  external: [
    '@nestjs/common',
    '@nestjs/core',
    '@prisma/client',
    '@prisma/client/extension',
    'reflect-metadata',
    'rxjs',
    '@nestarc/tenancy',
    '@nestarc/audit-log',
    '@nestjs/event-emitter',
  ],
});
