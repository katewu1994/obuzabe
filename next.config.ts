import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(process.env.NEXT_PUBLIC_STATIC_DEMO === '1' ? { output: 'export' as const } : {}),
  serverExternalPackages: ['neo4j-driver', 'openai'],
};

export default withNextIntl(nextConfig);
