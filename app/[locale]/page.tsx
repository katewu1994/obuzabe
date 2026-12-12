import { Suspense } from 'react';
import { setRequestLocale } from 'next-intl/server';
import { SetupFlow } from '@/components/setup/SetupFlow';

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <Suspense>
      <SetupFlow compactUploads={process.env.VERCEL === '1'} />
    </Suspense>
  );
}
