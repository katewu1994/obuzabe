import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { CompareView } from '@/components/compare/CompareView';
import { ROUTE_IDS, isRouteId } from '@/lib/wall';

export function generateStaticParams() {
  return ROUTE_IDS.map((id) => ({ id }));
}

export default async function ComparePage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!isRouteId(id)) notFound();
  return (
    <Suspense>
      <CompareView key={id} routeId={id} />
    </Suspense>
  );
}
